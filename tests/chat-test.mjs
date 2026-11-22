import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startProjectServer } from '../plugins/ineedbetterui/skills/ineedbetterui/ineedbetterui.mjs';
import {
  buildCommand,
  createAgentRunner,
  parseOutput
} from '../plugins/ineedbetterui/skills/ineedbetterui/lib/agent-runner.mjs';
import { createServerRuntime } from '../plugins/ineedbetterui/skills/ineedbetterui/lib/server-runtime.mjs';
import { createApiClient } from './helpers/api-client.mjs';
import { createResults } from './helpers/results.mjs';
import { removeTemp } from './helpers/temp.mjs';

const { check, finish } = createResults({ jsonDetails: true });

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'inbu-chat-')));
const projectDir = path.join(tmp, 'project');
const remoteDir = path.join(tmp, 'remote-project');
fs.mkdirSync(projectDir, { recursive: true });
fs.mkdirSync(remoteDir, { recursive: true });

const asPage = { 'X-Ineedbetterui-Agent': 'user' };

// ---------- 1. Unit tests for agent-runner.mjs (buildCommand, parseOutput, detectTools, runTurn) ----------
const claudeCmd = buildCommand({
  tool: 'claude',
  prompt: 'Hello Claude',
  nativeSessionId: 'claude-sess-42',
  model: 'claude-sonnet-4-5'
});
check(
  'buildCommand constructs Claude Code non-interactive JSON resume command',
  JSON.stringify(claudeCmd) ===
    JSON.stringify([
      'claude',
      '-p',
      'Hello Claude',
      '--output-format',
      'json',
      '--permission-mode',
      'acceptEdits',
      '--resume',
      'claude-sess-42',
      '--model',
      'claude-sonnet-4-5'
    ]),
  claudeCmd
);

const codexFreshCmd = buildCommand({
  tool: 'codex',
  prompt: 'Hello Codex',
  model: 'gpt-5-codex'
});
const codexResumeCmd = buildCommand({
  tool: 'codex',
  prompt: 'Resume Codex',
  nativeSessionId: 'codex-thread-99'
});
const claudePlaceholderModelCmd = buildCommand({
  tool: 'claude',
  prompt: 'hi',
  nativeSessionId: 's1',
  model: 'claude'
});
check(
  'buildCommand omits tool-name placeholder model for claude, codex, and antigravity',
  !claudePlaceholderModelCmd.includes('--model') &&
    !buildCommand({ tool: 'codex', prompt: 'hi', model: 'codex' }).includes('-m') &&
    !buildCommand({ tool: 'antigravity', prompt: 'hi', model: 'antigravity' }).includes('--model'),
  claudePlaceholderModelCmd
);
check(
  'buildCommand constructs Codex fresh and resume JSON commands',
  JSON.stringify(codexFreshCmd) ===
    JSON.stringify(['codex', 'exec', 'Hello Codex', '--json', '--skip-git-repo-check', '-m', 'gpt-5-codex']) &&
    JSON.stringify(codexResumeCmd) ===
      JSON.stringify(['codex', 'exec', 'resume', 'codex-thread-99', 'Resume Codex', '--json', '--skip-git-repo-check']),
  { codexFreshCmd, codexResumeCmd }
);

const agCmd = buildCommand({
  tool: 'antigravity',
  prompt: 'Hello Antigravity',
  nativeSessionId: 'ag-conv-7',
  model: 'gemini-2.5-pro'
});
check(
  'buildCommand constructs Antigravity non-interactive JSON command with conversation resume',
  JSON.stringify(agCmd) ===
    JSON.stringify([
      'agy',
      '-p',
      'Hello Antigravity',
      '--output-format',
      'json',
      '--mode',
      'accept-edits',
      '--conversation',
      'ag-conv-7',
      '--model',
      'gemini-2.5-pro'
    ]),
  agCmd
);

const parsedClaude = parseOutput(
  'claude',
  JSON.stringify({ type: 'result', subtype: 'success', result: 'Claude JSON reply', session_id: 'c-sess-1' })
);
const parsedCodex = parseOutput(
  'codex',
  [
    JSON.stringify({ type: 'thread.started', thread_id: 'cx-thread-1' }),
    JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'Codex JSONL reply' } })
  ].join('\n')
);
const parsedAg = parseOutput(
  'antigravity',
  JSON.stringify({ conversationId: 'ag-conv-1', response: 'Antigravity JSON reply' })
);
const parsedPlain = parseOutput('claude', 'Plain text fallback output');

