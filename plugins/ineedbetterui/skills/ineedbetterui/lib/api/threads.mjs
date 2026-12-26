import { ALLOWED_EFFORTS, SUPPORTED_TOOLS } from '../agent-runner.mjs';
import { USER_NAME } from '../agents.mjs';

export function buildThreadContext(runtime, thread, publicEntry) {
  const entries = runtime?.current?.entries || [];
  const anchorIndex = entries.findIndex(entry => entry.id === thread.anchorEntryId);
  const sliced = anchorIndex >= 0 ? entries.slice(0, anchorIndex + 1) : [];
  const mainEntries = sliced.map(entry => (publicEntry ? publicEntry(entry, true) : {
    id: entry.id,
    kind: entry.kind,
    time: entry.time,
    heading: entry.heading || '',
    body: entry.body || '',
    ...(entry.agent ? { agent: entry.agent } : {})
  }));
  const threadEntries = (thread.entries || []).map(entry => ({ ...entry }));

  const mainLines = mainEntries.map(entry => {
    const speaker = entry.kind === 'question' ? 'User' : (entry.agent || 'Agent');
    const heading = entry.heading ? ` (${entry.heading})` : '';
    return `[${entry.id}] ${speaker} [${entry.kind}]${heading}:\n${entry.body || ''}`;
  });
  const threadLines = threadEntries.map(entry => {
    const speaker = entry.kind === 'question' ? 'User' : (entry.agent || 'Agent');
    return `[${entry.id}] ${speaker} [${entry.kind}]:\n${entry.body || ''}`;
  });

  const sections = [
    `Side-thread context anchored at ${thread.anchorEntryId} (main conversation entries after ${thread.anchorEntryId} are excluded):`,
    mainLines.join('\n\n')
  ];
  if (threadLines.length > 0) {
    sections.push(`Side-thread messages (${thread.id}):\n${threadLines.join('\n\n')}`);
  }

  return {
    mainEntries,
    threadEntries,
    promptText: sections.join('\n\n---\n\n')
  };
}

function formatThreadSummary(thread, includeEntries = false) {
  return {
    id: thread.id,
    anchorEntryId: thread.anchorEntryId,
    anchorHead: thread.anchorHead || null,
    title: thread.title || '',
    tool: thread.tool || null,
    model: thread.model || '',
    effort: thread.effort || '',
    contextMode: thread.contextMode,
    cachedInputTokens: thread.cachedInputTokens,
    agent: thread.agent || null,
    nativeSessionId: thread.nativeSessionId || null,
    entryCount: thread.entries.length,
    answering: { ...thread.answering },
    time: thread.time,
    ...(includeEntries ? { entries: thread.entries.map(entry => ({ ...entry })) } : {})
  };
}

function readThreadOptions(body, defaults) {
  const options = {};
  for (const key of ['tool', 'model', 'effort']) {
    const value = body[key] ?? defaults[key];
    if (value != null && typeof value !== 'string') throw new Error(`${key} must be a string.`);
    options[key] = value?.trim() || '';
  }
  options.tool = options.tool.toLowerCase();
  options.effort = options.effort.toLowerCase();
  if (options.tool && !SUPPORTED_TOOLS.includes(options.tool)) throw new Error('Choose Antigravity, Claude Code, or Codex.');
  if (options.effort && !ALLOWED_EFFORTS.has(options.effort)) throw new Error('Unsupported reasoning effort.');
  if (options.model.startsWith('-')) throw new Error('model must be a model name.');
  return options;
}

