import { ALLOWED_EFFORTS, SUPPORTED_TOOLS } from '../agent-runner.mjs';
import { USER_NAME } from '../agents.mjs';
import { codexTurnFingerprint } from '../codex-fork.mjs';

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

export function buildUnseenPrompt(rt, agent, text, syncResultFn) {
  if (!rt || typeof syncResultFn !== 'function') return text;
  const sync = syncResultFn(rt, agent?.lastSyncedHead || null);
  const unseenEntries = (sync?.unseen || []).filter(event => event && event.t === 'entry');
  if (!unseenEntries.length) return text;
  const lines = unseenEntries.map(item => {
    const speaker = item.kind === 'question'
      ? `user -> ${item.agent || 'agent'}`
      : `${item.agent || 'agent'} (${item.kind}${item.followUp ? `, follow-up to ${item.followUp}` : ''})`;
    const body = String(item.body || '').trim();
    return `- [${item.id}] ${speaker}: ${body}`;
  });
  if (sync.messageBatch?.hasMore && sync.messageBatch.beforeHead) {
    lines.push(`(Older messages omitted; run "ineedbetterui messages --beforeHead ${sync.messageBatch.beforeHead}" if needed.)`);
  }
  return `[Unseen conversation batch]\n${lines.join('\n')}\n\n${text}`;
}

