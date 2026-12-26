#!/usr/bin/env node

import fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { APP_NAME, realProjectPath, recordsDirFor, sessionIdFor } from './lib/paths.mjs';
import { ingestLine, loadRuntime, QUESTION_MODES } from './lib/transcript.mjs';
import { answerBrief, nextHint, publicEntry, SHORT_REMINDER, syncResult } from './lib/sync.mjs';
import { activeOutlineItem, derivedOutline, expireOutlineClaims, mergeOutlineEdit, pageOutline, readOutlineInput, releaseOutlineClaim, stepOutlineStatus, touchOutlineClaim } from './lib/outline.mjs';
import { createOutlineLinkStore, parseOutlineOwnerHeader } from './lib/outline-link.mjs';
import { applyPatch, BROKEN_TEXT_HINT, brokenTextPath, enforceResponseLimit, refuseFinal, requiredText, statusError } from './lib/checks.mjs';
import { handleReadRoutes } from './lib/api/read.mjs';
import { handleSettingsRoutes } from './lib/api/settings.mjs';
import { handleOutlineRoutes } from './lib/api/outline.mjs';
import { handleMutationRoutes } from './lib/api/mutations.mjs';
import { handleActivityRoutes } from './lib/api/activity.mjs';
import { handleChatRoutes } from './lib/api/chat.mjs';
import { handleThreadRoutes } from './lib/api/threads.mjs';
import { handleFileRoutes } from './lib/api/files.mjs';
import { createLocalFileRoutes } from './lib/api/local-files.mjs';
import { createAgentRegistry, USER_NAME } from './lib/agents.mjs';
import { createTerminalInbox } from './lib/terminal-inbox.mjs';
import { createAgentRunner, SUPPORTED_TOOLS } from './lib/agent-runner.mjs';
import { checkAgentRecordingHooks, detectHookStatus, installHooks } from './lib/hooks.mjs';
import { createProjectInfoStore } from './lib/project-info.mjs';
import { createServerRuntime } from './lib/server-runtime.mjs';
import { createAnswerWatch, INACTIVITY_TIMEOUT_MS, lastSignOfLife, PROMPT_MS, QUIET_MS } from './lib/answer-watch.mjs';
import { createSubagentActivity } from './lib/subagent-activity.mjs';

