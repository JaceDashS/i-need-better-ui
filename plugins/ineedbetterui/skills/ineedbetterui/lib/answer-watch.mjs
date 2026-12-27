// The server cannot call an agent, but it can answer late. An agent that
// sends progress with wait:true leaves that request open in the background;
// when no progress has come for PROMPT_MS the server answers it, and the
// agent's tool tells the agent the command ended - the one way to remind an
// agent that has stopped saying what it is doing. Progress sent without wait
// only starts the clock again, so an agent that keeps reporting never hears
// from it. Once QUIET_MS pass without progress the page says so in red, until
// the next progress clears it.
export const PROMPT_MS = 3 * 60 * 1000;
export const QUIET_MS = 5 * 60 * 1000;
export const INACTIVITY_TIMEOUT_MS = 10 * 60 * 1000;

// The later of the agent's own last word and its subagents' last activity.
export function lastSignOfLife({ since, activeAt }) {
  return Math.max(Date.parse(since), Date.parse(activeAt) || 0);
}

export function createAnswerWatch({ answering, locked, notifyWatchers, bumpState, promptMs = PROMPT_MS, quietMs = QUIET_MS }) {
  let waiter = null;
  let wasQuiet = false;

  function silentFor() {
    const { since } = answering();
    return Date.now() - Date.parse(since);
  }

  function finish(reason, next) {
    const held = waiter;
    waiter = null;
    held.respond({ waited: reason, next });
  }

  function quiet() {
    // A subagent at work is a sign of life, but not the progress the agent owes.
    return locked() && Date.now() - lastSignOfLife(answering()) >= quietMs;
  }

  function check() {
    const current = answering();
    if (waiter) {
      if (!current.open && current.cancelled) {
        finish('cancelled', `The user cancelled the answer to question ${current.cancelled} from the page. Stop working on it, do not record a reply or progress for it, and wait for the user's next message.`);
      } else if (!locked() || current.agent !== waiter.agent) {
        finish('closed', 'The answer is closed, so there is nothing to wait for. Record the user\'s next message as a question first.');
      } else if (silentFor() >= promptMs) {
        finish('prompt', `No progress for ${Math.round(promptMs / 60000)} minutes. If you are still working, send progress --wait "<what you are doing now>" in the background again right away. If you have finished, record your reply.`);
      }
    }
    const isQuiet = quiet();
    if (isQuiet !== wasQuiet) {
      wasQuiet = isQuiet;
      bumpState();
      notifyWatchers();
    }
  }

  // A newer wait takes over: one open request per answer is enough, and the
  // older one ends quietly instead of reminding the agent twice.
  function hold(agent, res, respond) {
    if (waiter) finish('replaced', 'A newer progress --wait took over; nothing to do.');
    const entry = { agent, respond };
    waiter = entry;
    res.on('close', () => { if (waiter === entry) waiter = null; });
  }

  const timer = setInterval(check, Math.max(50, Math.min(1000, Math.floor(promptMs / 4))));
  timer.unref();

  return { hold, check, quiet, waiting: () => Boolean(waiter) };
}