export async function handleChatRoutes(req, res, url, context) {
  const runtime = () => context.runtime();
  const inbox = context.terminalInbox;

  if (req.method === 'POST' && url.pathname === '/api/inbox/wait') {
    if (!res.writer) {
      context.errorResponse(
        res,
        401,
        'Say who you are: send the token from POST /api/agents as the X-Ineedbetterui-Agent header.'
      );
      return true;
    }
    if (res.fromPage) {
      context.errorResponse(res, 403, 'Only a registered agent can wait on an inbox.');
      return true;
    }
    try {
      const body = await context.readJson(req);
      const tool = typeof body.tool === 'string' ? body.tool.trim().toLowerCase() : undefined;
      if (tool !== undefined && !SUPPORTED_TOOLS.includes(tool)) {
        throw new Error('tool must be antigravity, claude, or codex.');
      }
      const agent = context.getAgentByName(res.writer);
      const waiter = inbox.get(res.writer);
      const listening = Boolean(waiter);
      const expectedTool = tool || waiter?.tool || agent?.terminalTool || agent?.tool;
      if (body.check === true) {
        const issue = context.agentHookIssue(agent, expectedTool);
        if (issue) context.noteBlockedTerminal(res.writer, expectedTool);
        // A completed probe lets PostToolUse bind its explicit token.
        context.jsonResponse(res, 200, issue
          ? { ok: true, ready: false, listening, code: issue.code, error: issue.message }
          : { ok: true, ready: true, listening });
        return true;
      }
      if (body.read !== undefined) {
        const rt = runtime();
        const entry = rt.current.byId.get(body.read);
        if (!context.answerLocked() || rt.current.answering.question !== body.read ||
            entry?.terminalDelivery !== 'codex-queue' || entry.agent !== agent?.name) {
          context.errorResponse(res, 409, 'This browser message is no longer waiting for a reply from this agent.');
          return true;
        }
        const issue = context.agentHookIssue(agent, expectedTool);
        if (issue) {
          context.noteBlockedTerminal(res.writer, expectedTool);
          context.errorResponse(res, 409, issue.message, { code: issue.code });
          return true;
        }
        rt.current.answering.since = context.nowIso();
        rt.progress = 'Codex received the browser message.';
        rt.stateVersion += 1;
        context.notifyWatchers();
        context.jsonResponse(res, 200, terminalMessage(context.publicEntry(entry, true), { listening }));
        return true;
      }
      req.setTimeout?.(0);
      res.setTimeout?.(0);
      req.socket?.setKeepAlive?.(true, 30_000);
      const agentName = res.writer;
      context.updateAgentSession(agentName, {
        status: 'online',
        terminalTool: expectedTool,
        lastError: null
      });

      inbox.open(agentName, res, expectedTool);
      runtime().stateVersion += 1;
      context.notifyWatchers();
    } catch (error) {
      context.errorResponse(res, 400, error.message);
    }
    return true;
  }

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

  function terminalMessage(entry, extra = {}) {
    const message = { id: entry.id, text: entry.body, time: entry.time };
    return {
      ok: true, message, entry, ...extra,
      next: `Question ${entry.id} is already recorded. Answer it and use ineedbetterui record <kind> for your reply. If your inbox is no longer listening, reopen it with ineedbetterui inbox --wait.`
    };
  }

  function recordQuestion(agentName, text, terminalDelivery) {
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
      questionMode: rt.current.questionMode,
      ...(terminalDelivery ? { terminalDelivery } : {})
    };
    context.appendEvent(event);
    return context.publicEntry(rt.current.byId.get(id), true);
  }

  function recordReplyIfStillOpen(agentName, questionId, kind, rawText, nativeAnchor) {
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
      agent: agentName,
      ...(nativeAnchor ? { nativeAnchor } : {})
    };
    if (kind !== 'question' && context.currentOutlineNoForAgent) {
      const step = context.currentOutlineNoForAgent(agentName);
      if (step) event.outlineNo = step;
    }
    context.appendEvent(event);
    return context.publicEntry(rt.current.byId.get(id), true);
  }

  async function executeTurn({ agentName, tool, model, effort, nativeSessionId, prompt, questionId }) {
    let result;
    try {
      result = await context.agentRunner.runTurn({
        tool,
        prompt,
        nativeSessionId: nativeSessionId || undefined,
        model: model || undefined,
        effort: effort || undefined,
        agentKey: agentName,
        onProgress: progressText => {
          if (!progressText) return;
          const rt = runtime();
          if (!rt.current.answering.open || rt.current.answering.question !== questionId) return;
          rt.current.answering.since = context.nowIso();
          rt.progress = String(progressText).slice(0, 200);
          rt.stateVersion += 1;
          context.notifyWatchers();
          context.answerWatch?.check?.();
        }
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
      const sessionId = result.sessionId || nativeSessionId;
      const fingerprint = tool === 'codex' && result.text ? codexTurnFingerprint(prompt, result.text) : null;
      const messageId = tool === 'claude' && result.messageId ? result.messageId : null;
      const nativeAnchor = sessionId && (fingerprint || messageId)
        ? { tool, sessionId, model: model || result.model || '', effort: effort || '', fingerprint, messageId }
        : null;
      recordReplyIfStillOpen(agentName, questionId, 'report', result.text || 'Completed.', nativeAnchor);
      context.updateAgentSession(agentName, {
        ...(result.sessionId ? { nativeSessionId: result.sessionId } : {}),
        status: 'online',
        lastError: null,
        lastSyncedHead: rt.head,
        lastUsedAt: context.nowIso(),
        cacheTtlSeconds: result.cacheTtlSeconds
      });
      rt.stateVersion += 1;
      context.notifyWatchers();
      return { ok: true, sessionId: result.sessionId || nativeSessionId || null, text: result.text || '' };
    }

    if (result?.cancelled || (questionId && rt.current.answering.cancelled === questionId)) {
      context.updateAgentSession(agentName, {
        ...(result?.sessionId ? { nativeSessionId: result.sessionId } : {}),
        status: 'online',
        lastError: null,
        lastSyncedHead: rt.head
      });
      rt.stateVersion += 1;
      context.notifyWatchers();
      return { ok: false, cancelled: true, error: result?.error || 'Turn cancelled.', sessionId: result?.sessionId || nativeSessionId || null };
    }

    const errMsg = String(result?.error || 'Agent CLI turn failed.').trim();
    recordReplyIfStillOpen(agentName, questionId, 'error', errMsg);
    context.updateAgentSession(agentName, {
      ...(result?.sessionId ? { nativeSessionId: result.sessionId } : {}),
      status: 'offline',
      lastError: errMsg,
      lastSyncedHead: rt.head
    });
    rt.stateVersion += 1;
    context.notifyWatchers();
    return { ok: false, error: errMsg, sessionId: result?.sessionId || nativeSessionId || null };
  }

  if (req.method === 'GET' && url.pathname === '/api/chat/tools') {
    try {
      const tools = await context.agentRunner.detectTools();
      const toolOptions = typeof context.agentRunner.detectToolOptions === 'function'
        ? await context.agentRunner.detectToolOptions()
        : {};
      const answering = context.stateSummary(true).answering;
      const agents = context.listAgents().map(agent => ({
        ...agent,
        status: answering.open && answering.agent === agent.name ? 'busy' : (agent.status || 'online'),
        questions: runtime().questionCount.get(agent.name) || 0,
        answering: Boolean(answering.open && answering.agent === agent.name)
      }));
      context.jsonResponse(res, 200, { ok: true, tools, toolOptions, agents });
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
      if (body.effort !== undefined && body.effort !== null && typeof body.effort !== 'string') {
        throw new Error('effort must be a string.');
      }
      const model = typeof body.model === 'string' && body.model.trim() ? body.model.trim() : '';
      const effort = typeof body.effort === 'string' && body.effort.trim() ? body.effort.trim().toLowerCase() : '';
      if (effort && !ALLOWED_EFFORTS.has(effort)) {
        throw new Error('effort must be low, medium, high, xhigh, max, or ultra.');
      }
      context.requiredText(body.text, 'text');
      const text = body.text.trim();

      if (context.answerLocked()) {
        const answeringAgent = runtime().current.answering.agent || 'An agent';
        context.errorResponse(res, 409, `${answeringAgent} is currently answering a question.`);
        return true;
      }

      const tools = await context.agentRunner.detectTools();
      const registered = context.registerAgent(model || tool, { tool, effort, status: 'busy', managed: true });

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

      const prompt = buildUnseenPrompt(runtime(), { lastSyncedHead: null }, text, context.syncResult);
      const entry = recordQuestion(registered.agent, text);
      context.updateAgentSession(registered.agent, { lastSyncedHead: runtime().head });
      runtime().stateVersion += 1;
      context.notifyWatchers();

      const turnPromise = executeTurn({
        agentName: registered.agent,
        tool,
        model,
        effort,
        nativeSessionId: null,
        prompt,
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

      const terminal = target.managed ? null : context.terminalChatState(target);
      const waiter = terminal?.waiter;
      if (terminal) {
        const { hookIssue } = terminal;
        if (hookIssue) {
          context.errorResponse(res, 409, hookIssue.message, { code: hookIssue.code });
          return true;
        }
        if (!waiter) {
          context.errorResponse(res, 409, `${target.name} is not listening for messages. Reopen the ineedbetterui inbox in that agent session.`);
          return true;
        }
      }

      if (context.answerLocked() || target.status === 'busy') {
        const answeringAgent = runtime().current.answering.agent || target.name;
        context.errorResponse(res, 409, `${answeringAgent} is currently answering a question.`);
        return true;
      }

      if (waiter) {
        if (terminal.tool === 'codex' && target.nativeSessionId && typeof context.agentRunner.queueCodex === 'function') {
          const entry = recordQuestion(target.name, text, 'codex-queue');
          const rt = runtime();
          rt.progress = 'Waiting for Codex to receive the browser message.';
          context.updateAgentSession(target.name, { status: 'busy', lastError: null, lastSyncedHead: rt.head });
          rt.stateVersion += 1;
          context.notifyWatchers();

          const prompt = `ineedbetterui browser message ${entry.id}. This question is already recorded. Run ineedbetterui inbox --read ${entry.id} --agent ${target.name}. If it succeeds, answer the returned message and record your reply as ${target.name}. If it fails, report its error. Keep the existing inbox wait open.`;
          let queued;
          try {
            queued = await context.agentRunner.queueCodex({ nativeSessionId: target.nativeSessionId, text: prompt });
          } catch (error) {
            queued = { ok: false, error: error.message };
          }
          if (!queued?.ok) {
            const reason = queued?.error || 'Codex could not queue the browser message.';
            recordReplyIfStillOpen(target.name, entry.id, 'error', reason);
            context.updateAgentSession(target.name, { status: 'online', lastError: reason });
            rt.stateVersion += 1;
            context.notifyWatchers();
            context.errorResponse(res, 502, reason);
            return true;
          }
          context.jsonResponse(res, 202, {
            ok: true, agent: target.name, delivered: 'queue', status: 'busy', entry,
            state: context.responseState(res)
          });
          return true;
        }
        const entry = recordQuestion(target.name, text);
        context.updateAgentSession(target.name, {
          status: 'busy',
          lastError: null,
          lastSyncedHead: runtime().head
        });
        runtime().stateVersion += 1;
        context.notifyWatchers();

        if (!inbox.deliver(target.name, terminalMessage(entry, { listening: false }))) {
          const reason = `${target.name} disconnected before the browser message could be sent.`;
          recordReplyIfStillOpen(target.name, entry.id, 'error', reason);
          context.updateAgentSession(target.name, { status: 'offline', lastError: reason });
          runtime().stateVersion += 1;
          context.notifyWatchers();
          context.errorResponse(res, 503, reason);
          return true;
        }

        context.jsonResponse(res, 200, {
          ok: true,
          agent: target.name,
          delivered: 'inbox',
          status: 'busy',
          entry,
          state: context.responseState(res)
        });
        return true;
      }

      if (target.status === 'offline') {
        const offlineMsg = target.lastError || (
          !target.tool && !target.nativeSessionId
            ? `${target.name} is not listening for UI chat yet. In that terminal, run: ineedbetterui inbox --wait --agent ${target.name} (or pass its --token).`
            : `${target.name} is offline. Resume the session or choose another agent.`
        );
        context.errorResponse(
          res,
          409,
          offlineMsg,
          { offline: true, canResume: Boolean(target.nativeSessionId), agent: target.name }
        );
        return true;
      }

      const tools = await context.agentRunner.detectTools();
      if (!target.tool || !target.nativeSessionId || !isToolAvailable(tools, target.tool)) {
        const reason = !target.tool || !target.nativeSessionId
          ? `${target.name} is not listening for UI chat yet. In that terminal, run: ineedbetterui inbox --wait --agent ${target.name} (or pass its --token).`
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

      // Run the next turn for a browser-managed agent.
      const prompt = buildUnseenPrompt(runtime(), target, text, context.syncResult);
      const entry = recordQuestion(target.name, text);
      context.updateAgentSession(target.name, {
        status: 'busy',
        lastError: null,
        lastSyncedHead: runtime().head
      });
      runtime().stateVersion += 1;
      context.notifyWatchers();

      const turnPromise = executeTurn({
        agentName: target.name,
        tool: target.tool,
        model: target.model && target.model.toLowerCase() !== target.tool ? target.model : '',
        effort: target.effort || '',
        nativeSessionId: target.nativeSessionId || null,
        prompt,
        questionId: entry.id
      });
      await Promise.race([turnPromise, sleep(25)]);

      context.jsonResponse(res, 202, {
        ok: true,
        agent: target.name,
        delivered: 'resume',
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
      if (!target.managed) {
        const hookIssue = context.agentHookIssue(target);
        const message = hookIssue?.message || 'Reopen this agent in its terminal and invoke ineedbetterui again.';
        context.errorResponse(res, 409, message, hookIssue ? { code: hookIssue.code } : {});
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
        effort: target.effort || '',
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