check(
  'parseOutput extracts text and sessionId across JSON, JSONL, and plain text for all 3 tools',
  parsedClaude.text === 'Claude JSON reply' &&
    parsedClaude.sessionId === 'c-sess-1' &&
    parsedCodex.text === 'Codex JSONL reply' &&
    parsedCodex.sessionId === 'cx-thread-1' &&
    parsedAg.text === 'Antigravity JSON reply' &&
    parsedAg.sessionId === 'ag-conv-1' &&
    parsedPlain.text === 'Plain text fallback output' &&
    parsedPlain.sessionId === null,
  { parsedClaude, parsedCodex, parsedAg, parsedPlain }
);

const mockSpawnRunner = createAgentRunner({
  projectPath: projectDir,
  whichImpl: bin => bin === 'claude' || bin === 'agy',
  spawnImpl: (_bin, _args) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => {};
    setImmediate(() => {
      child.stdout.emit('data', JSON.stringify({ result: 'Spawned runner output', session_id: 'runner-sess-1' }));
      child.emit('close', 0);
    });
    return child;
  }
});
const detected = mockSpawnRunner.detectTools();
const turnOut = await mockSpawnRunner.runTurn({ tool: 'claude', prompt: 'Ping' });
check(
  'createAgentRunner detectTools and runTurn use injected whichImpl and spawnImpl',
  detected.antigravity === true &&
    detected.claude === true &&
    detected.codex === false &&
    turnOut.ok === true &&
    turnOut.text === 'Spawned runner output' &&
    turnOut.sessionId === 'runner-sess-1',
  { detected, turnOut }
);

// ---------- 2. Integration tests for /api/chat/* with mock agentRunner ----------
const turnCalls = [];
let nextTurnBehavior = ({ tool, prompt, nativeSessionId }) => ({
  ok: true,
  text: `[${tool}] answered: ${prompt}`,
  sessionId: nativeSessionId || `${tool}-session-${turnCalls.length}`,
  error: null
});
let mockAvailableTools = { antigravity: true, claude: true, codex: true };

const mockRunner = {
  detectTools: () => ({ ...mockAvailableTools }),
  buildCommand,
  parseOutput,
  runTurn: async params => {
    turnCalls.push(params);
    return await nextTurnBehavior(params);
  }
};

let server = null;
let remoteServer = null;

