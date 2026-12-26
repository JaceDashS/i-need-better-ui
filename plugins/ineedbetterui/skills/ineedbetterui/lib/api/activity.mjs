function readId(value, name) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${name} must be a non-empty string.`);
  return value.trim().slice(0, 120);
}

// The hooks report here what an agent's subagents are doing and when the agent
// itself last ran. Only the latter counts as use of the agent's prompt cache.
export async function handleActivityRoutes(req, res, url, context) {
  if (req.method !== 'POST' || url.pathname !== '/api/agents/activity') return false;
  if (!res.writer || res.fromPage) {
    context.errorResponse(res, res.fromPage ? 403 : 401, 'Only a registered agent reports its subagents: send its token as the X-Ineedbetterui-Agent header.');
    return true;
  }
  try {
    const body = await context.readJson(req);
    const { subagentActivity } = context;
    let changed = false;
    let alive = false;
    if (body.used !== undefined) {
      if (body.used !== true) throw new Error('used must be true.');
      if (body.cacheTtlSeconds !== undefined && !(Number.isSafeInteger(body.cacheTtlSeconds) && body.cacheTtlSeconds > 0)) {
        throw new Error('cacheTtlSeconds must be a positive whole number.');
      }
    }
    if (body.running !== undefined) {
      if (!Array.isArray(body.running)) throw new Error('running must be an array of subagent IDs.');
      const ids = body.running.map((id, index) => readId(id, `running[${index}]`));
      changed = subagentActivity.replace(res.writer, ids);
      alive = ids.length > 0;
    } else if (body.used !== true || body.subagent !== undefined) {
      const id = readId(body.subagent, 'subagent');
      if (!['active', 'finished'].includes(body.state)) throw new Error('state must be active or finished.');
      changed = subagentActivity[body.state](res.writer, id);
      alive = true;
    }
    if (body.used === true) {
      context.updateAgentSession(res.writer, { lastUsedAt: context.nowIso(), cacheTtlSeconds: body.cacheTtlSeconds });
      changed = true;
    }
    const runtime = context.runtime();
    if (alive) {
      const { answering } = runtime.current;
      if (answering.open && answering.agent === res.writer) {
        const wasLocked = context.answerLocked();
        answering.activeAt = context.nowIso();
        changed = changed || !wasLocked;
      }
      if (subagentActivity.claimBeatDue(res.writer)) {
        // A linked outline may be unreachable; the activity still counts here.
        try { await context.touchAgentOutlineClaim(res); } catch {}
      }
    }
    if (changed) {
      runtime.stateVersion += 1;
      context.notifyWatchers();
    }
    context.answerWatch.check();
    context.jsonResponse(res, 200, { ok: true, written: false, subagents: subagentActivity.count(res.writer) });
  } catch (error) {
    context.errorResponse(res, 400, error.message);
  }
  return true;
}
