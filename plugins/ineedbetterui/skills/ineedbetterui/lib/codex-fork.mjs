import { createHash } from 'node:crypto';
import { createInterface } from 'node:readline';

export function codexTurnFingerprint(prompt, reply) {
  return createHash('sha256').update(JSON.stringify([prompt.trim(), reply.trim()])).digest('hex');
}

export async function forkCodexThread(child, { sessionId, fingerprint }) {
  const lines = createInterface({ input: child.stdout });
  const pending = new Map();
  let requestId = 0;
  function fail(error) {
    for (const waiter of pending.values()) waiter.reject(error);
    pending.clear();
  }
  const timeout = setTimeout(() => fail(new Error('Codex App Server timed out.')), 8000);
  child.on('error', fail);
  child.stdin.on('error', fail);
  child.on('exit', () => fail(new Error('Codex App Server closed.')));
  child.stderr?.resume();
  lines.on('line', line => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (!message || typeof message !== 'object') return;
    const waiter = pending.get(message.id);
    if (!waiter) return;
    pending.delete(message.id);
    if (message.error) waiter.reject(new Error(message.error.message));
    else waiter.resolve(message.result);
  });
  const send = message => child.stdin.write(JSON.stringify(message) + '\n');
  function request(method, params) {
    return new Promise((resolve, reject) => {
      const id = ++requestId;
      pending.set(id, { resolve, reject });
      send({ id, method, params });
    });
  }

  try {
    await request('initialize', { clientInfo: { name: 'ineedbetterui', version: '1' } });
    send({ method: 'initialized' });
    let lastTurnId = null;
    let cursor = null;
    do {
      const result = await request('thread/turns/list', {
        threadId: sessionId, itemsView: 'full', limit: 50, cursor
      });
      if (!Array.isArray(result?.data)) return null;
      for (const turn of result.data) {
        if (turn.status !== 'completed' || !Array.isArray(turn.items)) continue;
        const user = turn.items.find(item => item.type === 'userMessage');
        const prompt = user?.content?.filter(part => part.type === 'text').map(part => part.text).join('\n');
        const reply = turn.items.findLast(item => item.type === 'agentMessage')?.text;
        if (!prompt || !reply || codexTurnFingerprint(prompt, reply) !== fingerprint) continue;
        if (lastTurnId) return null;
        lastTurnId = turn.id;
      }
      cursor = result.nextCursor;
    } while (cursor);
    if (!lastTurnId) return null;
    const fork = await request('thread/fork', { threadId: sessionId, lastTurnId, excludeTurns: true });
    const id = fork?.thread?.id;
    return id && id !== sessionId ? id : null;
  } finally {
    clearTimeout(timeout);
    lines.close();
    child.stdin.end();
    child.kill();
  }
}
