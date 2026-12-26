import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startProjectServer } from '../plugins/ineedbetterui/skills/ineedbetterui/ineedbetterui.mjs';
import {
  buildCommand,
  createAgentRunner,
  extractProgressFromEvent,
  parseOutput
} from '../plugins/ineedbetterui/skills/ineedbetterui/lib/agent-runner.mjs';
import { createServerRuntime } from '../plugins/ineedbetterui/skills/ineedbetterui/lib/server-runtime.mjs';
import { runHookEvent } from '../plugins/ineedbetterui/skills/ineedbetterui/lib/hook-events.mjs';
import { installHooks } from '../plugins/ineedbetterui/skills/ineedbetterui/lib/hooks.mjs';
import { createApiClient } from './helpers/api-client.mjs';
import { createResults } from './helpers/results.mjs';
import { removeTemp } from './helpers/temp.mjs';

const { check, finish } = createResults({ jsonDetails: true });

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'inbu-chat-')));
const projectDir = path.join(tmp, 'project');
const remoteDir = path.join(tmp, 'remote-project');
const hookHomeDir = path.join(tmp, 'home');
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
  'buildCommand constructs Claude Code non-interactive stream-json resume command',
  JSON.stringify(claudeCmd) ===
    JSON.stringify([
      'claude',
      '-p',
      'Hello Claude',
      '--output-format',
      'stream-json',
      '--verbose',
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
  'buildCommand constructs Antigravity non-interactive stream-json command with conversation resume',
  JSON.stringify(agCmd) ===
    JSON.stringify([
      'agy',
      '-p',
      'Hello Antigravity',
      '--output-format',
      'stream-json',
      '--mode',
      'accept-edits',
      '--conversation',
      'ag-conv-7',
      '--model',
      'gemini-2.5-pro'
    ]),
  agCmd
);

const claudeEffortCmd = buildCommand({
  tool: 'claude',
  prompt: 'Think hard',
  model: 'opus',
  effort: 'high'
});
const codexEffortCmd = buildCommand({
  tool: 'codex',
  prompt: 'Think deep',
  model: 'gpt-6.2-sol',
  effort: 'xhigh'
});
const agEffortCmd = buildCommand({
  tool: 'antigravity',
  prompt: 'Think max',
  model: 'gemini-3.1-pro-high',
  effort: 'max'
});
check(
  'buildCommand appends effort flags for claude (--effort), codex (-c model_reasoning_effort=...), and antigravity (--effort)',
  claudeEffortCmd.slice(-2).join(' ') === '--effort high' &&
    codexEffortCmd.slice(-2).join(' ') === '-c model_reasoning_effort=xhigh' &&
    agEffortCmd.slice(-2).join(' ') === '--effort max',
  { claudeEffortCmd, codexEffortCmd, agEffortCmd }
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
const parsedAgStream = parseOutput(
  'antigravity',
  [
    JSON.stringify({ event: 'step_update', step_update: { conversation_id: 'ag-stream-1', step_type: 'agent_response', state: 'DONE' } }),
    JSON.stringify({ event: 'result', result: { conversation_id: 'ag-stream-1', status: 'SUCCESS', response: 'Antigravity stream reply' } })
  ].join('\n')
);

check(
  'parseOutput extracts text and sessionId across JSON, JSONL, stream-json, and plain text for all 3 tools',
  parsedClaude.text === 'Claude JSON reply' &&
    parsedClaude.sessionId === 'c-sess-1' &&
    parsedCodex.text === 'Codex JSONL reply' &&
    parsedCodex.sessionId === 'cx-thread-1' &&
    parsedAg.text === 'Antigravity JSON reply' &&
    parsedAg.sessionId === 'ag-conv-1' &&
    parsedAgStream.text === 'Antigravity stream reply' &&
    parsedAgStream.sessionId === 'ag-stream-1' &&
    parsedPlain.text === 'Plain text fallback output' &&
    parsedPlain.sessionId === null,
  { parsedClaude, parsedCodex, parsedAg, parsedAgStream, parsedPlain }
);

check(
  'extractProgressFromEvent maps stream-json events into concise progress strings for claude, codex, and antigravity',
  extractProgressFromEvent('claude', { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'npm test' } }] } }) === 'Running Bash: npm test…' &&
    extractProgressFromEvent('antigravity', { event: 'step_update', step_update: { step_type: 'view_file' } }) === 'Running view_file…' &&
    extractProgressFromEvent('antigravity', { event: 'step_update', step_update: { step_type: 'user_input' } }) === null &&
    extractProgressFromEvent('codex', { type: 'item.started', item: { type: 'command_execution', command: 'dir' } }) === 'Running command: dir…'
);