export async function handleThreadRoutes(req, res, url, context) {
  const runtime = () => context.runtime();
  function anchorDefaults(anchor) {
    const source = anchor?.nativeAnchor || context.getAgentByName?.(anchor?.agent);
    const tool = SUPPORTED_TOOLS.includes(source?.tool) ? source.tool : '';
    const model = tool && source.model && source.model !== tool ? source.model : '';
    return { tool, model, effort: tool ? source.effort || '' : '' };
  }

  if (req.method === 'GET' && url.pathname === '/api/threads') {
    const rt = runtime();
    const anchorEntryId = url.searchParams.get('anchorEntryId');
    const allThreads = [...rt.current.threads.values()];
    const filtered = anchorEntryId
      ? allThreads.filter(thread => thread.anchorEntryId === anchorEntryId)
      : allThreads;
    context.jsonResponse(res, 200, {
      ok: true,
      defaults: anchorDefaults(rt.current.byId.get(anchorEntryId)),
      threads: filtered.map(thread => formatThreadSummary(thread, false))
    });
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/threads') {
    if (res.fromPage && !context.isLoopbackRequest(req)) {
      context.errorResponse(res, 403, 'Side-chat threads can only be created from the page on this computer.');
      return true;
    }
    if (!res.writer) {
      context.errorResponse(res, 401, 'Say who you are: send the token from POST /api/agents as the X-Ineedbetterui-Agent header.');
      return true;
    }
    try {
      const body = await context.readJson(req);
      const rt = runtime();
      const anchorEntryId = typeof body.anchorEntryId === 'string' ? body.anchorEntryId.trim() : '';
      if (!anchorEntryId || !rt.current.byId.has(anchorEntryId)) {
        throw new Error('anchorEntryId must reference an existing entry in the current conversation.');
      }
      const options = readThreadOptions(body, anchorDefaults(rt.current.byId.get(anchorEntryId)));
      if (body.title !== undefined && body.title !== null && typeof body.title !== 'string') {
        throw new Error('title must be a string.');
      }
      const title = typeof body.title === 'string' && body.title.trim() ? body.title.trim() : '';
      const agent = !res.fromPage && res.writer ? res.writer : (typeof body.agent === 'string' && body.agent.trim() ? body.agent.trim() : null);
      const id = `t-${rt.nextThreadNo + 1}`;
      const event = {
        t: 'thread',
        id,
        anchorEntryId,
        anchorHead: rt.head,
        title,
        ...options,
        agent,
        nativeSessionId: null,
        time: context.nowIso()
      };
      context.appendEvent(event);
      const thread = rt.current.threads.get(id);
      context.jsonResponse(res, 201, {
        ok: true,
        thread: formatThreadSummary(thread, true),
        state: context.responseState(res)
      });
    } catch (error) {
      context.errorResponse(res, error.status || 400, error.message);
    }
    return true;
  }

  const subMatch = /^\/api\/threads\/([^/]+)\/(context|messages)$/.exec(url.pathname);
  if (!subMatch) return false;

  const threadId = decodeURIComponent(subMatch[1]);
  const subRoute = subMatch[2];

  if (req.method === 'GET' && subRoute === 'context') {
    const rt = runtime();
    const thread = rt.current.threads.get(threadId);
    if (!thread) {
      context.errorResponse(res, 404, 'Side thread not found.');
      return true;
    }
    const { mainEntries, threadEntries, promptText } = buildThreadContext(rt, thread, context.publicEntry);
    context.jsonResponse(res, 200, {
      ok: true,
      thread: formatThreadSummary(thread, true),
      mainEntries,
      threadEntries,
      promptText
    });
    return true;
  }

  if (req.method === 'POST' && subRoute === 'messages') {
    if (res.fromPage && !context.isLoopbackRequest(req)) {
      context.errorResponse(res, 403, 'Side-chat agent summoning is only available from the page on this computer.');
      return true;
    }
    if (!res.writer) {
      context.errorResponse(res, 401, 'Say who you are: send the token from POST /api/agents as the X-Ineedbetterui-Agent header.');
      return true;
    }

    const rt = runtime();
    const thread = rt.current.threads.get(threadId);
    if (!thread) {
      context.errorResponse(res, 404, 'Side thread not found.');
      return true;
    }

    if (res.fromPage && context.isLoopbackRequest(req)) {
      try {
        const body = await context.readJson(req);
        context.requiredText(body.text, 'text');
        const text = body.text.trim();

        if (thread.answering.open) {
          context.errorResponse(res, 409, 'This side thread is already waiting for a reply.');
          return true;
        }

        if (runtime().current.threads.get(threadId) !== thread) throw new Error('This side chat is no longer available.');
        const firstTurn = thread.entries.length === 0;
        const options = readThreadOptions(body, { ...thread, tool: thread.tool || 'claude' });
        if (!firstTurn && ((thread.tool && options.tool !== thread.tool) || options.model !== thread.model || options.effort !== thread.effort)) {
          throw new Error('Start a new side chat to choose a different model or effort.');
        }
        const { tool: requestedTool, model, effort } = options;
        const existingSessionId = thread.nativeSessionId;
        const agentName = thread.agent || model || requestedTool;

        const qId = `te-${rt.nextThreadEntryNo + 1}`;
        context.appendEvent({
          t: 'thread-entry',
          id: qId,
          threadId: thread.id,
          kind: 'question',
          body: text,
          agent: USER_NAME,
          time: context.nowIso()
        });

        let sessionId = existingSessionId;
        let forkMessageId;
        let contextMode = (existingSessionId && thread.contextMode) || 'transcript';
        const scope = context.openSideScope(thread.id);
        let result;
        try {
          const anchorEntry = rt.current.byId.get(thread.anchorEntryId);
          const anchor = !anchorEntry?.revisions?.length && anchorEntry?.nativeAnchor;
          if (firstTurn && anchor && anchor.tool === requestedTool && anchor.model === model && anchor.effort === effort) {
            if (requestedTool === 'codex' && anchor.fingerprint && context.agentRunner.forkCodex) {
              try { sessionId = await context.agentRunner.forkCodex(anchor); } catch {}
              if (sessionId === anchor.sessionId) sessionId = null;
            } else if (requestedTool === 'claude' && anchor.messageId) {
              sessionId = anchor.sessionId;
              forkMessageId = anchor.messageId;
            }
            if (sessionId) contextMode = 'native';
          }
          if (runtime().current.threads.get(threadId) !== thread) throw new Error('This side chat is no longer available.');
          const prompt = sessionId ? text : buildThreadContext(rt, thread, context.publicEntry).promptText;
          result = await context.agentRunner.runTurn({
            tool: requestedTool,
            prompt,
            nativeSessionId: sessionId || undefined,
            model: model || undefined,
            effort: effort || undefined,
            forkMessageId,
            sideToken: scope.token
          });
        } catch (error) {
          result = {
            ok: false,
            text: '',
            sessionId: existingSessionId || null,
            error: error.message || 'Agent CLI execution failed.'
          };
        } finally {
          scope.close();
        }

        if (runtime().current.threads.get(threadId) !== thread) throw new Error('This side chat is no longer available.');
        const capturedSessionId = result?.sessionId && result.sessionId !== (forkMessageId ? sessionId : null)
          ? result.sessionId : existingSessionId;
        if (forkMessageId && !capturedSessionId && result?.ok) {
          result = { ok: false, error: 'Claude Code did not return a separate session for the fork.' };
        }

        if (
          capturedSessionId !== thread.nativeSessionId ||
          requestedTool !== thread.tool ||
          model !== thread.model ||
          effort !== thread.effort ||
          agentName !== thread.agent ||
          contextMode !== thread.contextMode ||
          firstTurn
        ) {
          context.appendEvent({
            t: 'thread',
            id: thread.id,
            anchorEntryId: thread.anchorEntryId,
            anchorHead: thread.anchorHead,
            title: thread.title,
            tool: requestedTool,
            model,
            effort,
            contextMode,
            ...(firstTurn && result?.ok && Number.isSafeInteger(result.cachedInputTokens) ? { cachedInputTokens: result.cachedInputTokens } : {}),
            agent: agentName,
            nativeSessionId: capturedSessionId || null,
            time: thread.time
          });
        }

        const replyKind = result && result.ok ? 'report' : 'error';
        const replyBody = result && result.ok
          ? String(result.text || 'Completed.').trim()
          : String(result?.error || result?.text || 'Agent CLI turn failed.').trim();

        const rId = `te-${rt.nextThreadEntryNo + 1}`;
        context.appendEvent({
          t: 'thread-entry',
          id: rId,
          threadId: thread.id,
          kind: replyKind,
          body: replyBody,
          agent: agentName,
          time: context.nowIso()
        });

        const updatedThread = rt.current.threads.get(thread.id);
        context.jsonResponse(res, 201, {
          ok: true,
          thread: formatThreadSummary(updatedThread, true),
          entries: updatedThread.entries.map(entry => ({ ...entry })),
          state: context.responseState(res)
        });
      } catch (error) {
        context.errorResponse(res, error.status || 400, error.message);
      }
      return true;
    }

    if (res.writer && !res.fromPage) {
      try {
        const body = await context.readJson(req);
        const kind = typeof body.kind === 'string' && body.kind.trim() ? body.kind.trim() : 'report';
        if (context.kinds && !context.kinds.has(kind)) {
          throw new Error('kind must be question, report, decision, error, done or other.');
        }
        context.requiredText(body.body, 'body');
        const text = body.body.trim();
        const eId = `te-${rt.nextThreadEntryNo + 1}`;
        context.appendEvent({
          t: 'thread-entry',
          id: eId,
          threadId: thread.id,
          kind,
          body: text,
          agent: res.writer,
          time: context.nowIso()
        });
        const updatedThread = rt.current.threads.get(thread.id);
        context.jsonResponse(res, 201, {
          ok: true,
          thread: formatThreadSummary(updatedThread, true),
          entry: updatedThread.entries.at(-1),
          entries: updatedThread.entries.map(entry => ({ ...entry })),
          state: context.responseState(res)
        });
      } catch (error) {
        context.errorResponse(res, error.status || 400, error.message);
      }
      return true;
    }
  }

  return false;
}
