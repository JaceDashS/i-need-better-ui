import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { HOOK_REMINDER_MESSAGE, HOOK_STOP_REASON, runHookEvent } from '../plugins/ineedbetterui/skills/ineedbetterui/lib/hook-events.mjs';
import { detectHookStatus, installHooks, uninstallHooks } from '../plugins/ineedbetterui/skills/ineedbetterui/lib/hooks.mjs';
import { HOOK_SUBAGENT_DENIAL, isRecordingWrite, subagentOf } from '../plugins/ineedbetterui/skills/ineedbetterui/lib/hook-subagents.mjs';
import { createApiClient } from './helpers/api-client.mjs';
import { createResults } from './helpers/results.mjs';
import { startServer, stopServer } from './helpers/server.mjs';
import { removeTemp } from './helpers/temp.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cliPath = path.join(repo, 'bin', 'ineedbetterui.mjs');
const { check, finish } = createResults({ jsonDetails: true });

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'inbu-hooks-')));
const homeDir = path.join(tmp, 'home');
const projectDir = path.join(tmp, 'project');
fs.mkdirSync(homeDir, { recursive: true });
fs.mkdirSync(projectDir, { recursive: true });

let server = null;

try {
  const copiedSkill = path.join(tmp, 'copied-skill');
  const copiedHome = path.join(tmp, 'copied-home');
  fs.cpSync(path.join(repo, 'plugins/ineedbetterui/skills/ineedbetterui/lib'), path.join(copiedSkill, 'lib'), { recursive: true });
  fs.writeFileSync(path.join(copiedSkill, '.ineedbetterui-install.json'), JSON.stringify({ coreRoot: repo }));
  const copiedHooks = await import(pathToFileURL(path.join(copiedSkill, 'lib', 'hooks.mjs')).href);
  copiedHooks.installHooks({ homeDir: copiedHome, requiredTool: 'codex' });
  const copiedConfig = JSON.parse(fs.readFileSync(path.join(copiedHome, '.codex', 'hooks.json'), 'utf8'));
  check('a copied global skill installs the requested tool without a config directory and uses its owning package CLI',
    copiedConfig.hooks.Stop[0].hooks[0].command.includes(cliPath));

  // "npx skills add" copies the skill without a marker or a CLI.
  fs.rmSync(path.join(copiedSkill, '.ineedbetterui-install.json'));
  const realPath = process.env.PATH;
  const npmPrefix = path.join(tmp, 'npm-prefix');
  const npmCli = path.join(npmPrefix, 'node_modules', '@jace-s', 'ineedbetterui', 'bin', 'ineedbetterui.mjs');
  try {
    process.env.PATH = npmPrefix;
    let missing = '';
    try { copiedHooks.installHooks({ homeDir: copiedHome, requiredTool: 'codex' }); } catch (error) { missing = error.message; }
    check('a skill copied without the npm package names the command that installs it', missing.includes('npx @jace-s/ineedbetterui@latest setup'), missing);
    fs.mkdirSync(path.dirname(npmCli), { recursive: true });
    fs.writeFileSync(npmCli, '');
    copiedHooks.installHooks({ homeDir: copiedHome, requiredTool: 'codex' });
    const command = JSON.parse(fs.readFileSync(path.join(copiedHome, '.codex', 'hooks.json'), 'utf8')).hooks.Stop[0].hooks[0].command;
    check('a skill copied without a marker uses the npm package on PATH', command.includes(npmCli), command);
  } finally {
    process.env.PATH = realPath;
  }

  // Terminals that switch accounts name another settings folder.
  {
    const home = path.join(tmp, 'account-home');
    const account = path.join(tmp, 'account');
    const env = { CLAUDE_CONFIG_DIR: path.join(account, 'claude'), CODEX_HOME: path.join(account, 'codex') };
    const accountClaude = path.join(env.CLAUDE_CONFIG_DIR, 'settings.json');
    const usualClaude = path.join(home, '.claude', 'settings.json');
    for (const file of [accountClaude, usualClaude]) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo other-app' }] }] } }));
    }
    const ownedIn = file => fs.existsSync(file) && fs.readFileSync(file, 'utf8').includes('hook claude Stop');
    const keepsOther = file => fs.readFileSync(file, 'utf8').includes('echo other-app');

    installHooks({ homeDir: home, env: {}, cliPath });
    check('hooks in the usual folder do not count while CLAUDE_CONFIG_DIR names another',
      detectHookStatus({ homeDir: home, env: {} }).tools.claude && !detectHookStatus({ homeDir: home, env }).tools.claude);
    const report = installHooks({ homeDir: home, env, cliPath, requiredTool: 'codex' });
    const status = detectHookStatus({ homeDir: home, env });
    check('installing covers the folder the environment names and the usual one',
      status.tools.claude && status.tools.codex && ownedIn(accountClaude) && ownedIn(usualClaude), report);
    check('a missing usual folder is not created', !fs.existsSync(path.join(home, '.codex')));
    check('other apps\' hooks stay in both folders', keepsOther(accountClaude) && keepsOther(usualClaude));
    uninstallHooks({ homeDir: home, env });
    check('uninstalling cleans both folders and keeps other apps\' hooks',
      !ownedIn(accountClaude) && !ownedIn(usualClaude) && keepsOther(accountClaude) && keepsOther(usualClaude));
  }

  // ---------- 1. Hook detection, installation, idempotency, and uninstall ----------
  const initialStatus = detectHookStatus({ homeDir });
  check(
    'detectHookStatus reports uninstalled in an empty home folder',
    initialStatus.installed === false &&
      initialStatus.tools.antigravity === false &&
      initialStatus.tools.claude === false &&
      initialStatus.tools.codex === false,
    initialStatus
  );

  // Seed user hooks in all 3 tool configs to verify non-destructive merge and backup
  const antigravityPath = path.join(homeDir, '.gemini', 'config', 'hooks.json');
  const claudePath = path.join(homeDir, '.claude', 'settings.json');
  const codexPath = path.join(homeDir, '.codex', 'hooks.json');

  fs.mkdirSync(path.dirname(antigravityPath), { recursive: true });
  fs.writeFileSync(
    antigravityPath,
    JSON.stringify({
      customExtension: { Stop: [{ type: 'command', command: 'echo custom-ag', timeout: 3 }] },
      ineedbetterui: {
        PreInvocation: [{ command: 'node ineedbetterui.mjs hook antigravity PreInvocation' }],
        PreToolUse: [{ matcher: 'run_command', hooks: [{ command: 'node ineedbetterui.mjs hook antigravity PreToolUse' }] }],
        PostToolUse: [{ hooks: [{ command: 'node ineedbetterui.mjs hook antigravity PostToolUse' }] }],
        Stop: [{ command: 'node ineedbetterui.mjs hook antigravity Stop' }]
      }
    }, null, 2) + '\n',
    'utf8'
  );
  check('detectHookStatus still recognizes the legacy Antigravity group', detectHookStatus({ homeDir }).tools.antigravity);

  fs.mkdirSync(path.dirname(claudePath), { recursive: true });
  const initialClaudeContent = JSON.stringify({
    theme: 'dark',
    hooks: {
      UserPromptSubmit: [{ type: 'command', command: 'echo user-claude-prompt', timeout: 2 }],
      PostToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo user-claude-post', timeout: 2 }] }],
      Stop: [{ type: 'command', command: 'echo user-claude-stop', timeout: 2 }]
    }
  }, null, 2) + '\n';
  fs.writeFileSync(claudePath, initialClaudeContent, 'utf8');

  fs.mkdirSync(path.dirname(codexPath), { recursive: true });
  fs.writeFileSync(
    codexPath,
    JSON.stringify({
      UserPromptSubmit: [{ type: 'command', command: 'echo user-codex-prompt', timeout: 2 }],
      Stop: [{ type: 'command', command: 'echo user-codex-stop', timeout: 2 }]
    }, null, 2) + '\n',
    'utf8'
  );

  const installReport = installHooks({ homeDir, cliPath });
  const codexReport = installReport.find(item => item.tool === 'codex');
  check(
    'installHooks installs for all detected tools and marks needsTrustApproval for codex',
    installReport.length === 3 &&
      installReport.every(item => item.installed === true) &&
      codexReport?.needsTrustApproval === true,
    installReport
  );

  check(
    'Claude settings.json.bak is created on first edit with original content',
    fs.existsSync(`${claudePath}.bak`) && fs.readFileSync(`${claudePath}.bak`, 'utf8') === initialClaudeContent
  );

  // Modify settings.json and run installHooks again to verify idempotency and that .bak is not overwritten
  const afterFirstInstallStatus = detectHookStatus({ homeDir });
  check(
    'detectHookStatus reports all 3 tools installed',
    afterFirstInstallStatus.installed === true &&
      afterFirstInstallStatus.tools.antigravity === true &&
      afterFirstInstallStatus.tools.claude === true &&
      afterFirstInstallStatus.tools.codex === true,
    afterFirstInstallStatus
  );

  installHooks({ homeDir, cliPath, all: true });
  check(
    'Claude .bak file is preserved across subsequent installs',
    fs.readFileSync(`${claudePath}.bak`, 'utf8') === initialClaudeContent
  );

  const agJson = JSON.parse(fs.readFileSync(antigravityPath, 'utf8'));
  const claudeJson = JSON.parse(fs.readFileSync(claudePath, 'utf8'));
  const codexJson = JSON.parse(fs.readFileSync(codexPath, 'utf8'));

  check(
    'Antigravity migrates the legacy group to i-need-better-ui-sync and preserves custom keys',
    Boolean(agJson.customExtension) &&
      !('ineedbetterui' in agJson) &&
      agJson['i-need-better-ui-sync']?.PreInvocation?.length === 1 &&
      agJson['i-need-better-ui-sync']?.PostToolUse?.length === 1 &&
      agJson['i-need-better-ui-sync']?.Stop?.length === 1,
    agJson
  );
  check('Claude and Codex command hooks use event-specific status messages',
    [claudeJson, codexJson].every(config =>
      Object.entries({
        UserPromptSubmit: 'Check recording session',
        PreToolUse: 'Check who is recording',
        PostToolUse: 'Link recording session',
        SubagentStart: 'Count working subagents',
        SubagentStop: 'Count working subagents',
        Stop: 'Check reply recording'
      }).every(([event, message]) =>
        config.hooks[event].at(-1).hooks[0].statusMessage === `I Need Better UI · ${message}`
      )
    ));

  check('PreToolUse runs only for shell tools and appears once after a second install',
    agJson['i-need-better-ui-sync'].PreToolUse.length === 1 &&
      agJson['i-need-better-ui-sync'].PreToolUse[0].matcher === 'run_command' &&
      claudeJson.hooks.PreToolUse.length === 1 && claudeJson.hooks.PreToolUse[0].matcher === 'Bash|PowerShell' &&
      codexJson.hooks.PreToolUse.length === 1 && codexJson.hooks.PreToolUse[0].matcher === 'Bash',
    { ag: agJson['i-need-better-ui-sync'].PreToolUse, claude: claudeJson.hooks.PreToolUse, codex: codexJson.hooks.PreToolUse });

  const partialHome = path.join(tmp, 'partial-home');
  fs.mkdirSync(path.join(partialHome, '.claude'), { recursive: true });
  const { PreToolUse: _left, ...olderHooks } = claudeJson.hooks;
  fs.writeFileSync(path.join(partialHome, '.claude', 'settings.json'), JSON.stringify({ hooks: olderHooks }));
  const olderStatus = detectHookStatus({ homeDir: partialHome }).tools.claude;
  installHooks({ homeDir: partialHome, cliPath });
  check('an install made before the subagent guard counts as missing until it is installed again',
    olderStatus === false && detectHookStatus({ homeDir: partialHome }).tools.claude === true);

  check(
    'Claude settings.json is idempotent, uses grouped { hooks: [...] } entries, and preserves existing user hooks',
    claudeJson.theme === 'dark' &&
      claudeJson.hooks.UserPromptSubmit.length === 2 &&
      Array.isArray(claudeJson.hooks.UserPromptSubmit[1]?.hooks) &&
      claudeJson.hooks.PostToolUse.length === 2 &&
      Array.isArray(claudeJson.hooks.PostToolUse[1]?.hooks) &&
      claudeJson.hooks.Stop.length === 2 &&
      Array.isArray(claudeJson.hooks.Stop[1]?.hooks),
    claudeJson
  );

  check(
    'Codex hooks.json wraps under top-level hooks key, uses grouped { hooks: [...] } entries, and preserves user hooks',
    codexJson.hooks?.UserPromptSubmit?.length === 2 &&
      Array.isArray(codexJson.hooks.UserPromptSubmit[1]?.hooks) &&
      codexJson.hooks?.PostToolUse?.length === 1 &&
      Array.isArray(codexJson.hooks.PostToolUse[0]?.hooks) &&
      codexJson.hooks?.Stop?.length === 2 &&
      Array.isArray(codexJson.hooks.Stop[1]?.hooks),
    codexJson
  );

  const uninstallReport = uninstallHooks({ homeDir });
  const afterUninstallStatus = detectHookStatus({ homeDir });
  check(
    'uninstallHooks removes only ineedbetterui entries from all 3 tools',
    uninstallReport.every(item => item.removed === true) &&
      afterUninstallStatus.installed === false &&
      afterUninstallStatus.tools.antigravity === false &&
      afterUninstallStatus.tools.claude === false &&
      afterUninstallStatus.tools.codex === false,
    { uninstallReport, afterUninstallStatus }
  );

  const agAfter = JSON.parse(fs.readFileSync(antigravityPath, 'utf8'));
  const claudeAfter = JSON.parse(fs.readFileSync(claudePath, 'utf8'));
  const codexAfter = JSON.parse(fs.readFileSync(codexPath, 'utf8'));
  check(
    'user hooks and settings remain intact after uninstallHooks',
    Boolean(agAfter.customExtension) &&
      !('ineedbetterui' in agAfter) &&
      !('i-need-better-ui-sync' in agAfter) &&
      claudeAfter.theme === 'dark' &&
      claudeAfter.hooks.UserPromptSubmit.length === 1 &&
      claudeAfter.hooks.PostToolUse.length === 1 &&
      claudeAfter.hooks.Stop.length === 1 &&
      codexAfter.hooks?.UserPromptSubmit?.length === 1 &&
      !('PostToolUse' in (codexAfter.hooks || {})) &&
      codexAfter.hooks?.Stop?.length === 1,
    { agAfter, claudeAfter, codexAfter }
  );

  // ---------- 2. Event runner: zero interference when no server ----------
  const noServerResult = await runHookEvent({
    tool: 'claude',
    event: 'UserPromptSubmit',
    input: { session_id: 'sess-cold', prompt: '/ineedbetterui start' },
    cwd: projectDir
  });
  check('runHookEvent returns {} when no project server is running', Object.keys(noServerResult).length === 0, noServerResult);

  // ---------- 3. Start server & test hook event lifecycle and UI toast ----------
  server = startServer(projectDir, [], { env: { ...process.env, HOME: homeDir, USERPROFILE: homeDir } });
  await server.ready;
  const base = server.url();
  const apiClient = createApiClient();
  const call = (method, route, body, headers) => apiClient.request(base, method, route, body, headers);

  const pageHtml = await (await fetch(`${base}/`)).text();
  check(
    'UI page includes the required local hook installation dialog and terminal fallback',
    pageHtml.includes('id="hooks-setup"') &&
      pageHtml.includes('ineedbetterui hooks install') &&
      pageHtml.includes('hooksSetup.showModal()') &&
      pageHtml.includes('id="hooks-setup-install"') &&
      pageHtml.includes('Restart your agent') &&
      pageHtml.includes('review and approve the I Need Better UI hooks in Codex.') &&
      !pageHtml.includes('hooks-toast')
  );

  const stateRes = await call('GET', '/api/state');
  check('GET /api/state includes boolean hooksInstalled field', typeof stateRes.data.hooksInstalled === 'boolean', stateRes.data);

  const asPage = { 'X-Ineedbetterui-Agent': 'user' };
  const asLocalPage = { ...asPage, Origin: base };
  const beforeSetup = await call('GET', '/api/hooks', undefined, asPage);
  const noOriginSetup = await call('POST', '/api/hooks', {}, asPage);
  const installedFromPage = await call('POST', '/api/hooks', {}, asLocalPage);
  const afterSetup = await call('GET', '/api/state', undefined, asPage);
  check('local startup reports missing hooks, rejects a write without the page origin, and unlocks after install',
    beforeSetup.status === 200 && beforeSetup.data.installed === false &&
      stateRes.data.hooksSetupRequired === true && noOriginSetup.status === 403 &&
      installedFromPage.status === 200 && installedFromPage.data.installed === true &&
      Object.values(installedFromPage.data.tools).every(Boolean) &&
      installedFromPage.data.results.some(result => result.needsTrustApproval) &&
      afterSetup.data.hooksInstalled === true,
    { beforeSetup, noOriginSetup: noOriginSetup.status, installedFromPage: installedFromPage.status, afterSetup: afterSetup.data.hooksInstalled });

  // Inactive session with normal prompt does not interfere
  const inactivePrompt = await runHookEvent({
    tool: 'claude',
    event: 'UserPromptSubmit',
    input: { session_id: 'sess-inactive', prompt: 'Just a regular coding question' },
    cwd: projectDir
  });
  check('inactive session prompt without ineedbetterui returns {}', Object.keys(inactivePrompt).length === 0, inactivePrompt);

  const inactiveStop = await runHookEvent({
    tool: 'claude',
    event: 'Stop',
    input: { session_id: 'sess-inactive' },
    cwd: projectDir
  });
  check('inactive session Stop returns {}', Object.keys(inactiveStop).length === 0, inactiveStop);

  // Prompt mentioning /ineedbetterui activates session and injects reminder
  const agPrompt = await runHookEvent({
    tool: 'antigravity',
    event: 'PreInvocation',
    input: { conversationId: 'ag-sess-1', lastUserInput: 'Please run /ineedbetterui and check the build' },
    cwd: projectDir
  });
  check(
    'Antigravity PreInvocation with /ineedbetterui activates session and returns injectSteps',
    agPrompt?.injectSteps?.[0]?.systemMessage?.systemMessage === HOOK_REMINDER_MESSAGE,
    agPrompt
  );

  const claudePrompt = await runHookEvent({
    tool: 'claude',
    event: 'UserPromptSubmit',
    input: { session_id: 'claude-sess-1', prompt: 'Use /ineedbetterui for this conversation' },
    cwd: projectDir
  });
  check(
    'Claude UserPromptSubmit with /ineedbetterui activates session and returns additionalContext',
    claudePrompt?.hookSpecificOutput?.hookEventName === 'UserPromptSubmit' &&
      claudePrompt?.hookSpecificOutput?.additionalContext === HOOK_REMINDER_MESSAGE,
    claudePrompt
  );

  // Subsequent prompt in an already active session still injects reminder even without mentioning ineedbetterui
  const followUpPrompt = await runHookEvent({
    tool: 'claude',
    event: 'UserPromptSubmit',
    input: { session_id: 'claude-sess-1', prompt: 'What files are in this folder?' },
    cwd: projectDir
  });
  check(
    'subsequent prompt in active session injects reminder without repeating /ineedbetterui',
    followUpPrompt?.hookSpecificOutput?.additionalContext === HOOK_REMINDER_MESSAGE,
    followUpPrompt
  );

  // Register an agent and trigger PostToolUse to bind the session
  const registered = await call('POST', '/api/agents', { model: 'claude-opus-5' });
  const agentName = registered.data.agent;
  const agentToken = registered.data.token;

  const postTool = await runHookEvent({
    tool: 'claude',
    event: 'PostToolUse',
    input: {
      session_id: 'claude-sess-2',
      tool_input: { command: `ineedbetterui register --model claude-opus-5` }
    },
    cwd: projectDir
  });
  check('PostToolUse for ineedbetterui register returns {} and binds session', Object.keys(postTool).length === 0, postTool);

  const agentsList = (await call('GET', '/api/agents')).data.agents;
  const boundAgent = agentsList.find(a => a.name === agentName);
  check(
    'POST /api/agents/session updates agent metadata with tool and nativeSessionId',
    boundAgent?.tool === 'claude' && boundAgent?.canResume === true && !('nativeSessionId' in boundAgent),
    boundAgent
  );

  // Stop when no answer is open -> allows stopping ({})
  const stopWhenIdle = await runHookEvent({
    tool: 'claude',
    event: 'Stop',
    input: { session_id: 'claude-sess-2' },
    cwd: projectDir
  });
  check('Stop returns {} when no answer is open', Object.keys(stopWhenIdle).length === 0, stopWhenIdle);

  // Open an answer by recording a question
  const q1 = await call(
    'POST',
    '/api/entries',
    { kind: 'question', rawBody: 'Explain hooks', cleanedBody: 'Explain how hooks work.' },
    { 'X-Ineedbetterui-Agent': agentToken }
  );
  check('question opens answer for the registered agent', q1.status === 201 && q1.data.state.answering.open === true);

  const unboundStop = await runHookEvent({
    tool: 'antigravity',
    event: 'Stop',
    input: { conversationId: 'ag-sess-1' },
    cwd: projectDir
  });
  check('an activated session without an agent cannot block another session’s answer', Object.keys(unboundStop).length === 0, unboundStop);

  // Bind ag-sess-1 to the same agent via PostToolUse record
  await runHookEvent({
    tool: 'antigravity',
    event: 'PostToolUse',
    input: {
      conversationId: 'ag-sess-1',
      toolCall: { args: { CommandLine: `ineedbetterui record question --agent ${agentName}` } }
    },
    cwd: projectDir
  });

  // Stop while answer is open -> blocks stopping!
  const agStopOpen = await runHookEvent({
    tool: 'antigravity',
    event: 'Stop',
    input: { conversationId: 'ag-sess-1' },
    cwd: projectDir
  });
  check(
    'Antigravity Stop returns decision: "continue" when answer is open',
    agStopOpen.decision === 'continue' && agStopOpen.reason === HOOK_STOP_REASON,
    agStopOpen
  );

  const claudeStopOpen = await runHookEvent({
    tool: 'claude',
    event: 'Stop',
    input: { session_id: 'claude-sess-2' },
    cwd: projectDir
  });
  check(
    'Claude/Codex Stop returns decision: "block" when answer is open',
    claudeStopOpen.decision === 'block' && claudeStopOpen.reason === HOOK_STOP_REASON,
    claudeStopOpen
  );

  // ---------- Subagents share the parent's session but never record ----------
  const claudeSub = { session_id: 'claude-sess-2', agent_id: 'sub-1', agent_type: 'general-purpose' };
  const agSub = { conversationId: 'ag-sub-1', rootConversationId: 'ag-sess-1' };
  check('subagentOf tells a subagent from its parent, and from a main session started with --agent',
    subagentOf('claude', claudeSub)?.parentId === 'claude-sess-2' &&
      subagentOf('codex', claudeSub)?.id === 'sub-1' &&
      subagentOf('antigravity', agSub)?.parentId === 'ag-sess-1' &&
      subagentOf('claude', { session_id: 'claude-sess-2', agent_type: 'reviewer' }) === null &&
      subagentOf('antigravity', { conversationId: 'ag-sess-1', rootConversationId: 'ag-sess-1' }) === null &&
      subagentOf('antigravity', { conversationId: 'ag-sess-1' }) === null);

  const writes = [
    'ineedbetterui record report --file reply.md',
    'cd app && ineedbetterui progress "testing"',
    'INEEDBETTERUI_TOKEN=abc ineedbetterui register --model claude-haiku',
    '& "C:\\Program Files\\pkg\\bin\\ineedbetterui.mjs" inbox --wait',
    'node "/opt/pkg/bin/ineedbetterui.mjs" attach out.pdf',
    'npx -y ineedbetterui record done --text ok',
    `bash -lc "ineedbetterui record done --text ok"`,
    'printf hi | ineedbetterui record report --file -',
    'ineedbetterui outline link --port 41234',
    `curl -X PATCH http://127.0.0.1:41234/api/outline/status -H 'X-Ineedbetterui-Agent: abc'`
  ];
  const reads = [
    'ineedbetterui status',
    'ineedbetterui messages --beforeHead abc',
    'ineedbetterui outline status',
    'grep -rn "ineedbetterui record" docs',
    `rg 'X-Ineedbetterui-Agent' lib`,
    'npm test'
  ];
  check('isRecordingWrite matches commands that write, not reads or searches',
    writes.every(isRecordingWrite) && !reads.some(isRecordingWrite),
    { missed: writes.filter(text => !isRecordingWrite(text)), extra: reads.filter(isRecordingWrite) });

  const sub = (tool, event, extra) => runHookEvent({ tool, event, input: { ...(tool === 'antigravity' ? agSub : claudeSub), ...extra }, cwd: projectDir });
  const claudeDenied = await sub('claude', 'PreToolUse', { tool_name: 'Bash', tool_input: { command: `ineedbetterui record report --token ${agentToken} --text partial` } });
  const codexDenied = await sub('codex', 'PreToolUse', { tool_name: 'Bash', tool_input: { command: 'ineedbetterui register --model gpt-6' } });
  const agDenied = await sub('antigravity', 'PreToolUse', { toolCall: { name: 'run_command', args: { CommandLine: 'ineedbetterui progress "sub"' } } });
  check('a subagent write is denied in the shape each tool reads',
    [claudeDenied, codexDenied].every(result => result.hookSpecificOutput?.hookEventName === 'PreToolUse' &&
      result.hookSpecificOutput.permissionDecision === 'deny' &&
      result.hookSpecificOutput.permissionDecisionReason === HOOK_SUBAGENT_DENIAL) &&
      agDenied.decision === 'deny' && agDenied.reason === HOOK_SUBAGENT_DENIAL,
    { claudeDenied, codexDenied, agDenied });

  const allowed = [
    await sub('claude', 'PreToolUse', { tool_input: { command: 'ineedbetterui status' } }),
    await sub('claude', 'PreToolUse', { tool_input: { command: 'npm test' } }),
    await runHookEvent({ tool: 'claude', event: 'PreToolUse', input: { session_id: 'claude-sess-2', tool_input: { command: 'ineedbetterui record report --text mine' } }, cwd: projectDir }),
    await runHookEvent({ tool: 'claude', event: 'PreToolUse', input: { session_id: 'never-recorded', agent_id: 'x', tool_input: { command: 'ineedbetterui register --model m' } }, cwd: projectDir })
  ];
  check('reads, the main agent and subagents of a session that does not record are left alone',
    allowed.every(result => Object.keys(result).length === 0), allowed);

  const sessionsFile = path.join(projectDir, 'node_modules', '.ineedbetterui', 'hook-sessions.json');
  const sessionsBefore = fs.readFileSync(sessionsFile, 'utf8');
  const second = await call('POST', '/api/agents', { model: 'claude-haiku-5' });
  const quietEvents = [
    await sub('claude', 'PostToolUse', { tool_input: { command: `ineedbetterui record report --token ${second.data.token} --text x` } }),
    await sub('claude', 'Stop'),
    await sub('antigravity', 'PreInvocation', { lastUserInput: 'read how ineedbetterui works', invocationNum: 0 }),
    await sub('antigravity', 'Stop')
  ];
  const parentStop = await runHookEvent({ tool: 'claude', event: 'Stop', input: { session_id: 'claude-sess-2' }, cwd: projectDir });
  check('subagent events never rebind the session, so the parent is still held to its open answer',
    quietEvents.every(result => Object.keys(result).length === 0) &&
      fs.readFileSync(sessionsFile, 'utf8') === sessionsBefore && parentStop.decision === 'block',
    { quietEvents, parentStop });

  // INEEDBETTERUI_MANAGED=1 guard must bypass all hooks immediately even while an answer is open
  process.env.INEEDBETTERUI_MANAGED = '1';
  try {
    const managedStop = await runHookEvent({
      tool: 'claude',
      event: 'Stop',
      input: { session_id: 'claude-sess-2' },
      cwd: projectDir
    });
    const managedPrompt = await runHookEvent({
      tool: 'claude',
      event: 'UserPromptSubmit',
      input: { session_id: 'claude-sess-1', prompt: 'Follow up' },
      cwd: projectDir
    });
    check(
      'INEEDBETTERUI_MANAGED=1 causes runHookEvent to return {} immediately even with an open answer',
      Object.keys(managedStop).length === 0 && Object.keys(managedPrompt).length === 0,
      { managedStop, managedPrompt }
    );
  } finally {
    delete process.env.INEEDBETTERUI_MANAGED;
  }

  // Anti-loop guards: continuationActive / stop_hook_active must return {}
  const agStopLoop = await runHookEvent({
    tool: 'antigravity',
    event: 'Stop',
    input: { conversationId: 'ag-sess-1', continuationActive: true },
    cwd: projectDir
  });
  check('Antigravity Stop returns {} when continuationActive is true', Object.keys(agStopLoop).length === 0, agStopLoop);

  const claudeStopLoop = await runHookEvent({
    tool: 'claude',
    event: 'Stop',
    input: { session_id: 'claude-sess-2', stop_hook_active: true },
    cwd: projectDir
  });
  check('Claude/Codex Stop returns {} when stop_hook_active is true', Object.keys(claudeStopLoop).length === 0, claudeStopLoop);

  // Record reply to close answer -> Stop now allows stopping
  await call(
    'POST',
    '/api/entries',
    { kind: 'report', body: 'Hooks work across 3 tools.' },
    { 'X-Ineedbetterui-Agent': agentToken }
  );

  const stopAfterReply = await runHookEvent({
    tool: 'claude',
    event: 'Stop',
    input: { session_id: 'claude-sess-2' },
    cwd: projectDir
  });
  check('Stop returns {} after reply closes the answer', Object.keys(stopAfterReply).length === 0, stopAfterReply);

  // Cancelled answer -> Stop allows stopping
  const q2 = await call(
    'POST',
    '/api/entries',
    { kind: 'question', rawBody: 'Cancel me', cleanedBody: 'Cancel this question.' },
    { 'X-Ineedbetterui-Agent': agentToken }
  );
  await call(
    'POST',
    '/api/answer/cancel',
    { question: q2.data.entry.id },
    { 'X-Ineedbetterui-Agent': 'user' }
  );
  const stopAfterCancel = await runHookEvent({
    tool: 'claude',
    event: 'Stop',
    input: { session_id: 'claude-sess-2' },
    cwd: projectDir
  });
  check('Stop returns {} when answer was cancelled', Object.keys(stopAfterCancel).length === 0, stopAfterCancel);

  // ---------- 4. CLI subcommands: hooks and hook ----------
  const cliEnv = { ...process.env, HOME: homeDir, USERPROFILE: homeDir };
  const hooksInstallCli = spawnSync(process.execPath, [cliPath, 'hooks', 'install', '--all'], {
    cwd: projectDir,
    env: cliEnv,
    encoding: 'utf8'
  });
  const hooksInstallData = JSON.parse(hooksInstallCli.stdout);
  check(
    'CLI "ineedbetterui hooks install --all" installs for all 3 tools',
    hooksInstallCli.status === 0 && hooksInstallData.ok === true && hooksInstallData.installed === true,
    hooksInstallData
  );

  const hooksStatusCli = spawnSync(process.execPath, [cliPath, 'hooks', 'status'], {
    cwd: projectDir,
    env: cliEnv,
    encoding: 'utf8'
  });
  const hooksStatusData = JSON.parse(hooksStatusCli.stdout);
  check(
    'CLI "ineedbetterui hooks status" reports installed tools',
    hooksStatusCli.status === 0 &&
      hooksStatusData.installed === true &&
      hooksStatusData.tools.antigravity === true &&
      hooksStatusData.tools.claude === true &&
      hooksStatusData.tools.codex === true,
    hooksStatusData
  );

  const hookRunnerCli = spawnSync(process.execPath, [cliPath, 'hook', 'codex', 'UserPromptSubmit'], {
    cwd: path.dirname(projectDir),
    env: cliEnv,
    input: JSON.stringify({ session_id: 'codex-cli-1', prompt: 'Run $ineedbetterui', cwd: projectDir }),
    encoding: 'utf8'
  });
  const hookRunnerData = JSON.parse(hookRunnerCli.stdout);
  check(
    'CLI hook uses the agent working directory from the hook payload',
    hookRunnerCli.status === 0 && hookRunnerData?.hookSpecificOutput?.additionalContext === HOOK_REMINDER_MESSAGE,
    hookRunnerData
  );

  const hooksUninstallCli = spawnSync(process.execPath, [cliPath, 'hooks', 'uninstall'], {
    cwd: projectDir,
    env: cliEnv,
    encoding: 'utf8'
  });
  const hooksUninstallData = JSON.parse(hooksUninstallCli.stdout);
  check(
    'CLI "ineedbetterui hooks uninstall" removes all installed hooks',
    hooksUninstallCli.status === 0 && hooksUninstallData.installed === false,
    hooksUninstallData
  );
} finally {
  if (server) await stopServer(server, 400);
}
await removeTemp(tmp);

finish();
