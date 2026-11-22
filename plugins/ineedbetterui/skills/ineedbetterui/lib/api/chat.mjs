import { SUPPORTED_TOOLS } from '../agent-runner.mjs';
import { USER_NAME } from '../agents.mjs';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function isToolAvailable(tools, tool) {
  if (!tools || typeof tools !== 'object') return true;
  if (!(tool in tools)) return false;
  const value = tools[tool];
  if (typeof value === 'boolean') return value;
  if (value && typeof value === 'object' && 'available' in value) return Boolean(value.available);
  return Boolean(value);
}

function fitToLimit(text, maxResponseChars) {
  const cleaned = String(text || '').trim();
  if (!Number.isInteger(maxResponseChars) || maxResponseChars <= 0) return cleaned;
  const chars = [...cleaned];
  if (chars.length <= maxResponseChars) return cleaned;
  if (maxResponseChars === 1) return '…';
  return `${chars.slice(0, maxResponseChars - 1).join('')}…`;
}

export async function handleChatRoutes(req, res, url, context) {
  const runtime = () => context.runtime();

  if (req.method === 'POST' && url.pathname === '/api/agents/session') {
    if (res.fromPage && !context.isLoopbackRequest(req)) {
      context.errorResponse(res, 403, 'Only this computer can bind a local agent session.');
      return true;
    }
    if (!res.writer && !context.isLoopbackRequest(req)) {
      context.errorResponse(res, 401, 'Say who you are: send the token from POST /api/agents as the X-Ineedbetterui-Agent header.');
      return true;
    }
    try {
      const body = await context.readJson(req);
      if (body.agent !== undefined && body.agent !== null && typeof body.agent !== 'string') throw new Error('agent must be a string.');
      if (typeof body.tool !== 'string' || !body.tool.trim()) throw new Error('tool must be a non-empty string.');
      if (typeof body.nativeSessionId !== 'string' || !body.nativeSessionId.trim()) throw new Error('nativeSessionId must be a non-empty string.');
      const token = typeof req.headers['x-ineedbetterui-agent'] === 'string' && req.headers['x-ineedbetterui-agent'] !== USER_NAME
        ? req.headers['x-ineedbetterui-agent']
        : null;
      const agentName = body.agent || (res.writer && res.writer !== USER_NAME ? res.writer : null);
      const bound = context.bindAgentSession({
        agentName,
        token,
        tool: body.tool,
        nativeSessionId: body.nativeSessionId
      });
      runtime().stateVersion += 1;
      context.notifyWatchers();
      context.jsonResponse(res, 200, { ok: true, ...bound });
    } catch (error) {
      context.errorResponse(res, 400, error.message);
    }
    return true;
  }

  const isChatRoute =
    (req.method === 'GET' && url.pathname === '/api/chat/tools') ||
    (req.method === 'POST' && url.pathname === '/api/chat/spawn') ||
    (req.method === 'POST' && url.pathname === '/api/chat/send') ||
    (req.method === 'POST' && url.pathname === '/api/chat/resume');

  if (!isChatRoute) return false;

  if (!res.fromPage || !context.isLoopbackRequest(req)) {
    context.errorResponse(res, 403, 'Native chat is only available from the page on this computer.');
    return true;
  }

  function recordQuestion(agentName, text) {
    const rt = runtime();
    const id = `a-${rt.nextEntryNo + 1}`;
    const event = {
      t: 'entry',
      id,
      kind: 'question',
      time: context.nowIso(),
      heading: '',
      body: text,
      agent: agentName,
      rawBody: text,
      cleanedBody: text,
      questionMode: rt.current.questionMode
    };
    context.appendEvent(event);
    return context.publicEntry(rt.current.byId.get(id), true);
  }

  function recordReplyIfStillOpen(agentName, questionId, kind, rawText) {
    if (!questionId) return null;
    const rt = runtime();
    const { answering } = rt.current;
    if (!answering.open || answering.question !== questionId) return null;
    const body = fitToLimit(rawText || (kind === 'error' ? 'Agent CLI failed.' : 'Completed.'), rt.current.maxResponseChars);
    const id = `a-${rt.nextEntryNo + 1}`;
    const event = {
      t: 'entry',
      id,
      kind,
      time: context.nowIso(),
      heading: '',
      body,
      agent: agentName
    };
    if (kind !== 'question' && context.currentOutlineNoForAgent) {
      const step = context.currentOutlineNoForAgent(agentName);
      if (step) event.outlineNo = step;
    }
    context.appendEvent(event);
    return context.publicEntry(rt.current.byId.get(id), true);
  }

  async function executeTurn({ agentName, tool, model, nativeSessionId, prompt, questionId }) {
    let result;
    try {
      result = await context.agentRunner.runTurn({
        tool,
        prompt,
        nativeSessionId: nativeSessionId || undefined,
        model: model || undefined
      });
    } catch (error) {
      result = {
        ok: false,
        text: '',
        sessionId: nativeSessionId || null,
        error: error.message || 'Agent CLI execution failed.'
      };
    }

    const rt = runtime();
    if (result && result.ok) {
      context.updateAgentSession(agentName, {
        ...(result.sessionId ? { nativeSessionId: result.sessionId } : {}),
        status: 'online',
        lastError: null
      });
      recordReplyIfStillOpen(agentName, questionId, 'report', result.text || 'Completed.');
      rt.stateVersion += 1;
      context.notifyWatchers();
      return { ok: true, sessionId: result.sessionId || nativeSessionId || null, text: result.text || '' };
    }

    const errMsg = String(result?.error || 'Agent CLI turn failed.').trim();
    context.updateAgentSession(agentName, {
      ...(result?.sessionId ? { nativeSessionId: result.sessionId } : {}),
      status: 'offline',
      lastError: errMsg
    });
    recordReplyIfStillOpen(agentName, questionId, 'error', errMsg);
    rt.stateVersion += 1;
    context.notifyWatchers();
    return { ok: false, error: errMsg, sessionId: result?.sessionId || nativeSessionId || null };
  }

  if (req.method === 'GET' && url.pathname === '/api/chat/tools') {
    try {
      const tools = await context.agentRunner.detectTools();
      const answering = context.stateSummary(true).answering;
      const agents = context.listAgents().map(agent => ({
        ...agent,
        status: answering.open && answering.agent === agent.name ? 'busy' : (agent.status || 'online'),
        questions: runtime().questionCount.get(agent.name) || 0,
        answering: Boolean(answering.open && answering.agent === agent.name)
      }));
      context.jsonResponse(res, 200, { ok: true, tools, agents });
    } catch (error) {
      context.errorResponse(res, 500, error.message);
    }
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/chat/spawn') {
    try {
      const body = await context.readJson(req);
      const tool = typeof body.tool === 'string' ? body.tool.trim().toLowerCase() : '';
      if (!SUPPORTED_TOOLS.includes(tool)) {
        throw new Error('tool must be antigravity, claude, or codex.');
      }
      if (body.model !== undefined && body.model !== null && typeof body.model !== 'string') {
        throw new Error('model must be a string.');
      }
      const model = typeof body.model === 'string' && body.model.trim() ? body.model.trim() : '';
      context.requiredText(body.text, 'text');
      const text = body.text.trim();

      if (context.answerLocked()) {
        const answeringAgent = runtime().current.answering.agent || 'An agent';
        context.errorResponse(res, 409, `${answeringAgent} is currently answering a question.`);
        return true;
      }

      const tools = await context.agentRunner.detectTools();
      const registered = context.registerAgent(model || tool, { tool, status: 'busy' });

      if (!isToolAvailable(tools, tool)) {
        const reason = `CLI tool "${tool}" is not available on PATH.`;
        context.updateAgentSession(registered.agent, { status: 'offline', lastError: reason });
        runtime().stateVersion += 1;
        context.notifyWatchers();
        context.errorResponse(res, 409, reason, {
          offline: true,
          canResume: false,
          agent: registered.agent
        });
        return true;
      }

      const entry = recordQuestion(registered.agent, text);
      runtime().stateVersion += 1;
      context.notifyWatchers();

      const turnPromise = executeTurn({
        agentName: registered.agent,
        tool,
        model,
        nativeSessionId: null,
        prompt: text,
        questionId: entry.id
      });
      await Promise.race([turnPromise, sleep(25)]);

      context.jsonResponse(res, 202, {
        ok: true,
        agent: registered.agent,
        tool,
        status: 'busy',
        entry,
        state: context.responseState(res)
      });
    } catch (error) {
      context.errorResponse(res, error.status || 400, error.message);
    }
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/chat/send') {
    try {
      const body = await context.readJson(req);
      if (typeof body.agent !== 'string' || !body.agent.trim()) {
        throw new Error('agent must be a non-empty string.');
      }
      context.requiredText(body.text, 'text');
      const agentName = body.agent.trim();
      const text = body.text.trim();

      const target = context.getAgentByName(agentName);
      if (!target) {
        context.errorResponse(res, 404, `Agent "${agentName}" is not registered.`);
        return true;
      }

      if (target.status === 'offline') {
        context.errorResponse(
          res,
          409,
          target.lastError || `${target.name} is offline. Resume the session or choose another agent.`,
          { offline: true, canResume: Boolean(target.nativeSessionId), agent: target.name }
        );
        return true;
      }

      if (context.answerLocked() || target.status === 'busy') {
        const answeringAgent = runtime().current.answering.agent || target.name;
        context.errorResponse(res, 409, `${answeringAgent} is currently answering a question.`);
        return true;
      }

      const tools = await context.agentRunner.detectTools();
      if (!target.tool || !isToolAvailable(tools, target.tool)) {
        const reason = !target.tool
          ? `${target.name} has no bound CLI tool session and cannot receive chat messages directly.`
          : `CLI tool "${target.tool}" for ${target.name} is not available on PATH.`;
        context.updateAgentSession(target.name, { status: 'offline', lastError: reason });
        runtime().stateVersion += 1;
        context.notifyWatchers();
        context.errorResponse(res, 409, reason, {
          offline: true,
          canResume: Boolean(target.nativeSessionId),
          agent: target.name
        });
        return true;
      }

      const entry = recordQuestion(target.name, text);
      context.updateAgentSession(target.name, { status: 'busy', lastError: null });
      runtime().stateVersion += 1;
      context.notifyWatchers();

      const turnPromise = executeTurn({
        agentName: target.name,
        tool: target.tool,
        model: target.model && target.model.toLowerCase() !== target.tool ? target.model : '',
        nativeSessionId: target.nativeSessionId || null,
        prompt: text,
        questionId: entry.id
      });
      await Promise.race([turnPromise, sleep(25)]);

      context.jsonResponse(res, 202, {
        ok: true,
        agent: target.name,
        status: 'busy',
        entry,
        state: context.responseState(res)
      });
    } catch (error) {
      context.errorResponse(res, error.status || 400, error.message);
    }
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/chat/resume') {
    try {
      const body = await context.readJson(req);
      if (typeof body.agent !== 'string' || !body.agent.trim()) {
        throw new Error('agent must be a non-empty string.');
      }
      if (body.text !== undefined && body.text !== null && typeof body.text !== 'string') {
        throw new Error('text must be a string.');
      }
      const agentName = body.agent.trim();
      const customText = typeof body.text === 'string' && body.text.trim() ? body.text.trim() : '';

      const target = context.getAgentByName(agentName);
      if (!target) {
        context.errorResponse(res, 404, `Agent "${agentName}" is not registered.`);
        return true;
      }
      if (!target.nativeSessionId || !target.tool) {
        context.errorResponse(
          res,
          400,
          `${target.name} has no stored nativeSessionId to resume.`,
          { canResume: false, agent: target.name }
        );
        return true;
      }
      if (context.answerLocked() && runtime().current.answering.agent !== target.name) {
        const answeringAgent = runtime().current.answering.agent || 'Another agent';
        context.errorResponse(res, 409, `${answeringAgent} is currently answering a question.`);
        return true;
      }

      const tools = await context.agentRunner.detectTools();
      if (!isToolAvailable(tools, target.tool)) {
        const reason = `CLI tool "${target.tool}" for ${target.name} is not available on PATH.`;
        context.updateAgentSession(target.name, { status: 'offline', lastError: reason });
        runtime().stateVersion += 1;
        context.notifyWatchers();
        context.errorResponse(res, 409, reason, {
          offline: true,
          canResume: Boolean(target.nativeSessionId),
          agent: target.name
        });
        return true;
      }

      const entry = customText && !context.answerLocked()
        ? recordQuestion(target.name, customText)
        : null;
      const prompt = customText || 'Continue from where we left off.';

      context.updateAgentSession(target.name, { status: 'busy', lastError: null });
      runtime().stateVersion += 1;
      context.notifyWatchers();

      const turnPromise = executeTurn({
        agentName: target.name,
        tool: target.tool,
        model: target.model && target.model.toLowerCase() !== target.tool ? target.model : '',
        nativeSessionId: target.nativeSessionId,
        prompt,
        questionId: entry ? entry.id : null
      });
      const outcome = await Promise.race([turnPromise, sleep(50).then(() => null)]);
      const refreshed = context.getAgentByName(target.name);

      if (outcome && !outcome.ok) {
        context.errorResponse(
          res,
          409,
          refreshed?.lastError || outcome.error || 'Failed to resume agent session.',
          {
            offline: true,
            canResume: Boolean(refreshed?.nativeSessionId),
            agent: target.name,
            status: 'offline'
          }
        );
        return true;
      }

      context.jsonResponse(res, outcome ? 200 : 202, {
        ok: true,
        agent: target.name,
        status: refreshed?.status || (outcome ? 'online' : 'busy'),
        canResume: Boolean(refreshed?.nativeSessionId),
        ...(entry ? { entry } : {}),
        state: context.responseState(res)
      });
    } catch (error) {
      context.errorResponse(res, error.status || 400, error.message);
    }
    return true;
  }

  return false;
}