let lastSpawnEnv = null;
const mockSpawnRunner = createAgentRunner({
  projectPath: projectDir,
  whichImpl: bin => bin === 'claude' || bin === 'agy',
  spawnImpl: (_bin, _args, opts) => {
    lastSpawnEnv = opts?.env || null;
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
  'createAgentRunner detectTools and runTurn use injected whichImpl and spawnImpl with INEEDBETTERUI_MANAGED=1',
  detected.antigravity === true &&
    detected.claude === true &&
    detected.codex === false &&
    turnOut.ok === true &&
    turnOut.text === 'Spawned runner output' &&
    turnOut.sessionId === 'runner-sess-1' &&
    lastSpawnEnv?.INEEDBETTERUI_MANAGED === '1',
  { detected, turnOut, managed: lastSpawnEnv?.INEEDBETTERUI_MANAGED }
);

// Progress must reach the page while the child is still running, also when one
// JSON line arrives in two chunks.
const streamed = [];
let streamedBeforeClose = null;
await createAgentRunner({
  projectPath: projectDir,
  spawnImpl: () => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => {};
    setImmediate(() => {
      const line = JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'npm test' } }] } });
      child.stdout.emit('data', line.slice(0, 40));
      child.stdout.emit('data', `${line.slice(40)}\n${line}\n`);
      streamedBeforeClose = [...streamed];
      child.emit('close', 0);
    });
    return child;
  }
}).runTurn({ tool: 'claude', prompt: 'Ping', onProgress: text => streamed.push(text) });
check(
  'runTurn streams each new progress line through onProgress before the CLI exits',
  JSON.stringify(streamedBeforeClose) === JSON.stringify(['Running Bash: npm test…']),
  { streamed, streamedBeforeClose }
);

// Verify cancelActive kills an in-flight child process
let killedByCancel = false;
const cancelableRunner = createAgentRunner({
  projectPath: projectDir,
  spawnImpl: () => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => { killedByCancel = true; };
    return child;
  }
});
const pendingCancelTurn = cancelableRunner.runTurn({ tool: 'claude', prompt: 'Long task', agentKey: 'claude-otter' });
const cancelReplaced = cancelableRunner.cancelActive('claude-otter');
const cancelOutcome = await pendingCancelTurn;
check(
  'createAgentRunner.cancelActive kills active child process by agentKey and resolves turn with cancelled: true',
  cancelReplaced === true && killedByCancel === true && cancelOutcome.ok === false && cancelOutcome.cancelled === true,
  { cancelReplaced, killedByCancel, cancelOutcome }
);

// Verify async detectToolOptions returns available/loggedIn per tool and prefetchToolOptions warms cache
let probeSpawnCount = 0;
const optionProbeRunner = createAgentRunner({
  projectPath: projectDir,
  whichImpl: bin => bin === 'agy' || bin === 'claude',
  spawnImpl: (bin, args) => {
    probeSpawnCount += 1;
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => {};
    // agy asks its server for the models, which takes longer than three seconds.
    setTimeout(() => {
      if (String(bin).includes('agy') || (Array.isArray(args) && args.includes('models'))) {
        child.stdout.emit('data', 'gemini-3.1-pro-high\tGemini 3.1 Pro (High)\n');
        child.emit('close', 0);
      } else if (args.includes('--help')) {
        child.stdout.emit('data', "--effort <level>  Effort level for the current session\n  (low, medium, high)\n  --model <model>  Use an alias for the latest model (e.g.\n    'fable', 'opus', or 'sonnet') or a\n    model's full name.\n  -n, --name <name>  Set a 'display' name");
        child.emit('close', 0);
      } else if (String(bin).includes('claude') || (Array.isArray(args) && args.includes('status'))) {
        child.stdout.emit('data', JSON.stringify({ loggedIn: true }));
        child.emit('close', 0);
      } else {
        child.emit('close', 1);
      }
    }, String(bin).includes('agy') ? 3200 : 0);
    return child;
  }
});
await optionProbeRunner.prefetchToolOptions();
const spawnsAfterPrefetch = probeSpawnCount;
const probedOptions = await optionProbeRunner.detectToolOptions();
check(
  'detectToolOptions returns available and loggedIn booleans per tool and prefetchToolOptions warms the 60s cache',
  probedOptions.antigravity?.available === true &&
    probedOptions.antigravity?.loggedIn === true &&
    probedOptions.antigravity.models[0].efforts.join(',') === 'high' &&
    probedOptions.antigravity.models[0].defaultEffort === 'high' &&
    probedOptions.claude?.available === true &&
    probedOptions.claude?.loggedIn === true &&
    probedOptions.claude.models[0].efforts.join(',') === 'low,medium,high' &&
    probedOptions.codex?.available === false &&
    probedOptions.codex?.loggedIn === false &&
    spawnsAfterPrefetch > 0 &&
    probeSpawnCount === spawnsAfterPrefetch,
  { probedOptions, spawnsAfterPrefetch, probeSpawnCount }
);

