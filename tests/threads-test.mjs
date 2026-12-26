import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startProjectServer } from '../plugins/ineedbetterui/skills/ineedbetterui/ineedbetterui.mjs';
import { buildCommand, parseOutput, readTurnMetadata } from '../plugins/ineedbetterui/skills/ineedbetterui/lib/agent-runner.mjs';
import { codexTurnFingerprint } from '../plugins/ineedbetterui/skills/ineedbetterui/lib/codex-fork.mjs';
import { createServerRuntime } from '../plugins/ineedbetterui/skills/ineedbetterui/lib/server-runtime.mjs';
import { createApiClient } from './helpers/api-client.mjs';
import { createResults } from './helpers/results.mjs';
import { removeTemp } from './helpers/temp.mjs';

const { check, finish } = createResults({ jsonDetails: true });

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'inbu-threads-')));
const projectDir = path.join(tmp, 'project');
const remoteDir = path.join(tmp, 'remote-project');
fs.mkdirSync(projectDir, { recursive: true });
fs.mkdirSync(remoteDir, { recursive: true });

const asPage = { 'X-Ineedbetterui-Agent': 'user' };

const turnCalls = [];
const forkCalls = [];
let nextTurnBehavior = ({ tool, prompt, nativeSessionId }) => ({
  ok: true,
  text: `[${tool} side reply #${turnCalls.length}]`,
  sessionId: nativeSessionId || `${tool}-side-session-${turnCalls.length}`,
  error: null
});

const mockRunner = {
  detectTools: () => ({ antigravity: true, claude: true, codex: true }),
  buildCommand,
  parseOutput,
  forkCodex: async anchor => {
    forkCalls.push(anchor);
    return 'codex-forked-session';
  },
  runTurn: async params => {
    turnCalls.push(params);
    return await nextTurnBehavior(params);
  }
};

let server = null;
let remoteServer = null;