export async function startProjectServer(feature = {}) {
  const MAX_REQUEST_BYTES = 2_000_000;
  const KINDS = new Set(['question', 'report', 'decision', 'error', 'done', 'other']);

  const projectPath = realProjectPath(feature.projectPath || process.cwd());
  const sessionId = sessionIdFor(projectPath);
  const sessionDir = recordsDirFor(projectPath);
  const dataPath = path.join(sessionDir, 'transcript.jsonl');

  function ensureSessionDir() {
    fs.mkdirSync(sessionDir, { recursive: true });
    const ignoreFile = path.join(sessionDir, '.gitignore');
    if (!fs.existsSync(ignoreFile)) fs.writeFileSync(ignoreFile, '*\n', 'utf8');
  }
  function nowIso() {
    const date = new Date();
    const pad = (value, size = 2) => String(value).padStart(size, '0');
    const offset = -date.getTimezoneOffset();
    const sign = offset >= 0 ? '+' : '-';
    const minutes = Math.abs(offset);
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
      + `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`
      + `${sign}${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
  }


  function readTranscript() {
    return fs.existsSync(dataPath) ? fs.readFileSync(dataPath) : Buffer.alloc(0);
  }

  let runtime = loadRuntime(readTranscript());

  // Returns the new head hash, which is the hash of the event just written.
  // Only the new line is parsed and hashed. The server keeps the bytes it
  // expects on disk; if the file differs (a hand edit, another process), it is
  // replayed in full first. Comparing bytes catches even a same-size edit made
  // within the file system's timestamp resolution, which a size or mtime check
  // would miss.
  function clearProgress(event) {
    if (event.t === 'entry' && !event.followUp) runtime.progress = null;
  }

  function appendEvent(event) {
    ensureSessionDir();
    const onDisk = readTranscript();
    if (!onDisk.equals(runtime.fileBytes)) runtime = loadRuntime(onDisk);
    const line = JSON.stringify(event);
    const bytes = Buffer.from(`${line}\n`, 'utf8');
    const headBefore = runtime.head;
    fs.appendFileSync(dataPath, bytes);
    ingestLine(runtime, line);
    clearProgress(event);
    runtime.fileBytes = Buffer.concat([runtime.fileBytes, bytes]);
    notifyWatchers();
    answerWatch?.check();
    // A state switch adds no hash, so there is no own event to leave out of sync.
    return runtime.head === headBefore ? null : runtime.head;
  }

  // Open pages listen on /api/events (Server-Sent Events). Every write goes
  // through appendEvent, so the server knows the moment something changes and
  // pushes the new head instead of waiting for the page to ask.
  const watchers = new Set();
  const WATCH_KEEPALIVE_MS = 25_000;

  function watchMessage() {
    return JSON.stringify({ head: runtime.head, state: runtime.stateVersion });
  }

  function notifyWatchers() {
    const message = `data: ${watchMessage()}\n\n`;
    for (const res of watchers) res.write(message);
  }

  function openWatch(req, res) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive'
    });
    res.write(`retry: 2000\ndata: ${watchMessage()}\n\n`);
    watchers.add(res);
    // A comment line now and then keeps proxies and idle timeouts from closing the stream.
    const keepalive = setInterval(() => res.write(': keepalive\n\n'), WATCH_KEEPALIVE_MS);
    req.on('close', () => {
      clearInterval(keepalive);
      watchers.delete(res);
    });
  }

  const projectLabel = path.basename(projectPath);

  function currentOutlineItems() {
    return outlineLinkStore?.isLinked()
      ? outlineLinkStore.getCachedOutline().items
      : runtime.current.outline.items;
  }

  function currentOutlineVersion() {
    return outlineLinkStore?.isLinked()
      ? outlineLinkStore.getCachedOutline().version
      : runtime.outlineVersion;
  }

  function resolveOutlineOwner(req, res) {
    const loopback = serverRuntime.isLoopbackRequest(req);
    if (res?.outlineOwner && loopback) {
      return {
        ownerAgent: res.outlineOwner.ownerAgent || res.writer || '',
        ownerSessionId: res.outlineOwner.ownerSessionId || sessionId,
        ownerLabel: res.outlineOwner.ownerLabel || projectLabel,
        fromPage: res.outlineOwner.fromPage === true,
        touch: res.outlineOwner.touch === true
      };
    }
    if (!res?.writer) return null;
    return {
      ownerAgent: res.writer,
      ownerSessionId: sessionId,
      ownerLabel: projectLabel,
      fromPage: Boolean(res.fromPage && loopback),
      touch: false
    };
  }

  function agentOutlineOwner(res) {
    if (res?.outlineOwner) {
      return {
        ownerAgent: res.outlineOwner.ownerAgent || res.writer || '',
        ownerSessionId: res.outlineOwner.ownerSessionId || sessionId,
        ownerLabel: res.outlineOwner.ownerLabel || projectLabel
      };
    }
    if (!res?.writer || res.fromPage) return null;
    return {
      ownerAgent: res.writer,
      ownerSessionId: sessionId,
      ownerLabel: projectLabel
    };
  }

  function releaseExpiredOutlineClaims() {
    const current = runtime.current.outline.items;
    const items = expireOutlineClaims(current);
    if (items !== current) appendEvent({ t: 'outline', time: nowIso(), items });
  }

  function recordOutlineHeartbeat(owner) {
    releaseExpiredOutlineClaims();
    const time = nowIso();
    if (!touchOutlineClaim([...runtime.current.outline.items], owner, time)) return false;
    appendEvent({ t: 'outline-heartbeat', time, owner });
    return true;
  }

  async function touchAgentOutlineClaim(res) {
    const owner = agentOutlineOwner(res);
    if (!owner) return false;
    if (outlineLinkStore?.isLinked()) {
      await outlineLinkStore.fetchCachedOutline({ owner: { ...owner, touch: true } });
      return true;
    }
    return recordOutlineHeartbeat(owner);
  }

  function writeResponse(res, status, payload, knownHead, ownHash = null, { brief = false, outlineEdit = false } = {}) {
    const sync = syncResult(runtime, knownHead, { ownHash });
    const owner = agentOutlineOwner(res);
    const items = currentOutlineItems();
    const briefField = brief ? { brief: answerBrief(runtime, sync, activeReplyTarget(), activeOutlineItem(items, owner)) } : {};
    const next = nextHint(runtime, res.writer, sync, activeReplyTarget(), items, owner);
    const { answering } = runtime.current;
    const editingHint = outlineEdit && answering.open && answering.agent === res.writer
      ? ' Keep reporting progress while editing the outline. Once finished, record one reply summarizing what changed.'
      : '';
    return jsonResponse(res, status, { ok: true, ...payload, ...briefField, ...outlineVersionField(), state: responseState(res), sync, next: next + editingHint });
  }


  function stateSummary(forPage = false) {
    const current = runtime.current;
    const outlineItems = currentOutlineItems();
    const lastEntry = current.entries.at(-1);
    const candidatePinTarget = current.pin?.target ? current.byId.get(current.pin.target) : null;
    const pinTarget = candidatePinTarget && candidatePinTarget.kind !== 'question'
      ? candidatePinTarget
      : null;
    const replyActive = Boolean(pinTarget && current.pinReply === pinTarget.id);
    const threadCounts = {};
    const agents = forPage ? listAgents() : null;
    for (const thread of current.threads.values()) {
      if (thread.anchorEntryId) {
        threadCounts[thread.anchorEntryId] = (threadCounts[thread.anchorEntryId] || 0) + 1;
      }
    }
    return {
      mode: 'record',
      outline: forPage ? pageOutline(outlineItems) : derivedOutline(outlineItems),
      outlineLink: outlineLinkStore ? outlineLinkStore.status() : null,
      pin: pinTarget ? {
        target: pinTarget.id,
        source: current.pin.source,
        revisionCount: pinTarget.revisions.length,
        replyActive,
        replyPersistent: replyActive && current.pinReplyPersistent === true
      } : null,
      answering: answeringSummary(),
      hooksInstalled: detectHookStatus({ homeDir: feature.hookHomeDir }).installed,
      hooksSetupRequired: feature.tutorial !== true,
      ...(forPage ? { agents, terminalSetup: terminalSetupState(agents) } : {}),
      threadCounts,
      questionMode: current.questionMode,
      broadcast: serverRuntime.state().broadcastInfo ? { ...serverRuntime.state().broadcastInfo } : null,
      maxResponseChars: current.maxResponseChars,
      messageBatchSize: current.messageBatchSize,
      head: runtime.head,
      eventCount: runtime.events.length,
      lastEntry: lastEntry ? { id: lastEntry.id, kind: lastEntry.kind, time: lastEntry.time } : null,
      entryCount: current.entries.length
    };
  }

  // Every answer to an agent ends with the core rule, since the response is the
  // only way the server reaches an agent that has forgotten its instructions.
  // The page needs no reminder: it marks all its requests as the user's.
  function jsonResponse(res, status, payload) {
    const body = JSON.stringify(res.agentFacing ? { ...payload, reminder: SHORT_REMINDER } : payload);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Length': Buffer.byteLength(body)
    });
    res.end(body);
  }

  // Every rejection carries the current settings, so an agent never needs a second
  // call to find out which limit or mode caused it.
  // Agents get every write back with the state, so it is kept small: the whole
  // outline and the broadcast QR code stay out (GET /api/outline, GET /api/state).
  // The page marks its requests and gets the full state it draws from.
  function responseState(res) {
    const full = stateSummary(res.fromPage === true);
    if (res.fromPage) return full;
    const { outline, broadcast, ...rest } = full;
    return { ...rest, broadcast: broadcast ? { enabled: broadcast.enabled, url: broadcast.url, port: broadcast.port } : null };
  }

  // The outline's version, only while there is an outline. An agent that sees a
  // number different from the one it remembers reads GET /api/outline.
  function outlineVersionField() {
    return currentOutlineItems().length ? { outlineVersion: currentOutlineVersion() } : {};
  }

  function errorResponse(res, status, message, extra = {}) {
    jsonResponse(res, status, { ok: false, error: message, written: false, ...outlineVersionField(), state: responseState(res), ...extra });
  }

  function htmlResponse(res, body) {
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Length': Buffer.byteLength(body)
    });
    res.end(body);
  }

  function readJson(req, maxBytes = MAX_REQUEST_BYTES) {
    return new Promise((resolve, reject) => {
      let total = 0;
      const chunks = [];
      req.on('data', chunk => {
        total += chunk.length;
        if (total > maxBytes) {
          reject(new Error('The request body is too large.'));
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => {
        if (!chunks.length) return resolve({});
        let body;
        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch {
          return reject(new Error('The request body is not valid JSON.'));
        }
        const broken = brokenTextPath(body);
        if (broken !== null) return reject(new Error(`${broken || 'The body'} has a lone surrogate, so it was not saved. ${BROKEN_TEXT_HINT}`));
        resolve(body);
      });
      req.on('error', reject);
    });
  }

  function currentEntry(id) {
    if (!/^a-\d+$/.test(id) || !runtime.current.byId.has(id)) throw new Error('The target reply was not found.');
    return runtime.current.byId.get(id);
  }

  function pinEntry(id) {
    const entry = currentEntry(id);
    if (entry.kind === 'question') throw new Error('Questions cannot be pinned; pin a reply.');
    return entry;
  }

  function activeReplyTarget() {
    const target = runtime.current.pinReply;
    if (!target || runtime.current.pin?.target !== target) return null;
    const entry = runtime.current.byId.get(target);
    return entry && entry.kind !== 'question' ? entry : null;
  }

  // An answer is locked from the moment a question is recorded until the reply
  // to it, so answers never interleave. One question takes one reply: a reply too
  // long for the limit is written shorter, never split in two. An idle answer
  // unlocks after the inactivity timeout, so a stopped agent cannot block it for good.
  function answerLocked() {
    const { answering } = runtime.current;
    return answering.open && Date.now() - lastSignOfLife(answering) < INACTIVITY_TIMEOUT_MS;
  }

  // The test suites shorten the progress clock; nothing else sets these.
  const clockMs = (name, fallback) => Number(process.env[name]) > 0 ? Number(process.env[name]) : fallback;
  const subagentActivity = createSubagentActivity();
  const answerWatch = createAnswerWatch({
    answering: () => runtime.current.answering,
    locked: answerLocked,
    notifyWatchers,
    bumpState: () => { runtime.stateVersion += 1; },
    promptMs: clockMs('INEEDBETTERUI_PROGRESS_PROMPT_MS', PROMPT_MS),
    quietMs: clockMs('INEEDBETTERUI_PROGRESS_QUIET_MS', QUIET_MS)
  });

  function answeringSummary() {
    const { answering } = runtime.current;
    const locked = answerLocked();
    return {
      open: locked,
      since: answering.since,
      agent: locked ? answering.agent : null,
      question: locked ? answering.question : null,
      progress: locked ? runtime.progress : null,
      quiet: locked && answerWatch.quiet(),
      waiting: locked && answerWatch.waiting(),
      subagents: locked ? subagentActivity.count(answering.agent) : 0,
      cancelled: answering.cancelled ?? null
    };
  }

  function refuseOtherAnswer(res) {
    const { answering } = runtime.current;
    if (!answerLocked() || !answering.agent || answering.agent === res.writer) return;
    throw statusError(409, `${answering.agent} is answering this question, so nothing was recorded. Wait for that reply and record the user's next message as a new question.`);
  }

  // The outline step a reply belongs to, written down as it is recorded so the
  // page can tie the two together. The agent sends nothing for this.
  function currentOutlineNo(res) {
    return activeOutlineItem(currentOutlineItems(), agentOutlineOwner(res))?.no;
  }

  function currentOutlineNoForAgent(agentName) {
    if (!agentName) return undefined;
    return activeOutlineItem(currentOutlineItems(), {
      ownerAgent: agentName,
      ownerSessionId: sessionId,
      ownerLabel: projectLabel
    })?.no;
  }

  const projectInfoStore = createProjectInfoStore({
    appName: APP_NAME, sessionId, projectPath, sessionDir, nowIso
  });
  const { readProjectInfo, writeProjectInfo } = projectInfoStore;
  const { bindAgentSession, getAgentByName, identify, listAgents: listRegisteredAgents, registerAgent, updateAgentSession } = createAgentRegistry({ readProjectInfo, writeProjectInfo, nowIso });
  const agentRunner = feature.agentRunner || createAgentRunner({ projectPath });
  void agentRunner.prefetchToolOptions?.();
  const terminalInbox = createTerminalInbox({
    respond: jsonResponse,
    onDisconnect(name) {
      const { answering } = runtime.current;
      if (!answering.open || answering.agent !== name) updateAgentSession(name, { status: 'offline' });
      runtime.stateVersion += 1;
      notifyWatchers();
    }
  });
  let blockedTerminal = null;
  const sideTokens = new Map();
  const agentHookIssue = (agent, tool) => checkAgentRecordingHooks({
    recordsDir: sessionDir, agent, tool, homeDir: feature.hookHomeDir
  });
  function noteBlockedTerminal(name, tool) {
    if (!tool || (blockedTerminal?.name === name && blockedTerminal.tool === tool)) return;
    blockedTerminal = { name, tool };
    runtime.stateVersion += 1;
    notifyWatchers();
  }
  function terminalSetupState(agents) {
    if (!blockedTerminal) return null;
    const { name, tool } = blockedTerminal;
    const agent = getAgentByName(name);
    const hookIssue = agent && agentHookIssue(agent, tool);
    if (!hookIssue || agents.some(item => item.liveBridge && item.canChat && item.tool === tool)) {
      blockedTerminal = null;
      return null;
    }
    return { name, tool, hookIssue };
  }
  function terminalChatState(agent, waiter = terminalInbox.get(agent.name)) {
    const tool = waiter?.tool || agent.terminalTool || agent.tool;
    return { waiter, tool, hookIssue: agentHookIssue(agent, tool) };
  }
  const listAgents = () => listRegisteredAgents().map(agent => {
    const waiter = terminalInbox.get(agent.name);
    const liveBridge = Boolean(waiter);
    const terminal = waiter ? terminalChatState(getAgentByName(agent.name) || agent, waiter) : null;
    const tool = terminal?.tool || agent.tool;
    const hookIssue = terminal?.hookIssue || null;
    const answering = runtime.current.answering;
    const canChat = (liveBridge && !hookIssue) || (
      agent.managed && (
        (agent.status === 'online' && agent.canResume) ||
        (agent.status === 'busy' && answering.open && answering.agent === agent.name)
      )
    );
    return { ...agent, tool, liveBridge, canChat, hookIssue, subagents: subagentActivity.count(agent.name) };
  });
  const outlineLinkStore = createOutlineLinkStore({
    readProjectInfo,
    writeProjectInfo,
    sessionId,
    projectPath,
    nowIso,
    onRemoteChange: () => {
      runtime.stateVersion += 1;
      notifyWatchers();
    }
  });
  process.on('exit', () => outlineLinkStore.close());
  // A source checkout carries development tools in scripts/dev-tools.mjs. The
  // npm package does not ship that folder, so an installed server never loads them.
  const devToolsPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', 'scripts', 'dev-tools.mjs');
  const devTools = feature.tutorial !== true && fs.existsSync(devToolsPath)
    ? (await import(pathToFileURL(devToolsPath).href)).createDevTools({ mode: feature.mode || 'local' })
    : null;
  const serverRuntime = (feature.createRuntime || createServerRuntime)({
    appName: APP_NAME, sessionId, sessionDir, dataPath, preferredPort: devTools?.preferredPort,
    requestHandler, ensureSessionDir, nowIso, appendEvent, projectInfoStore
  });

  const OPEN_ROUTES = new Set(['/api/agents', '/api/agents/session', '/api/outline/link']);

  const fileApiContext = { sessionDir, readJson, jsonResponse, errorResponse };
  const handleLocalFileRoutes = createLocalFileRoutes({
    projectPath, runtime: () => runtime, isLoopbackRequest: req => serverRuntime.isLoopbackRequest(req), readJson, jsonResponse, errorResponse
  });

  const readApiContext = {
    appName: APP_NAME,
    mode: feature.mode || 'local',
    sessionId,
    projectPath,
    isLoopbackRequest: serverRuntime.isLoopbackRequest,
    state: () => ({ runtime, ...serverRuntime.state() }),
    openWatch,
    jsonResponse,
    errorResponse,
    stateSummary,
    listAgents,
    syncResult,
    publicEntry: (entry, full) => publicEntry(entry, full, runtime.current.questionMode)
  };

  const settingsApiContext = {
    questionModes: QUESTION_MODES,
    readJson,
    nowIso,
    isLoopbackRequest: serverRuntime.isLoopbackRequest,
    appendEvent,
    settingsFeature: feature.settings,
    serverRuntime,
    writeResponse,
    errorResponse
  };

  const outlineApiContext = {
    runtime: () => runtime,
    sessionId,
    projectLabel,
    outlineLinkStore,
    resolveOutlineOwner,
    readJson,
    jsonResponse,
    errorResponse,
    writeResponse,
    responseState,
    appendEvent,
    nowIso,
    isLoopbackRequest: serverRuntime.isLoopbackRequest,
    derivedOutline,
    pageOutline,
    readOutlineInput,
    mergeOutlineEdit,
    stepOutlineStatus,
    releaseOutlineClaim,
    recordOutlineHeartbeat
  };

  const mutationApiContext = {
    tutorial: feature.tutorial === true,
    runtime: () => runtime,
    kinds: KINDS,
    readJson,
    requiredText,
    publicEntry: (entry, full) => publicEntry(entry, full, runtime.current.questionMode),
    writeResponse,
    answerLocked,
    statusError,
    refuseFinal,
    refuseOtherAnswer,
    activeReplyTarget,
    enforceResponseLimit,
    currentOutlineNo,
    touchAgentOutlineClaim,
    nowIso,
    appendEvent,
    errorResponse,
    applyPatch,
    currentEntry,
    jsonResponse,
    notifyWatchers,
    responseState,
    answerWatch,
    pinEntry,
    isLoopbackRequest: serverRuntime.isLoopbackRequest,
    agentRunner,
    updateAgentSession
  };

  const chatApiContext = {
    runtime: () => runtime,
    agentRunner,
    terminalInbox,
    terminalChatState,
    syncResult,
    kinds: KINDS,
    readJson,
    requiredText,
    statusError,
    jsonResponse,
    errorResponse,
    responseState,
    stateSummary,
    notifyWatchers,
    appendEvent,
    nowIso,
    answerLocked,
    answerWatch,
    subagentActivity,
    touchAgentOutlineClaim,
    currentOutlineNoForAgent,
    agentHookIssue,
    noteBlockedTerminal,
    publicEntry: (entry, full) => publicEntry(entry, full, runtime.current.questionMode),
    isLoopbackRequest: serverRuntime.isLoopbackRequest,
    bindAgentSession,
    getAgentByName,
    listAgents,
    registerAgent,
    updateAgentSession
  };
  chatApiContext.openSideScope = threadId => {
    const token = randomBytes(24).toString('base64url');
    sideTokens.set(token, threadId);
    return { token, close: () => sideTokens.delete(token) };
  };

  async function handleApi(req, res, url) {
    releaseExpiredOutlineClaims();
    if (url.pathname === '/api/hooks' && (req.method === 'GET' || req.method === 'POST')) {
      if (!res.fromPage || !serverRuntime.isLoopbackRequest(req)) {
        return errorResponse(res, 403, 'Open the local page on the computer running this server to manage hooks.');
      }
      if (req.method === 'GET') return jsonResponse(res, 200, { ok: true, ...detectHookStatus({ homeDir: feature.hookHomeDir }) });
      if (req.headers.origin !== `http://${req.headers.host}`) {
        return errorResponse(res, 403, 'Install hooks from this page or use the terminal command.');
      }
      try {
        const body = await readJson(req);
        const results = installHooks({ homeDir: feature.hookHomeDir, requiredTool: body.tool });
        runtime.stateVersion += 1;
        notifyWatchers();
        return jsonResponse(res, 200, { ok: true, ...detectHookStatus({ homeDir: feature.hookHomeDir }), results });
      } catch (error) {
        return errorResponse(res, 400, error.message);
      }
    }
    if (await handleActivityRoutes(req, res, url, chatApiContext)) return;

    if (await handleChatRoutes(req, res, url, chatApiContext)) return;

    if (await handleThreadRoutes(req, res, url, chatApiContext)) return;

    if (req.method !== 'GET' && !OPEN_ROUTES.has(url.pathname) && !res.writer) {
      return errorResponse(res, 401, 'Say who you are: send the token from POST /api/agents as the X-Ineedbetterui-Agent header. Register once with the model you run as, then send that header with every write.');
    }
    if (req.method === 'POST' && !res.fromPage && !feature.tutorial &&
        ['/api/entries', '/api/pin/edit', '/api/progress'].includes(url.pathname)) {
      const agent = getAgentByName(res.writer);
      const tool = agent?.terminalTool || terminalInbox.get(res.writer)?.tool;
      if (tool && !agent?.managed) {
        const issue = agentHookIssue(agent, tool);
        if (issue) {
          noteBlockedTerminal(agent.name, tool);
          return errorResponse(res, 409, issue.message, { code: issue.code, next: issue.message });
        }
      }
    }
    if (req.method === 'POST' && url.pathname === '/api/agents') {
      try {
        const body = await readJson(req);
        if (body.model !== undefined && typeof body.model !== 'string') throw new Error('model must be a string, such as the model you run as.');
        if (body.tool !== undefined && !SUPPORTED_TOOLS.includes(body.tool)) {
          throw new Error('tool must be antigravity, claude, or codex.');
        }
        const registered = registerAgent(body.model, { terminalTool: body.tool });
        runtime.stateVersion += 1;
        notifyWatchers();
        return jsonResponse(res, 201, { ok: true, ...registered, next: `You are ${registered.agent}. Send token as the X-Ineedbetterui-Agent header with every write. Start "ineedbetterui inbox --wait --tool <your CLI> --token ${registered.token}" in the background now, even if hooks are missing (use antigravity, claude, or codex). Then run "ineedbetterui inbox --check --tool <your CLI> --token ${registered.token}" in a separate foreground tool call to confirm listening and hook readiness.` });
      } catch (error) {
        return errorResponse(res, 400, error.message);
      }
    }
    if (await handleFileRoutes(req, res, url, fileApiContext)) return;

    if (await handleLocalFileRoutes(req, res, url)) return;

    if (handleReadRoutes(req, res, url, readApiContext)) return;

    if (await handleSettingsRoutes(req, res, url, settingsApiContext)) return;

    if (await handleMutationRoutes(req, res, url, mutationApiContext)) return;

    if (await handleOutlineRoutes(req, res, url, outlineApiContext)) return;

    if (devTools && await devTools.handleApi(req, res, url, {
      fromPage: res.fromPage, isLoopback: serverRuntime.isLoopbackRequest(req), port: serverRuntime.state().serverPort, readJson, jsonResponse, errorResponse
    })) return;

    return errorResponse(res, 404, 'API route not found.');
  }

  // The page is assembled once from ui/: the shell with the stylesheet and the
  // script inlined. It carries no transcript data; the script loads that from
  // the API after the page is shown, so the page is the same small file however
  // long the transcript grows.
  const uiDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'ui');
  const readUi = name => fs.readFileSync(path.join(uiDir, name), 'utf8');
  const uiAssets = feature.ui || {};
  const featureSettings = uiAssets.settingsHtml ?? readUi('broadcast-install.html');
  const pageHtml = readUi('page.html').replace('<!--FEATURE_SETTINGS-->', () => featureSettings)
    .replace('/*CSS*/', () => [readUi('page.css'), uiAssets.css || '', devTools?.ui.css || ''].join('\n'))
    .replace('/*JS*/', () => [readUi('markdown.js'), readUi('diagrams.js'), readUi('entries.js'), readUi('settings.js'), readUi('layout.js'), readUi('transcript.js'), uiAssets.script || '', readUi('page.js'), devTools?.ui.script || ''].join('\n'));

  const LOCAL_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '[::1]']);
  const READ_METHODS = new Set(['GET', 'HEAD']);

  // Guards a local server against other web pages: a Host check stops DNS
  // rebinding, and requiring a JSON body plus a same-origin Origin stops
  // cross-site form posts.
  function requestRefusal(req, url) {
    const allowedHosts = new Set([...LOCAL_HOSTNAMES, ...(feature.allowedHosts?.(serverRuntime) || [])]);
    if (!allowedHosts.has(url.hostname)) return 'Host not allowed.';
    if (feature.authorize) {
      const refusal = feature.authorize(req, url, serverRuntime);
      if (refusal) return refusal;
    } else if (!serverRuntime.isLoopbackRequest(req)) {
      return 'Only this computer can access local mode.';
    }
    if (READ_METHODS.has(req.method)) return null;
    const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (type !== 'application/json') return 'Writes need Content-Type: application/json.';
    const origin = req.headers.origin;
    if (origin && origin !== `http://${req.headers.host}`) return 'Cross-origin writes are not accepted.';
    return null;
  }

  function requestHandler(req, res) {
    return (async () => {
      try {
        const url = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
        const sideThreadId = sideTokens.get(req.headers['x-ineedbetterui-agent']);
        if (sideThreadId && (req.method !== 'GET' || url.pathname !== `/api/threads/${sideThreadId}/context`)) {
          return jsonResponse(res, 403, { ok: false, error: 'This credential is limited to one side chat.' });
        }
        res.writer = identify(req);
        if (serverRuntime.isLoopbackRequest(req) && req.headers['x-ineedbetterui-outline-owner']) {
          const owner = parseOutlineOwnerHeader(String(req.headers['x-ineedbetterui-outline-owner']));
          if (owner) {
            res.outlineOwner = owner;
            if (!res.writer && url.pathname.startsWith('/api/outline')) {
              res.writer = owner.fromPage ? USER_NAME : (owner.ownerAgent || null);
            }
          }
        }
        res.fromPage = res.outlineOwner ? res.outlineOwner.fromPage === true : res.writer === USER_NAME;
        const refusal = requestRefusal(req, url);
        // A rejected transport request must not receive transcript state or a shared URL.
        if (refusal) return jsonResponse(res, 403, { ok: false, error: refusal, written: false });
        res.agentFacing = !res.fromPage;
        if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
        if (req.method === 'GET' && url.pathname === '/') {
          return htmlResponse(res, pageHtml);
        }
        return errorResponse(res, 404, 'Not found.');
      } catch (error) {
        return errorResponse(res, 500, error.message || 'Server error');
      }
    })();
  }

  await devTools?.beforeStart();
  await serverRuntime.start();
  runtime = loadRuntime(readTranscript());
  const claimTimer = setInterval(() => {
    try {
      releaseExpiredOutlineClaims();
    } catch (error) {
      console.error(`Could not release expired outline claims: ${error.message}`);
    }
    if (subagentActivity.dropStale()) {
      runtime.stateVersion += 1;
      notifyWatchers();
    }
  }, 1000);
  claimTimer.unref();
  const port = serverRuntime.state().serverPort;
  return {
    port,
    url: port ? `http://127.0.0.1:${port}` : null,
    serverRuntime,
    stop: async () => {
      clearInterval(claimTimer);
      outlineLinkStore.close();
      terminalInbox.close();
      for (const res of watchers) {
        try { res.end(); } catch {}
      }
      watchers.clear();
      await serverRuntime.stop?.();
    }
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  if (process.argv.includes('--broadcast')) {
    console.error('This package provides local mode only. LAN sharing is the separate ineedbetterui-broadcast package; see references/broadcast.md in the installed skill.');
    process.exitCode = 1;
  } else {
    startProjectServer().catch(error => { console.error(error.message); process.exitCode = 1; });
  }
}
