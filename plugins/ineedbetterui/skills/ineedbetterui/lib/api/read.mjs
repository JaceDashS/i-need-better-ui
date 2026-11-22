import path from 'node:path';
import { messagesBeforeHead } from '../sync.mjs';

export function handleReadRoutes(req, res, url, context) {
  const { runtime, broadcastMode, serverPort } = context.state();
  if (req.method === 'GET' && url.pathname === '/api/events') {
    context.openWatch(req, res);
    return true;
  }
  if (req.method === 'GET' && url.pathname === '/api/health') {
    const loopback = context.isLoopbackRequest ? context.isLoopbackRequest(req) : true;
    const projectFields = loopback && context.projectPath
      ? { projectName: path.basename(context.projectPath), projectPath: context.projectPath }
      : {};
    context.jsonResponse(res, 200, {
      ok: true,
      app: context.appName,
      sessionId: context.sessionId,
      pid: process.pid,
      port: serverPort,
      mode: context.mode,
      broadcast: broadcastMode === true,
      ...projectFields
    });
    return true;
  }
  // Who is registered here and how far each one got. An agent whose context
  // was compacted has lost its name and its head; this, and who is answering,
  // is how it finds its place again without guessing.
  if (req.method === 'GET' && url.pathname === '/api/agents') {
    const answering = context.stateSummary().answering;
    const agents = context.listAgents().map(agent => ({
      ...agent,
      questions: runtime.questionCount.get(agent.name) || 0,
      answering: Boolean(answering.open && answering.agent === agent.name)
    }));
    context.jsonResponse(res, 200, { ok: true, agents, answering });
    return true;
  }
  if (req.method === 'GET' && url.pathname === '/api/state') {
    context.jsonResponse(res, 200, context.stateSummary(res.fromPage === true));
    return true;
  }
  if (req.method === 'GET' && url.pathname === '/api/sync') {
    const limit = Number.parseInt(url.searchParams.get('limit') ?? '', 10);
    const options = { limit: Number.isInteger(limit) && limit >= 0 ? limit : undefined };
    context.jsonResponse(res, 200, { ok: true, ...context.syncResult(runtime, url.searchParams.get('knownHead'), options) });
    return true;
  }
  if (req.method === 'GET' && url.pathname === '/api/messages') {
    const beforeHead = url.searchParams.get('beforeHead');
    const rawLimit = url.searchParams.get('limit');
    const parsedLimit = rawLimit === null ? runtime.current.messageBatchSize : Number(rawLimit);
    if (!Number.isInteger(parsedLimit) || parsedLimit < 0) {
      context.errorResponse(res, 400, 'limit must be an integer of 0 or more.');
      return true;
    }
    const result = messagesBeforeHead(runtime, beforeHead, parsedLimit === 0 ? 0 : Math.min(parsedLimit, 1_000));
    if (result.error) context.errorResponse(res, result.status, result.error);
    else context.jsonResponse(res, result.status, { ok: true, batch: result.batch });
    return true;
  }
  if (req.method !== 'GET' || url.pathname !== '/api/entries') return false;

  const full = url.searchParams.get('full') === '1';
  const replyTo = url.searchParams.get('replyTo');
  const list = replyTo ? runtime.current.entries.filter(entry => entry.replyTo === replyTo) : runtime.current.entries;
  const total = list.length;
  const after = url.searchParams.get('after');
  const before = url.searchParams.get('before');
  const last = Number.parseInt(url.searchParams.get('last') ?? '', 10);
  let limit = Math.min(Math.max(Number(url.searchParams.get('limit') || 50), 1), 1_000);
  let start = after ? list.findIndex(entry => entry.id === after) + 1 : 0;
  if (before) {
    const end = list.findIndex(entry => entry.id === before);
    start = Math.max(0, (end < 0 ? total : end) - limit);
    limit = Math.min(limit, (end < 0 ? total : end) - start);
  } else if (Number.isInteger(last) && last > 0) {
    limit = Math.min(last, 1_000);
    start = Math.max(0, total - limit);
  }
  const entries = list.slice(start, start + limit).map(entry => context.publicEntry(entry, full));
  context.jsonResponse(res, 200, {
    ok: true,
    entries,
    nextAfter: entries.at(-1)?.id || after || null,
    hasMore: start + entries.length < total,
    hasBefore: start > 0
  });
  return true;
}