try {
  const claudeOutput = [
    { type: 'assistant', uuid: 'reply-uuid', message: { model: 'haiku', content: [{ type: 'text', text: 'Reply' }] } },
    { type: 'result', result: 'Reply', usage: { cache_read_input_tokens: 0 } }
  ].map(event => JSON.stringify(event)).join('\n');
  const claudeMetadata = readTurnMetadata('claude', claudeOutput, 'Reply');
  const claudeCommand = buildCommand({ tool: 'claude', prompt: 'Next', nativeSessionId: 'source-session', forkMessageId: 'reply-uuid' });
  check('Claude records the matching reply UUID and forks through it while retaining an actual zero cache count',
    claudeMetadata.messageId === 'reply-uuid' && claudeMetadata.cachedInputTokens === 0 &&
    claudeCommand.includes('--fork-session') && claudeCommand.includes('--resume-session-at=reply-uuid'));

  server = await startProjectServer({
    projectPath: projectDir,
    agentRunner: mockRunner
  });
  let base = server.url;
  const apiClient = createApiClient();
  const call = (method, route, body, headers = {}) =>
    apiClient.request(base, method, route, body, { Connection: 'close', ...headers });

  // 1. Verify UI HTML includes side-chat drawer and entry side-chat buttons
  const pageHtml = await (await fetch(`${base}/`)).text();
  check(
    'UI page includes a separate side-chat composer and model controls',
    pageHtml.includes('id="side-chat-drawer"') &&
      pageHtml.includes('id="side-chat-anchor"') &&
      pageHtml.includes('id="side-chat-thread-select"') &&
      pageHtml.includes('id="side-chat-new"') &&
      pageHtml.includes('id="side-chat-tool"') &&
      pageHtml.includes('id="side-chat-close"') &&
      pageHtml.includes('id="side-chat-messages"') &&
      pageHtml.includes('id="side-chat-form"') &&
      pageHtml.includes('id="side-chat-input"') &&
      pageHtml.includes('id="side-chat-send"') &&
      pageHtml.includes('side-chat-toggle') &&
      pageHtml.includes('id="side-chat-model"') &&
      pageHtml.includes('id="side-chat-effort"') &&
      !pageHtml.includes('Send to main')
  );

  // 2. Populate main transcript with 6 entries (a-1 .. a-6)
  const reg = (await call('POST', '/api/agents', { model: 'claude-opus-5' })).data;
  const asMainAgent = { 'X-Ineedbetterui-Agent': reg.token };

  for (let i = 1; i <= 3; i += 1) {
    const q = await call(
      'POST',
      '/api/entries',
      {
        kind: 'question',
        rawBody: `MAIN_ENTRY_${2 * i - 1}_QUESTION`,
        cleanedBody: `MAIN_ENTRY_${2 * i - 1}_QUESTION`
      },
      asMainAgent
    );
    const r = await call(
      'POST',
      '/api/entries',
      {
        kind: 'report',
        body: `MAIN_ENTRY_${2 * i}_REPORT`
      },
      asMainAgent
    );
    check(`populated main entries a-${2 * i - 1} and a-${2 * i}`, q.status === 201 && r.status === 201);
  }

  const stateBeforeThreads = (await call('GET', '/api/state', undefined, asPage)).data;
  const headBeforeThreads = stateBeforeThreads.head;

  // 3. Create side thread anchored at a-2 when main has a-1..a-6
  const createdThreadRes = await call(
    'POST',
    '/api/threads',
    { anchorEntryId: 'a-2', tool: 'claude', title: 'Deep dive on a-2' },
    asPage
  );
  const threadId = createdThreadRes.data.thread?.id;
  const stateAfterCreate = (await call('GET', '/api/state', undefined, asPage)).data;
  const syncAfterCreate = (await call('GET', `/api/sync?knownHead=${headBeforeThreads}`, undefined, asMainAgent)).data;

  check(
    'POST /api/threads creates thread t-1 at a-2 without altering main head or sync.unseen, and updates threadCounts',
    createdThreadRes.status === 201 &&
      threadId === 't-1' &&
      createdThreadRes.data.thread.anchorEntryId === 'a-2' &&
      stateAfterCreate.head === headBeforeThreads &&
      stateAfterCreate.threadCounts?.['a-2'] === 1 &&
      syncAfterCreate.status === 'current' &&
      syncAfterCreate.unseen.length === 0,
    { thread: createdThreadRes.data.thread, headBeforeThreads, headAfter: stateAfterCreate.head, syncAfterCreate }
  );

  // 4. Verify GET /api/threads/:id/context strictly slices a-1..a-2 and excludes a-3..a-6
  const ctxRes = await call('GET', `/api/threads/${threadId}/context`, undefined, asPage);
  const mainEntryIds = (ctxRes.data.mainEntries || []).map(entry => entry.id);
  check(
    'GET /api/threads/:id/context contains only a-1..a-2 and strictly excludes a-3..a-6',
    ctxRes.status === 200 &&
      JSON.stringify(mainEntryIds) === JSON.stringify(['a-1', 'a-2']) &&
      ctxRes.data.promptText.includes('MAIN_ENTRY_1_QUESTION') &&
      ctxRes.data.promptText.includes('MAIN_ENTRY_2_REPORT') &&
      !ctxRes.data.promptText.includes('MAIN_ENTRY_3_QUESTION') &&
      !ctxRes.data.promptText.includes('MAIN_ENTRY_4_REPORT') &&
      !ctxRes.data.promptText.includes('MAIN_ENTRY_5_QUESTION') &&
      !ctxRes.data.promptText.includes('MAIN_ENTRY_6_REPORT'),
    { mainEntryIds, promptText: ctxRes.data.promptText }
  );

  // 5. Open a question in main transcript (a-7) so main current.answering.open === true,
  // then verify side thread works independently and prompt excludes a-3..a-7!
  const openMainQ = await call(
    'POST',
    '/api/entries',
    {
      kind: 'question',
      rawBody: 'MAIN_ENTRY_7_OPEN_QUESTION',
      cleanedBody: 'MAIN_ENTRY_7_OPEN_QUESTION'
    },
    asMainAgent
  );
  const headWithOpenMainQ = openMainQ.data.sync.head;
  check(
    'main transcript now has an open unanswered question a-7',
    openMainQ.status === 201 && openMainQ.data.state.answering.open === true
  );

  const firstTurnRes = await call(
    'POST',
    `/api/threads/${threadId}/messages`,
    { text: 'Side question about entry 2', tool: 'claude' },
    asPage
  );
  const firstCall = turnCalls.at(-1);
  const stateAfterFirstSideTurn = (await call('GET', '/api/state', undefined, asPage)).data;
  const syncAfterFirstSideTurn = (
    await call('GET', `/api/sync?knownHead=${headWithOpenMainQ}`, undefined, asMainAgent)
  ).data;

  check(
    'side thread turn succeeds while main answering.open === true, passes only a-1..a-2 to agentRunner.runTurn, and leaves main head/answering untouched',
    firstTurnRes.status === 201 &&
      firstTurnRes.data.entries.length === 2 &&
      firstTurnRes.data.entries[0].kind === 'question' &&
      firstTurnRes.data.entries[1].kind === 'report' &&
      firstTurnRes.data.thread.nativeSessionId === 'claude-side-session-1' &&
      firstTurnRes.data.thread.answering.open === false &&
      Boolean(firstCall) &&
      firstCall.prompt.includes('MAIN_ENTRY_1_QUESTION') &&
      firstCall.prompt.includes('MAIN_ENTRY_2_REPORT') &&
      firstCall.prompt.includes('Side question about entry 2') &&
      !firstCall.prompt.includes('MAIN_ENTRY_3_QUESTION') &&
      !firstCall.prompt.includes('MAIN_ENTRY_4_REPORT') &&
      !firstCall.prompt.includes('MAIN_ENTRY_5_QUESTION') &&
      !firstCall.prompt.includes('MAIN_ENTRY_6_REPORT') &&
      !firstCall.prompt.includes('MAIN_ENTRY_7_OPEN_QUESTION') &&
      stateAfterFirstSideTurn.answering.open === true &&
      stateAfterFirstSideTurn.answering.question === 'a-7' &&
      stateAfterFirstSideTurn.head === headWithOpenMainQ &&
      syncAfterFirstSideTurn.status === 'current' &&
      syncAfterFirstSideTurn.unseen.length === 0,
    { firstTurn: firstTurnRes.data, firstCall }
  );

  // 6. Multi-turn side chat reuses thread.nativeSessionId
  const secondTurnRes = await call(
    'POST',
    `/api/threads/${threadId}/messages`,
    { text: 'Second turn in side thread' },
    asPage
  );
  const secondCall = turnCalls.at(-1);
  check(
    'follow-up turn in side thread reuses stored thread.nativeSessionId',
    secondTurnRes.status === 201 &&
      secondTurnRes.data.entries.length === 4 &&
      secondCall?.nativeSessionId === 'claude-side-session-1' &&
      secondCall?.prompt === 'Second turn in side thread',
    { secondTurn: secondTurnRes.data, secondCall }
  );

  // 7. Create a second thread at a-4 and test GET /api/threads?anchorEntryId=...
  const secondThreadRes = await call(
    'POST',
    '/api/threads',
    { anchorEntryId: 'a-4', tool: 'codex', title: 'Thread on a-4' },
    asPage
  );
  const allThreadsRes = await call('GET', '/api/threads', undefined, asPage);
  const a2ThreadsRes = await call('GET', '/api/threads?anchorEntryId=a-2', undefined, asPage);
  const a4ThreadsRes = await call('GET', '/api/threads?anchorEntryId=a-4', undefined, asPage);
  check(
    'GET /api/threads and ?anchorEntryId filter return matching thread summaries',
    secondThreadRes.status === 201 &&
      allThreadsRes.data.threads.length === 2 &&
      a2ThreadsRes.data.threads.length === 1 &&
      a2ThreadsRes.data.threads[0].id === 't-1' &&
      a2ThreadsRes.data.threads[0].entryCount === 4 &&
      a4ThreadsRes.data.threads.length === 1 &&
      a4ThreadsRes.data.threads[0].id === 't-2',
    { all: allThreadsRes.data.threads, a2: a2ThreadsRes.data.threads, a4: a4ThreadsRes.data.threads }
  );

  // 8. Independent thread.answering lock rejects concurrent question on the same side thread with 409
  const agentOpenQ = await call(
    'POST',
    '/api/threads/t-2/messages',
    { kind: 'question', body: 'Pending question in t-2' },
    asMainAgent
  );
  const blockedWhileThreadOpen = await call(
    'POST',
    '/api/threads/t-2/messages',
    { text: 'Try summoning while t-2 answering is open' },
    asPage
  );
  const agentCloseQ = await call(
    'POST',
    '/api/threads/t-2/messages',
    { kind: 'report', body: 'Closed t-2 question' },
    asMainAgent
  );
  check(
    'thread.answering.open blocks concurrent summoning on that thread with 409 until closed',
    agentOpenQ.status === 201 &&
      agentOpenQ.data.thread.answering.open === true &&
      blockedWhileThreadOpen.status === 409 &&
      agentCloseQ.status === 201 &&
      agentCloseQ.data.thread.answering.open === false,
    { blockedWhileThreadOpen: blockedWhileThreadOpen.data }
  );

  // 9. Persistence across transcript reload (server restart)
  await server.stop();
  server = await startProjectServer({
    projectPath: projectDir,
    agentRunner: mockRunner
  });
  base = server.url;

  const afterRestartThreads = await call('GET', '/api/threads?anchorEntryId=a-2', undefined, asPage);
  const afterRestartCtx = await call('GET', '/api/threads/t-1/context', undefined, asPage);
  const thirdTurnAfterRestart = await call(
    'POST',
    '/api/threads/t-1/messages',
    { text: 'Turn after server restart' },
    asPage
  );
  const thirdCall = turnCalls.at(-1);
  check(
    'threads, thread entries, and nativeSessionId persist across transcript reload',
    afterRestartThreads.status === 200 &&
      afterRestartThreads.data.threads.length === 1 &&
      afterRestartThreads.data.threads[0].entryCount === 4 &&
      afterRestartCtx.data.thread.nativeSessionId === 'claude-side-session-1' &&
      afterRestartCtx.data.threadEntries.length === 4 &&
      thirdTurnAfterRestart.status === 201 &&
      thirdTurnAfterRestart.data.entries.length === 6 &&
      thirdCall?.nativeSessionId === 'claude-side-session-1',
    {
      afterRestartThreads: afterRestartThreads.data.threads,
      thirdCall
    }
  );

  await call('POST', '/api/entries', { kind: 'report', body: 'Close original main question.' }, asMainAgent);
  nextTurnBehavior = () => ({ ok: true, text: 'Native source reply', sessionId: 'codex-main-session' });
  await call('POST', '/api/chat/spawn', { tool: 'codex', model: 'test-codex', effort: 'high', text: 'Native source question' }, asPage);
  const mainState = await call('GET', '/api/state', undefined, asPage);
  const mainReply = mainState.data.lastEntry;
  const mainAgentCount = mainState.data.agents.length;
  const branch = await call('POST', '/api/threads', { anchorEntryId: mainReply.id }, asPage);
  let sideWrites;
  nextTurnBehavior = async ({ nativeSessionId, sideToken }) => {
    const scoped = { 'X-Ineedbetterui-Agent': sideToken };
    sideWrites = [
      (await call('POST', '/api/pin', { target: mainReply.id }, scoped)).status,
      (await call('PATCH', '/api/outline', { items: [{ no: '1', title: 'Write from side' }] }, scoped)).status
    ];
    return { ok: true, text: 'Native side reply', sessionId: nativeSessionId, cachedInputTokens: 2048 };
  };
  const branchTurn = await call('POST', `/api/threads/${branch.data.thread.id}/messages`, { text: 'Side follow-up' }, asPage);
  const branchCall = turnCalls.at(-1);
  const sourceCall = turnCalls.at(-2);
  check('managed side chat inherits options, sends only new input, and persists measured cache usage',
    branchTurn.status === 201 && branchTurn.data.thread.model === 'test-codex' && branchTurn.data.thread.effort === 'high' &&
    branchTurn.data.thread.contextMode === 'native' && branchTurn.data.thread.cachedInputTokens === 2048 &&
    forkCalls.at(-1)?.fingerprint === codexTurnFingerprint(sourceCall.prompt, 'Native source reply') &&
    branchCall.nativeSessionId === 'codex-forked-session' && branchCall.prompt === 'Side follow-up', branchTurn.data.thread);
  check('side credential cannot edit main outline or pin and the side agent stays out of the main list',
    sideWrites?.every(status => status === 403) && branchTurn.data.state.agents.length === mainAgentCount &&
      branchTurn.data.state.lastEntry.id === mainReply.id, sideWrites);

  nextTurnBehavior = ({ tool, nativeSessionId }) => ({
    ok: true, text: 'Side reply', sessionId: nativeSessionId || `${tool}-fresh-thread`
  });
  const changed = await call('POST', '/api/threads', { anchorEntryId: mainReply.id, model: 'other-model' }, asPage);
  const forkCount = forkCalls.length;
  const changedTurn = await call('POST', `/api/threads/${changed.data.thread.id}/messages`, { text: 'Different model' }, asPage);
  check('a changed model receives the selected message context in a new session',
    changedTurn.data.thread.contextMode === 'transcript' && forkCalls.length === forkCount &&
      !turnCalls.at(-1).nativeSessionId && turnCalls.at(-1).prompt.includes('Native source reply'), changedTurn.data.thread);

  // Non-loopback 403 guard for page requests.
  remoteServer = await startProjectServer({
    projectPath: remoteDir,
    agentRunner: mockRunner,
    authorize: () => null,
    createRuntime: opts => {
      const rt = createServerRuntime(opts);
      return { ...rt, isLoopbackRequest: () => false };
    }
  });
  const remoteBase = remoteServer.url;
  const remoteCall = (method, route, body, headers) => apiClient.request(remoteBase, method, route, body, headers);

  const remoteCreateThread = await remoteCall('POST', '/api/threads', { anchorEntryId: 'a-1' }, asPage);
  const remoteSendMsg = await remoteCall('POST', '/api/threads/t-1/messages', { text: 'remote summon' }, asPage);
  check(
    'non-loopback page requests to POST /api/threads and POST /api/threads/:id/messages return 403',
    remoteCreateThread.status === 403 && remoteSendMsg.status === 403,
    { remoteCreateThread: remoteCreateThread.status, remoteSendMsg: remoteSendMsg.status }
  );
} finally {
  if (server) await server.stop();
  if (remoteServer) await remoteServer.stop();
}

await removeTemp(tmp);
finish();