check(
  'Claude models start with the aliases its help names, then the known ones',
  probedOptions.claude.models.slice(-5).map(model => model.id).join() === ',fable,opus,sonnet,haiku',
  probedOptions.claude.models.map(model => model.id)
);

// ---------- 2. Integration tests for /api/chat/* with mock agentRunner ----------
const turnCalls = [];
const cancelledAgents = [];
let nextTurnBehavior = ({ tool, prompt, nativeSessionId }) => ({
  ok: true,
  text: `[${tool}] answered: ${prompt}`,
  sessionId: nativeSessionId || `${tool}-session-${turnCalls.length}`,
  error: null
});
let mockAvailableTools = { antigravity: true, claude: true, codex: true };
let prefetchedCount = 0;

const mockRunner = {
  detectTools: () => ({ ...mockAvailableTools }),
  detectToolOptions: async () => ({
    antigravity: {
      available: true,
      loggedIn: true,
      models: [{ id: 'gemini-3.1-pro-high', label: 'Gemini 3.1 Pro (High)', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], defaultEffort: 'medium' }],
      defaultModel: 'gemini-3.1-pro-high',
      defaultEffort: 'medium'
    },
    claude: {
      available: true,
      loggedIn: true,
      models: [{ id: 'sonnet', label: 'sonnet', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], defaultEffort: 'medium' }],
      defaultModel: 'sonnet',
      defaultEffort: 'medium'
    },
    codex: {
      available: true,
      loggedIn: true,
      models: [{ id: 'gpt-6.2-sol', label: 'gpt-6.2-sol', efforts: ['low', 'medium', 'high', 'xhigh'], defaultEffort: 'medium' }],
      defaultModel: 'gpt-6.2-sol',
      defaultEffort: 'medium'
    }
  }),
  prefetchToolOptions: () => {
    prefetchedCount += 1;
    return Promise.resolve();
  },
  buildCommand,
  parseOutput,
  cancelActive: agentKey => {
    cancelledAgents.push(agentKey);
    return true;
  },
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
    agentRunner: mockRunner,
    hookHomeDir
  });
  const base = server.url;
  const apiClient = createApiClient();
  const call = (method, route, body, headers) => apiClient.request(base, method, route, body, headers);

  // Verify UI composer HTML elements
  const pageHtml = await (await fetch(`${base}/`)).text();
  check(
    'UI page includes local-only sticky bottom chat composer with registered agent selector, + New Agent (Beta) button, and logged-in tool spawn popup',
    prefetchedCount >= 1 &&
      pageHtml.includes('id="native-chat"') &&
      pageHtml.includes('id="chat-agent-select"') &&
      !pageHtml.includes('id="chat-agent-status"') &&
      pageHtml.includes('.filter(agent => agent.liveBridge || agent.canChat)') &&
      pageHtml.includes('id="chat-connection-note"') &&
      !pageHtml.includes('id="chat-resume-btn"') &&
      pageHtml.includes('id="chat-new-btn"') &&
      pageHtml.includes('class="chat-beta-tag"') &&
      pageHtml.includes('Beta') &&
      pageHtml.includes('id="chat-spawn-overlay"') &&
      pageHtml.includes('id="chat-spawn-panel"') &&
      pageHtml.includes('id="chat-tool-select"') &&
      pageHtml.includes('id="chat-model-select"') &&
      pageHtml.includes('id="chat-effort-select"') &&
      pageHtml.includes('id="chat-spawn-cancel"') &&
      pageHtml.includes('id="chat-spawn-confirm"') &&
      pageHtml.includes('id="chat-spawn-pill"') &&
      pageHtml.includes('id="chat-input"') &&
      pageHtml.includes('id="chat-send"') &&
      !pageHtml.includes('+ New Antigravity')
  );

  // Security: non-page requests to /api/chat/* must be rejected with 403
  const anonTools = await call('GET', '/api/chat/tools');
  const anonSpawn = await call('POST', '/api/chat/spawn', { tool: 'claude', text: 'hi' });
  const regAgent = (await call('POST', '/api/agents', { model: 'gpt-6.2-sol', tool: 'codex' })).data;
  check(
    'POST /api/agents next hint opens the inbox before the separate hook check',
    typeof regAgent.next === 'string' &&
      regAgent.next.includes(`ineedbetterui inbox --check --tool <your CLI> --token ${regAgent.token}`) &&
      regAgent.next.includes(`ineedbetterui inbox --wait --tool <your CLI> --token ${regAgent.token}`) &&
      regAgent.next.indexOf('inbox --wait') < regAgent.next.indexOf('inbox --check'),
    regAgent
  );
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
    'GET /api/chat/tools returns available tools, toolOptions, and registered agents without tokens or raw nativeSessionIds',
    initialTools.status === 200 &&
      initialTools.data.ok === true &&
      initialTools.data.tools.antigravity === true &&
      initialTools.data.tools.claude === true &&
      initialTools.data.tools.codex === true &&
      initialTools.data.toolOptions?.codex?.defaultModel === 'gpt-6.2-sol' &&
      initialTools.data.toolOptions?.antigravity?.defaultModel === 'gemini-3.1-pro-high' &&
      Array.isArray(initialTools.data.agents) &&
      initialTools.data.agents.some(a => a.name === regAgent.agent && a.status === 'online' && a.canChat === false) &&
      !JSON.stringify(initialTools.data).includes(regAgent.token),
    initialTools.data
  );

  // POST /api/chat/spawn for Claude and Codex (multi-agent spawning)
  const spawnClaude = await call(
    'POST',
    '/api/chat/spawn',
    { tool: 'claude', model: 'claude-sonnet-4-5', effort: 'high', text: 'First question to Claude' },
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
    { tool: 'codex', model: 'gpt-5-codex', effort: 'xhigh', text: 'First question to Codex' },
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

  // Verify both agents are online and have canResume: true, effort, and lastUsedAt after capturing sessionId
  const afterSpawnTools = await call('GET', '/api/chat/tools', undefined, asPage);
  const claudeInfo = afterSpawnTools.data.agents.find(a => a.name === claudeAgent);
  const codexInfo = afterSpawnTools.data.agents.find(a => a.name === codexAgent);
  check(
    'spawned agents transition to online with canResume: true, stored effort, and lastUsedAt timestamp without exposing raw nativeSessionId',
    claudeInfo?.status === 'online' &&
      claudeInfo?.canChat === true &&
      claudeInfo?.liveBridge === false &&
      claudeInfo?.canResume === true &&
      claudeInfo?.tool === 'claude' &&
      claudeInfo?.effort === 'high' &&
      typeof claudeInfo?.lastUsedAt === 'string' &&
      !('nativeSessionId' in claudeInfo) &&
      codexInfo?.status === 'online' &&
      codexInfo?.canChat === true &&
      codexInfo?.canResume === true &&
      codexInfo?.tool === 'codex' &&
      codexInfo?.effort === 'xhigh' &&
      typeof codexInfo?.lastUsedAt === 'string' &&
      !('nativeSessionId' in codexInfo),
    { claudeInfo, codexInfo }
  );

  // Multi-agent switching with POST /api/chat/send: injects unseen conversation batch from Codex turn
  const sendToClaude = await call(
    'POST',
    '/api/chat/send',
    { agent: claudeAgent, text: 'Follow up for Claude' },
    asPage
  );
  const lastClaudeCall = turnCalls.at(-1);
  check(
    'switching from Codex to Claude via POST /api/chat/send injects unseen conversation batch and passes nativeSessionId',
    sendToClaude.status === 202 &&
      lastClaudeCall?.tool === 'claude' &&
      lastClaudeCall?.nativeSessionId === 'claude-session-1' &&
      lastClaudeCall?.prompt.startsWith('[Unseen conversation batch]') &&
      lastClaudeCall?.prompt.includes('First question to Codex') &&
      lastClaudeCall?.prompt.endsWith('\n\nFollow up for Claude'),
    { sendToClaude: sendToClaude.data, lastClaudeCall }
  );

  // Consecutive turn with the same agent (Claude) sends raw text unchanged (preserving prompt cache!)
  const consecutiveClaude = await call(
    'POST',
    '/api/chat/send',
    { agent: claudeAgent, text: 'Consecutive turn for Claude' },
    asPage
  );
  const consecutiveClaudeCall = turnCalls.at(-1);
  check(
    'consecutive POST /api/chat/send to the same agent sends raw text unchanged without unseen batch header',
    consecutiveClaude.status === 202 &&
      consecutiveClaudeCall?.prompt === 'Consecutive turn for Claude',
    { consecutiveClaude: consecutiveClaude.data, consecutiveClaudeCall }
  );

  // Lower messageBatchSize to 2 so switching back to Codex has more than 2 unseen entries (4 unseen entries from Claude's 2 turns)
  await call('PATCH', '/api/settings', { messageBatchSize: 2 }, asPage);

  const sendToCodex = await call(
    'POST',
    '/api/chat/send',
    { agent: codexAgent, text: 'Switch back to Codex' },
    asPage
  );
  const lastCodexCall = turnCalls.at(-1);
  check(
    'switching to Codex respects messageBatchSize cap and includes ineedbetterui messages --beforeHead hint when hasMore',
    sendToCodex.status === 202 &&
      lastCodexCall?.tool === 'codex' &&
      lastCodexCall?.nativeSessionId === 'codex-session-2' &&
      lastCodexCall?.prompt.startsWith('[Unseen conversation batch]') &&
      lastCodexCall?.prompt.includes('Consecutive turn for Claude') &&
      !lastCodexCall?.prompt.includes('Follow up for Claude') &&
      lastCodexCall?.prompt.includes('ineedbetterui messages --beforeHead ') &&
      lastCodexCall?.prompt.endsWith('\n\nSwitch back to Codex'),
    { sendToCodex: sendToCodex.data, lastCodexCall }
  );

  await call('PATCH', '/api/settings', { messageBatchSize: 20 }, asPage);

  // Live Terminal Inbox Bridge: POST /api/inbox/wait receives POST /api/chat/send directly without spawning CLI
  const turnCountBeforeInbox = turnCalls.length;
  const terminalMessage = { kind: 'question', rawBody: 'Typed in the terminal', cleanedBody: 'Typed in the terminal' };
  const blockedTerminalBeforeWait = await call('POST', '/api/entries', terminalMessage, asToken);
  const blockedTerminalState = await call('GET', '/api/state', undefined, asPage);
  check('a blocked terminal message reports its reason to the page even before opening the inbox',
    blockedTerminalBeforeWait.status === 409 && blockedTerminalBeforeWait.data.code === 'hooks_not_installed' &&
      blockedTerminalBeforeWait.data.written === false &&
      blockedTerminalState.data.terminalSetup?.name === regAgent.agent &&
      blockedTerminalState.data.terminalSetup?.hookIssue?.code === blockedTerminalBeforeWait.data.code);
  const hookCheck = () => call('POST', '/api/inbox/wait', { check: true, tool: 'codex' }, asToken);
  const inboxWaitPromise = call('POST', '/api/inbox/wait', { wait: true, tool: 'codex' }, asToken);
  await new Promise(resolve => setTimeout(resolve, 40));
  const missingHooks = await hookCheck();
  const missingState = await call('GET', '/api/state', undefined, asPage);
  const missingAgent = missingState.data.agents.find(agent => agent.name === regAgent.agent);
  const blockedWithoutInstall = await call('POST', '/api/chat/send',
    { agent: regAgent.agent, text: 'Do not deliver until the hooks are installed' }, asPage);
  installHooks({ homeDir: hookHomeDir, all: true });
  const inactiveHooks = await hookCheck();
  const blockedTerminalAfterInstall = await call('POST', '/api/entries', terminalMessage, asToken);
  const connectionIssue = await call('GET', '/api/state', undefined, asPage);
  const inactiveAgent = connectionIssue.data.agents.find(agent => agent.name === regAgent.agent);
  const blockedSend = await call('POST', '/api/chat/send',
    { agent: regAgent.agent, text: 'Do not deliver without verified hooks' }, asPage);
  const proveHooks = (token, sessionId, tool) => runHookEvent({
    tool,
    event: 'PostToolUse',
    input: { session_id: sessionId, tool_input: { command: `ineedbetterui register --token ${token}` } },
    cwd: projectDir
  });
  await runHookEvent({
    tool: 'codex',
    event: 'PostToolUse',
    input: {
      session_id: 'verified-terminal-session',
      tool_input: { command: `ineedbetterui inbox --check --tool codex --token ${regAgent.token}` }
    },
    cwd: projectDir
  });
  const activeHooks = await hookCheck();
  const codexSettings = path.join(hookHomeDir, '.codex', 'hooks.json');
  const oldTimes = fs.statSync(codexSettings);
  const future = new Date(Date.now() + 30_000);
  fs.utimesSync(codexSettings, future, future);
  const outdatedProof = await hookCheck();
  fs.utimesSync(codexSettings, oldTimes.atime, oldTimes.mtime);
  check('terminal hook check distinguishes missing, inactive, verified, and outdated hooks before delivery',
    missingHooks.status === 200 && missingHooks.data.listening === true && missingHooks.data.code === 'hooks_not_installed' &&
      missingHooks.data.error.includes('ineedbetterui hooks install --all') &&
      missingAgent?.liveBridge === true && missingAgent.canChat === false &&
      missingAgent.hookIssue?.code === 'hooks_not_installed' && missingAgent.tool === 'codex' &&
      blockedWithoutInstall.status === 409 && blockedWithoutInstall.data.code === 'hooks_not_installed' &&
      inactiveHooks.status === 200 && inactiveHooks.data.ready === false && inactiveHooks.data.code === 'hooks_not_active' &&
      inactiveHooks.data.error.includes('Restart the agent') &&
      blockedTerminalAfterInstall.status === 409 && blockedTerminalAfterInstall.data.code === inactiveHooks.data.code &&
      blockedTerminalAfterInstall.data.next === blockedTerminalAfterInstall.data.error &&
      inactiveAgent?.liveBridge === true && inactiveAgent.canChat === false &&
      inactiveAgent.hookIssue?.code === 'hooks_not_active' &&
      blockedSend.status === 409 && blockedSend.data.code === 'hooks_not_active' &&
      activeHooks.status === 200 && activeHooks.data.ready === true && activeHooks.data.listening === true &&
      outdatedProof.status === 200 && outdatedProof.data.ready === false && outdatedProof.data.code === 'hooks_not_active' &&
      turnCalls.length === turnCountBeforeInbox);

  const toolsWhileWaiting = await call('GET', '/api/chat/tools', undefined, asPage);
  const bridgedAgentInfo = toolsWhileWaiting.data.agents.find(a => a.name === regAgent.agent);
  const waitingCheck = await hookCheck();
  const beforeFirstMessage = await call('GET', '/api/state', undefined, asPage);
  check(
    'the same terminal connection becomes ready before the first message without reopening the inbox',
    bridgedAgentInfo?.status === 'online' && bridgedAgentInfo?.liveBridge === true &&
      bridgedAgentInfo?.canChat === true && waitingCheck.data.listening === true &&
      bridgedAgentInfo.hookIssue === null &&
      beforeFirstMessage.data.terminalSetup === null &&
      beforeFirstMessage.data.entryCount === missingState.data.entryCount,
    bridgedAgentInfo
  );

  const sendToInbox = await call(
    'POST',
    '/api/chat/send',
    { agent: regAgent.agent, text: 'Hello live terminal session!' },
    asPage
  );
  const inboxWaitResult = await inboxWaitPromise;
  check(
    'POST /api/chat/send delivers message directly to waiting POST /api/inbox/wait without invoking agentRunner.runTurn',
    sendToInbox.status === 200 &&
      sendToInbox.data.delivered === 'inbox' &&
      turnCalls.length === turnCountBeforeInbox &&
      inboxWaitResult.status === 200 &&
      inboxWaitResult.data.ok === true &&
      inboxWaitResult.data.message?.text === 'Hello live terminal session!' &&
      inboxWaitResult.data.message?.id === sendToInbox.data.entry?.id,
    { sendToInbox: sendToInbox.data, inboxWaitResult: inboxWaitResult.data }
  );

  // Close the open answer from the live inbox delivery so subsequent tests can proceed
  await call(
    'POST',
    '/api/entries',
    { kind: 'report', body: 'Live terminal agent replied.' },
    asToken
  );
  const afterReplyTools = await call('GET', '/api/chat/tools', undefined, asPage);
  const repliedAgentInfo = afterReplyTools.data.agents.find(a => a.name === regAgent.agent);
  check(
    'POST /api/entries reply from terminal agent updates lastUsedAt timestamp',
    typeof repliedAgentInfo?.lastUsedAt === 'string' && repliedAgentInfo.lastUsedAt.length > 0 &&
      repliedAgentInfo.liveBridge === false,
    repliedAgentInfo
  );

  // Test POST /api/answer/cancel invokes agentRunner.cancelActive for an in-flight managed turn
  let resolveSlowTurn = null;
  nextTurnBehavior = () => new Promise(resolve => {
    resolveSlowTurn = resolve;
  });
  const slowSend = await call(
    'POST',
    '/api/chat/send',
    { agent: codexAgent, text: 'Start slow managed turn' },
    asPage
  );
  const cancelRes = await call(
    'POST',
    '/api/answer/cancel',
    { question: slowSend.data.entry.id },
    asPage
  );
  if (resolveSlowTurn) {
    resolveSlowTurn({ ok: false, cancelled: true, text: '', sessionId: 'codex-session-2', error: 'Cancelled' });
  }
  await new Promise(resolve => setTimeout(resolve, 30));
  check(
    'POST /api/answer/cancel invokes agentRunner.cancelActive for the answering agent',
    cancelRes.status === 200 && cancelledAgents.includes(codexAgent),
    { cancelRes: cancelRes.data, cancelledAgents }
  );

  nextTurnBehavior = ({ tool, prompt, nativeSessionId }) => ({
    ok: true,
    text: `[${tool}] answered: ${prompt}`,
    sessionId: nativeSessionId || `${tool}-session-${turnCalls.length}`,
    error: null
  });

  // A verified but disconnected terminal agent cannot fall back to a managed turn.
  const sendUnbound = await call(
    'POST',
    '/api/chat/send',
    { agent: regAgent.agent, text: 'Are you connected to a CLI runner?' },
    asPage
  );
  check(
    'POST /api/chat/send to a verified terminal agent without a waiter refuses delivery',
    sendUnbound.status === 409 &&
      sendUnbound.data.error.includes('Reopen the ineedbetterui inbox'),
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

  // ---------- 2b. Real-time register SSE bump & inbox TCP disconnect -> offline ----------
  const sseAbort = new AbortController();
  const sseChunks = [];
  const sseRes = await fetch(`${base}/api/events`, { signal: sseAbort.signal });
  const sseReader = sseRes.body.getReader();
  const sseDecoder = new TextDecoder();
  const firstEvent = await sseReader.read();
  sseChunks.push(sseDecoder.decode(firstEvent.value || new Uint8Array(), { stream: true }));

  const regLive = await call('POST', '/api/agents', { model: 'claude-haiku' });
  const liveAgentName = regLive.data.agent;
  const liveToken = regLive.data.token;
  const secondEvent = await Promise.race([
    sseReader.read(),
    new Promise(resolve => setTimeout(() => resolve({ value: null }), 500))
  ]);
  if (secondEvent.value) sseChunks.push(sseDecoder.decode(secondEvent.value, { stream: true }));
  sseAbort.abort();
  const sseText = sseChunks.join('');
  const stateMatches = [...sseText.matchAll(/"state":(\d+)/g)].map(m => Number(m[1]));
  check(
    'POST /api/agents pushes SSE stateVersion bump for real-time UI refresh',
    regLive.status === 201 && stateMatches.length >= 2 && stateMatches[1] > stateMatches[0],
    { stateMatches, sseText }
  );
  await proveHooks(liveToken, 'reconnecting-terminal-session', 'claude');

  const abortCtrl = new AbortController();
  const openInboxPromise = fetch(`${base}/api/inbox/wait`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Ineedbetterui-Agent': liveToken },
    body: '{}',
    signal: abortCtrl.signal
  }).catch(() => null);
  await new Promise(resolve => setTimeout(resolve, 40));
  const whileConnected = (await call('GET', '/api/chat/tools', undefined, asPage)).data.agents.find(a => a.name === liveAgentName);
  abortCtrl.abort();
  await openInboxPromise;
  await new Promise(resolve => setTimeout(resolve, 40));
  const afterDisconnect = (await call('GET', '/api/chat/tools', undefined, asPage)).data.agents.find(a => a.name === liveAgentName);
  check(
    'aborting open /api/inbox/wait TCP connection immediately marks agent offline',
    whileConnected?.liveBridge === true &&
      whileConnected?.canChat === true &&
      whileConnected?.status === 'online' &&
      afterDisconnect?.liveBridge === false &&
      afterDisconnect?.canChat === false &&
      afterDisconnect?.status === 'offline',
    { whileConnected, afterDisconnect }
  );

  const abortCtrl2 = new AbortController();
  const reopenPromise = fetch(`${base}/api/inbox/wait`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Ineedbetterui-Agent': liveToken },
    body: '{}',
    signal: abortCtrl2.signal
  }).catch(() => null);
  await new Promise(resolve => setTimeout(resolve, 40));
  const afterReconnect = (await call('GET', '/api/chat/tools', undefined, asPage)).data.agents.find(a => a.name === liveAgentName);
  abortCtrl2.abort();
  await reopenPromise;
  check(
    'reopening /api/inbox/wait restores agent to online with liveBridge true',
    afterReconnect?.liveBridge === true && afterReconnect?.status === 'online' && afterReconnect?.canChat === true,
    afterReconnect
  );

  const native = (await call('POST', '/api/agents', { model: 'gpt-6.2-sol', tool: 'codex' })).data;
  const nativeHeaders = { 'X-Ineedbetterui-Agent': native.token };
  const nativeSessionId = '11111111-2222-4333-8444-555555555555';
  await proveHooks(native.token, nativeSessionId, 'codex');
  const nativeAbort = new AbortController();
  const nativeWait = fetch(`${base}/api/inbox/wait`, {
    method: 'POST',
    headers: { ...nativeHeaders, 'Content-Type': 'application/json' },
    body: '{"wait":true,"tool":"codex"}',
    signal: nativeAbort.signal
  }).catch(() => null);
  await new Promise(resolve => setTimeout(resolve, 40));
  const queueCalls = [];
  mockRunner.queueCodex = async params => { queueCalls.push(params); return { ok: true }; };
  const nativeText = 'Use the existing Codex terminal.';
  const queued = await call('POST', '/api/chat/send', { agent: native.agent, text: nativeText }, asPage);
  const questionId = queued.data.entry?.id;
  const wrongReader = await call('POST', '/api/inbox/wait', { read: questionId }, asToken);
  const received = await call('POST', '/api/inbox/wait', { read: questionId }, nativeHeaders);
  const receiptState = await call('GET', '/api/state', undefined, asPage);
  const recorded = await call('POST', '/api/entries', { kind: 'done', body: 'Native terminal reply.' }, nativeHeaders);
  check('Codex native delivery wakes the same session, keeps its waiter, and only its agent can read the recorded message',
    queued.status === 202 && queued.data.delivered === 'queue' &&
      queued.data.state.answering?.progress.includes('Waiting for Codex') &&
      queueCalls.length === 1 && queueCalls[0].nativeSessionId === nativeSessionId &&
      queueCalls[0].text.includes(`ineedbetterui inbox --read ${questionId} --agent ${native.agent}`) &&
      !queueCalls[0].text.includes(nativeText) && wrongReader.status === 409 &&
      received.status === 200 && received.data.message?.text === nativeText &&
      received.data.listening === true && receiptState.data.answering?.progress === 'Codex received the browser message.' &&
      recorded.status === 201);
  mockRunner.queueCodex = async () => ({ ok: false, error: 'Synthetic queue rejection' });
  const rejected = await call('POST', '/api/chat/send', { agent: native.agent, text: 'Queue failure' }, asPage);
  const afterRejection = await call('GET', '/api/state', undefined, asPage);
  check('a rejected native dispatch closes the attempted turn and leaves the same terminal available',
    rejected.status === 502 && rejected.data.error === 'Synthetic queue rejection' &&
      !afterRejection.data.answering.open &&
      afterRejection.data.agents.some(agent => agent.name === native.agent && agent.canChat));
  nativeAbort.abort();
  await nativeWait;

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