try {
  server = await startProjectServer({
    projectPath: projectDir,
    agentRunner: mockRunner
  });
  const base = server.url;
  const apiClient = createApiClient();
  const call = (method, route, body, headers) => apiClient.request(base, method, route, body, headers);

  // Verify UI composer HTML elements
  const pageHtml = await (await fetch(`${base}/`)).text();
  check(
    'UI page includes local-only sticky bottom chat composer with agent selector, resume button, and 3 tool options',
    pageHtml.includes('id="native-chat"') &&
      pageHtml.includes('id="chat-agent-select"') &&
      pageHtml.includes('id="chat-resume-btn"') &&
      pageHtml.includes('id="chat-input"') &&
      pageHtml.includes('id="chat-send"') &&
      pageHtml.includes('+ New Antigravity') &&
      pageHtml.includes('+ New Claude Code') &&
      pageHtml.includes('+ New Codex')
  );

  // Security: non-page requests to /api/chat/* must be rejected with 403
  const anonTools = await call('GET', '/api/chat/tools');
  const anonSpawn = await call('POST', '/api/chat/spawn', { tool: 'claude', text: 'hi' });
  const regAgent = (await call('POST', '/api/agents', { model: 'claude-opus-5' })).data;
  const asToken = { 'X-Ineedbetterui-Agent': regAgent.token };
  const agentTools = await call('GET', '/api/chat/tools', undefined, asToken);
  const agentSend = await call('POST', '/api/chat/send', { agent: regAgent.agent, text: 'hi' }, asToken);
  const agentResume = await call('POST', '/api/chat/resume', { agent: regAgent.agent }, asToken);
  check(
    'non-page requests (anonymous or agent token) to /api/chat/* return 403',
    anonTools.status === 403 &&
      anonSpawn.status === 403 &&
      agentTools.status === 403 &&
      agentSend.status === 403 &&
      agentResume.status === 403,
    {
      anonTools: anonTools.status,
      anonSpawn: anonSpawn.status,
      agentTools: agentTools.status,
      agentSend: agentSend.status,
      agentResume: agentResume.status
    }
  );

  // GET /api/chat/tools
  const initialTools = await call('GET', '/api/chat/tools', undefined, asPage);
  check(
    'GET /api/chat/tools returns available tools and registered agents without tokens or raw nativeSessionIds',
    initialTools.status === 200 &&
      initialTools.data.ok === true &&
      initialTools.data.tools.antigravity === true &&
      initialTools.data.tools.claude === true &&
      initialTools.data.tools.codex === true &&
      Array.isArray(initialTools.data.agents) &&
      initialTools.data.agents.some(a => a.name === regAgent.agent) &&
      !JSON.stringify(initialTools.data).includes(regAgent.token),
    initialTools.data
  );

  // POST /api/chat/spawn for Claude and Codex (multi-agent spawning)
  const spawnClaude = await call(
    'POST',
    '/api/chat/spawn',
    { tool: 'claude', model: 'claude-sonnet-4-5', text: 'First question to Claude' },
    asPage
  );
  const claudeAgent = spawnClaude.data.agent;
  check(
    'POST /api/chat/spawn registers new Claude agent, records question, and returns 202',
    spawnClaude.status === 202 &&
      spawnClaude.data.ok === true &&
      typeof claudeAgent === 'string' &&
      spawnClaude.data.entry?.kind === 'question' &&
      spawnClaude.data.entry?.agent === claudeAgent,
    spawnClaude.data
  );

  const spawnCodex = await call(
    'POST',
    '/api/chat/spawn',
    { tool: 'codex', model: 'gpt-5-codex', text: 'First question to Codex' },
    asPage
  );
  const codexAgent = spawnCodex.data.agent;
  check(
    'POST /api/chat/spawn registers second agent (Codex) with distinct name and records question',
    spawnCodex.status === 202 &&
      spawnCodex.data.ok === true &&
      typeof codexAgent === 'string' &&
      codexAgent !== claudeAgent,
    spawnCodex.data
  );

  // Verify both agents are online and have canResume: true after capturing sessionId
  const afterSpawnTools = await call('GET', '/api/chat/tools', undefined, asPage);
  const claudeInfo = afterSpawnTools.data.agents.find(a => a.name === claudeAgent);
  const codexInfo = afterSpawnTools.data.agents.find(a => a.name === codexAgent);
  check(
    'spawned agents transition to online with canResume: true and never expose raw nativeSessionId',
    claudeInfo?.status === 'online' &&
      claudeInfo?.canResume === true &&
      claudeInfo?.tool === 'claude' &&
      !('nativeSessionId' in claudeInfo) &&
      codexInfo?.status === 'online' &&
      codexInfo?.canResume === true &&
      codexInfo?.tool === 'codex' &&
      !('nativeSessionId' in codexInfo),
    { claudeInfo, codexInfo }
  );

  // Multi-agent switching with POST /api/chat/send
  const sendToClaude = await call(
    'POST',
    '/api/chat/send',
    { agent: claudeAgent, text: 'Follow up for Claude' },
    asPage
  );
  const lastClaudeCall = turnCalls.at(-1);
  check(
    'POST /api/chat/send to Claude passes stored nativeSessionId and records conversation turn',
    sendToClaude.status === 202 &&
      lastClaudeCall?.tool === 'claude' &&
      lastClaudeCall?.nativeSessionId === 'claude-session-1' &&
      lastClaudeCall?.prompt === 'Follow up for Claude',
    { sendToClaude: sendToClaude.data, lastClaudeCall }
  );

  const sendToCodex = await call(
    'POST',
    '/api/chat/send',
    { agent: codexAgent, text: 'Switch back to Codex' },
    asPage
  );
  const lastCodexCall = turnCalls.at(-1);
  check(
    'switching to Codex via POST /api/chat/send uses Codex nativeSessionId',
    sendToCodex.status === 202 &&
      lastCodexCall?.tool === 'codex' &&
      lastCodexCall?.nativeSessionId === 'codex-session-2' &&
      lastCodexCall?.prompt === 'Switch back to Codex',
    { sendToCodex: sendToCodex.data, lastCodexCall }
  );

  // Sending to an unbound terminal agent (no tool) marks it offline and returns 409 with offline: true
  const sendUnbound = await call(
    'POST',
    '/api/chat/send',
    { agent: regAgent.agent, text: 'Are you connected to a CLI runner?' },
    asPage
  );
  check(
    'POST /api/chat/send to an agent without a bound tool marks it offline and returns 409 with offline: true',
    sendUnbound.status === 409 &&
      sendUnbound.data.offline === true &&
      sendUnbound.data.canResume === false,
    sendUnbound.data
  );

  // Delivery / CLI execution failure marks agent offline and records error reply so answer does not stay stuck open
  nextTurnBehavior = async () => ({
    ok: false,
    text: '',
    sessionId: 'claude-session-1',
    error: 'Claude CLI process exited unexpectedly (code 1).'
  });

  const failedSend = await call(
    'POST',
    '/api/chat/send',
    { agent: claudeAgent, text: 'Trigger failure' },
    asPage
  );
  check('POST /api/chat/send initiates turn before CLI failure', failedSend.status === 202);

  const afterFailTools = await call('GET', '/api/chat/tools', undefined, asPage);
  const offlineClaude = afterFailTools.data.agents.find(a => a.name === claudeAgent);
  const stateAfterFail = (await call('GET', '/api/state', undefined, asPage)).data;
  const entriesAfterFail = (await call('GET', '/api/entries?last=5&full=1', undefined, asPage)).data.entries;
  const lastEntry = entriesAfterFail.at(-1);
  check(
    'CLI execution failure transitions agent to offline with lastError, records error entry, and closes open answer',
    offlineClaude?.status === 'offline' &&
      offlineClaude?.canResume === true &&
      /exited unexpectedly/.test(offlineClaude?.lastError || '') &&
      stateAfterFail.answering.open === false &&
      lastEntry?.kind === 'error' &&
      lastEntry?.agent === claudeAgent,
    { offlineClaude, answering: stateAfterFail.answering, lastEntry }
  );

  // Subsequent POST /api/chat/send to offline agent returns 409 with offline: true and canResume: true
  const sendWhileOffline = await call(
    'POST',
    '/api/chat/send',
    { agent: claudeAgent, text: 'Try sending while offline' },
    asPage
  );
  check(
    'POST /api/chat/send to an offline agent returns 409 with offline: true and canResume: true',
    sendWhileOffline.status === 409 &&
      sendWhileOffline.data.offline === true &&
      sendWhileOffline.data.canResume === true,
    sendWhileOffline.data
  );

  // Revival via POST /api/chat/resume using stored nativeSessionId
  nextTurnBehavior = async ({ tool, prompt, nativeSessionId }) => ({
    ok: true,
    text: `[${tool}] revived session ${nativeSessionId}: ${prompt}`,
    sessionId: nativeSessionId,
    error: null
  });

  const revived = await call(
    'POST',
    '/api/chat/resume',
    { agent: claudeAgent, text: 'Resume work after crash' },
    asPage
  );
  const resumeCall = turnCalls.at(-1);
  check(
    'POST /api/chat/resume revives offline agent to online using stored nativeSessionId',
    revived.status === 200 &&
      revived.data.ok === true &&
      revived.data.status === 'online' &&
      revived.data.canResume === true &&
      resumeCall?.nativeSessionId === 'claude-session-1' &&
      resumeCall?.prompt === 'Resume work after crash',
    { revived: revived.data, resumeCall }
  );

  // Sending again after resume succeeds
  const sendAfterResume = await call(
    'POST',
    '/api/chat/send',
    { agent: claudeAgent, text: 'Back online message' },
    asPage
  );
  const toolsAfterResume = await call('GET', '/api/chat/tools', undefined, asPage);
  const onlineClaude = toolsAfterResume.data.agents.find(a => a.name === claudeAgent);
  check(
    'POST /api/chat/send succeeds after agent is revived to online',
    sendAfterResume.status === 202 && onlineClaude?.status === 'online',
    { sendAfterResume: sendAfterResume.data, onlineClaude }
  );

  // ---------- 3. Non-loopback security check ----------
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

  const remoteTools = await remoteCall('GET', '/api/chat/tools', undefined, asPage);
  const remoteSpawn = await remoteCall('POST', '/api/chat/spawn', { tool: 'claude', text: 'remote' }, asPage);
  const remoteSend = await remoteCall('POST', '/api/chat/send', { agent: 'any', text: 'remote' }, asPage);
  const remoteResume = await remoteCall('POST', '/api/chat/resume', { agent: 'any' }, asPage);
  const remoteSessionSpoof = await remoteCall(
    'POST',
    '/api/agents/session',
    { tool: 'claude', nativeSessionId: 'spoof' },
    asPage
  );
  check(
    'non-loopback requests to /api/chat/* and user-spoofed /api/agents/session return 403',
    remoteTools.status === 403 &&
      remoteSpawn.status === 403 &&
      remoteSend.status === 403 &&
      remoteResume.status === 403 &&
      remoteSessionSpoof.status === 403,
    {
      remoteTools: remoteTools.status,
      remoteSpawn: remoteSpawn.status,
      remoteSend: remoteSend.status,
      remoteResume: remoteResume.status,
      remoteSessionSpoof: remoteSessionSpoof.status
    }
  );
} finally {
  if (server) await server.stop();
  if (remoteServer) await remoteServer.stop();
}

await removeTemp(tmp);
finish();
