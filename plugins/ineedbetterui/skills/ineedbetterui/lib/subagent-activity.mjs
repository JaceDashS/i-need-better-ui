import { INACTIVITY_TIMEOUT_MS } from './answer-watch.mjs';

// Which subagents each recording agent has at work, from the hooks. Kept in
// memory only: it is a display and a sign of life, not part of the record. A
// subagent that ends without its stop event (an interrupted turn, a closed
// terminal) is dropped after the same silence that frees an answer.
export function createSubagentActivity({ now = Date.now, staleMs = INACTIVITY_TIMEOUT_MS } = {}) {
  const byParent = new Map();
  const claimBeats = new Map();

  function change(parent, update) {
    const before = count(parent);
    const running = byParent.get(parent) || new Map();
    update(running);
    if (running.size) byParent.set(parent, running);
    else byParent.delete(parent);
    return running.size !== before;
  }

  function count(parent) {
    return byParent.get(parent)?.size || 0;
  }

  // A claim outlives several missed beats, and each beat is a transcript line, so
  // a busy subagent refreshes its parent's claims far less often than it reports.
  function claimBeatDue(parent) {
    if (now() - (claimBeats.get(parent) ?? -Infinity) < staleMs / 10) return false;
    claimBeats.set(parent, now());
    return true;
  }

  // The next four return whether the number shown for the parent changed.
  return {
    claimBeatDue,
    count,
    active: (parent, id) => change(parent, running => running.set(id, now())),
    finished: (parent, id) => change(parent, running => running.delete(id)),
    // The parent's own list of what still runs corrects any missed event.
    replace: (parent, ids) => change(parent, running => {
      running.clear();
      for (const id of ids) running.set(id, now());
    }),
    dropStale() {
      let changed = false;
      for (const parent of [...byParent.keys()]) {
        changed = change(parent, running => {
          for (const [id, at] of running) if (now() - at >= staleMs) running.delete(id);
        }) || changed;
      }
      return changed;
    }
  };
}
