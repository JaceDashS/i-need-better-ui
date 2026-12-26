import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readTranscriptCacheTtl } from './cache-ttl.mjs';
import { denyToolUse, HOOK_SUBAGENT_DENIAL, hookCommandText, isRecordingWrite, subagentOf } from './hook-subagents.mjs';
import { APP_NAME, recordsDirFor } from './paths.mjs';

const SKILL_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function resolveHookCliPath() {
  // A user-level skill is a copy. Its marker points back to the package
  // that owns the CLI, while a checkout can resolve the CLI directly.
  try {
    const { coreRoot } = JSON.parse(fs.readFileSync(path.join(SKILL_ROOT, '.ineedbetterui-install.json'), 'utf8'));
    if (typeof coreRoot === 'string' && path.isAbsolute(coreRoot)) {
      const installed = path.join(coreRoot, 'bin', 'ineedbetterui.mjs');
      if (fs.existsSync(installed)) return installed;
    }
  } catch {}
  const bundled = path.resolve(SKILL_ROOT, '..', '..', '..', '..', 'bin', 'ineedbetterui.mjs');
  if (fs.existsSync(bundled)) return bundled;
  throw new Error('The ineedbetterui CLI was not found. Run "ineedbetterui hooks install" from a terminal.');
}

const HOOK_TIMEOUT_SECONDS = 5;
const HOOK_SESSIONS_FILE = 'hook-sessions.json';
const ANTIGRAVITY_HOOK_GROUP = 'i-need-better-ui-sync';
// The events each tool runs, with the tool-name matcher where one is needed.
// PreToolUse blocks the command until the hook ends, so it matches only the
// tools that run shell commands.
const HOOK_EVENTS = {
  antigravity: { PreInvocation: null, PreToolUse: 'run_command', PostToolUse: '*', Stop: null },
  claude: { UserPromptSubmit: null, PreToolUse: 'Bash|PowerShell', PostToolUse: null, SubagentStart: null, SubagentStop: null, Stop: null },
  codex: { UserPromptSubmit: null, PreToolUse: 'Bash', PostToolUse: null, SubagentStart: null, SubagentStop: null, Stop: null }
};
const COMMAND_HOOK_EVENTS = Object.keys(HOOK_EVENTS.claude);
const HOOK_STATUS_MESSAGES = {
  UserPromptSubmit: 'I Need Better UI · Check recording session',
  PreToolUse: 'I Need Better UI · Check who is recording',
  PostToolUse: 'I Need Better UI · Link recording session',
  SubagentStart: 'I Need Better UI · Count working subagents',
  SubagentStop: 'I Need Better UI · Count working subagents',
  Stop: 'I Need Better UI · Check reply recording'
};

export const HOOK_REMINDER_MESSAGE =
  'ineedbetterui is active: record the user message as a question first (`ineedbetterui record question ...`) unless the inbox already recorded it. Record your reply before finishing. A background or subagent result is not a user message: record what you tell the user about it with `--followUp <question id>` when that question already has its reply.';
export const HOOK_BACKGROUND_MESSAGE =
  'ineedbetterui is active: this is a background result, not a user message, so do not record it as a question. If your answer is still open, it belongs in that reply. If the question already has its reply, record what you now tell the user with `ineedbetterui record <kind> --followUp <question id>`.';
// Claude Code hands a finished background task to the session as a prompt.
const BACKGROUND_PROMPT = /^\s*<task-notification>/;
export const HOOK_STOP_REASON =
  'You have an open ineedbetterui answer. Record your reply with `ineedbetterui record ...` before stopping.';

function hookCommand(cliPath, tool, event) {
  return `node "${cliPath}" hook ${tool} ${event}`;
}

function isOwnedCommand(command) {
  return typeof command === 'string' && command.includes(APP_NAME);
}

function stripOwnedEntries(entries) {
  if (!Array.isArray(entries)) return [];
  const kept = [];
  for (const item of entries) {
    if (!item || typeof item !== 'object') {
      kept.push(item);
      continue;
    }
    if (isOwnedCommand(item.command)) continue;
    if (Array.isArray(item.hooks)) {
      const remainingHooks = item.hooks.filter(hook => !isOwnedCommand(hook?.command));
      if (remainingHooks.length > 0) {
        kept.push({ ...item, hooks: remainingHooks });
      } else if (item.hooks.length === 0) {
        kept.push(item);
      }
      continue;
    }
    kept.push(item);
  }
  return kept;
}

function hasOwnedEntry(entries) {
  if (!Array.isArray(entries)) return false;
  return entries.some(item => {
    if (!item || typeof item !== 'object') return false;
    if (isOwnedCommand(item.command)) return true;
    if (Array.isArray(item.hooks)) return item.hooks.some(hook => isOwnedCommand(hook?.command));
    return false;
  });
}

function readJsonFile(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const raw = fs.readFileSync(filePath, 'utf8').trim();
  if (!raw) return {};
  const parsed = JSON.parse(raw);
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
}

function writeJsonFile(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
}

function toolPaths(homeDir) {
  return {
    antigravity: path.join(homeDir, '.gemini', 'config', 'hooks.json'),
    claude: path.join(homeDir, '.claude', 'settings.json'),
    codex: path.join(homeDir, '.codex', 'hooks.json')
  };
}

function isToolDetected(tool, homeDir) {
  if (tool === 'antigravity') {
    return fs.existsSync(path.join(homeDir, '.gemini', 'config')) || fs.existsSync(path.join(homeDir, '.gemini'));
  }
  if (tool === 'claude') {
    return fs.existsSync(path.join(homeDir, '.claude'));
  }
  if (tool === 'codex') {
    return fs.existsSync(path.join(homeDir, '.codex'));
  }
  return false;
}

function buildAntigravityGroup(cliPath) {
  return Object.fromEntries(Object.entries(HOOK_EVENTS.antigravity).map(([event, matcher]) => {
    const hook = { type: 'command', command: hookCommand(cliPath, 'antigravity', event), timeout: HOOK_TIMEOUT_SECONDS };
    return [event, [matcher ? { matcher, hooks: [hook] } : hook]];
  }));
}

function mergeEventHooks(container, tool, cliPath) {
  const next = { ...container };
  for (const [event, matcher] of Object.entries(HOOK_EVENTS[tool])) {
    next[event] = [
      ...stripOwnedEntries(next[event]),
      {
        ...(matcher ? { matcher } : {}),
        hooks: [
          {
            type: 'command',
            command: hookCommand(cliPath, tool, event),
            statusMessage: HOOK_STATUS_MESSAGES[event],
            timeout: HOOK_TIMEOUT_SECONDS
          }
        ]
      }
    ];
  }
  return next;
}

function hasAnyEventHook(container) {
  return Boolean(container) && COMMAND_HOOK_EVENTS.some(event => hasOwnedEntry(container[event]));
}

function hasEveryEventHook(container, tool) {
  return Boolean(container) && Object.keys(HOOK_EVENTS[tool]).every(event => hasOwnedEntry(container[event]));
}

function removeEventHooks(container) {
  if (!container || typeof container !== 'object') return container;
  const next = { ...container };
  for (const eventName of COMMAND_HOOK_EVENTS) {
    if (!Array.isArray(next[eventName])) continue;
    const cleaned = stripOwnedEntries(next[eventName]);
    if (cleaned.length > 0) next[eventName] = cleaned;
    else delete next[eventName];
  }
  return next;
}

function ensureClaudeBackup(settingsPath) {
  const bakPath = `${settingsPath}.bak`;
  if (fs.existsSync(settingsPath) && !fs.existsSync(bakPath)) {
    fs.copyFileSync(settingsPath, bakPath);
  }
}

export function installHooks({ homeDir = os.homedir(), cliPath = resolveHookCliPath(), all = false, requiredTool } = {}) {
  const paths = toolPaths(homeDir);
  if (requiredTool !== undefined && (typeof requiredTool !== 'string' || !Object.hasOwn(paths, requiredTool))) {
    throw new Error('tool must be antigravity, claude, or codex.');
  }
  const results = [];

  for (const tool of ['antigravity', 'claude', 'codex']) {
    const filePath = paths[tool];
    const shouldInstall = all || tool === requiredTool || isToolDetected(tool, homeDir) || fs.existsSync(filePath);
    if (!shouldInstall) {
      results.push({ tool, installed: false, path: filePath });
      continue;
    }

    const config = readJsonFile(filePath);
    if (tool === 'antigravity') {
      delete config[APP_NAME];
      config[ANTIGRAVITY_HOOK_GROUP] = buildAntigravityGroup(cliPath);
      writeJsonFile(filePath, config);
      results.push({ tool, installed: true, path: filePath });
    } else if (tool === 'claude') {
      ensureClaudeBackup(filePath);
      const existingHooks = config.hooks && typeof config.hooks === 'object' && !Array.isArray(config.hooks) ? config.hooks : {};
      config.hooks = mergeEventHooks(existingHooks, 'claude', cliPath);
      writeJsonFile(filePath, config);
      results.push({ tool, installed: true, path: filePath });
    } else if (tool === 'codex') {
      const baseHooks = config.hooks && typeof config.hooks === 'object' && !Array.isArray(config.hooks)
        ? { ...config.hooks }
        : {};
      for (const eventName of COMMAND_HOOK_EVENTS) {
        if (Array.isArray(config[eventName])) {
          const legacyRemaining = stripOwnedEntries(config[eventName]);
          if (legacyRemaining.length > 0) {
            baseHooks[eventName] = [
              ...(Array.isArray(baseHooks[eventName]) ? baseHooks[eventName] : []),
              ...legacyRemaining
            ];
          }
          delete config[eventName];
        }
      }
      config.hooks = mergeEventHooks(baseHooks, 'codex', cliPath);
      writeJsonFile(filePath, config);
      results.push({ tool, installed: true, path: filePath, needsTrustApproval: true });
    }
  }

  return results;
}

export function uninstallHooks({ homeDir = os.homedir() } = {}) {
  const paths = toolPaths(homeDir);
  const results = [];

  if (fs.existsSync(paths.antigravity)) {
    const config = readJsonFile(paths.antigravity);
    const hadOwned = APP_NAME in config || ANTIGRAVITY_HOOK_GROUP in config;
    if (hadOwned) {
      delete config[APP_NAME];
      delete config[ANTIGRAVITY_HOOK_GROUP];
      writeJsonFile(paths.antigravity, config);
    }
    results.push({ tool: 'antigravity', removed: hadOwned, path: paths.antigravity });
  } else {
    results.push({ tool: 'antigravity', removed: false, path: paths.antigravity });
  }

  if (fs.existsSync(paths.claude)) {
    const config = readJsonFile(paths.claude);
    const hooksObj = config.hooks && typeof config.hooks === 'object' ? config.hooks : null;
    const hadOwned = hasAnyEventHook(hooksObj);
    if (hadOwned) {
      ensureClaudeBackup(paths.claude);
      const cleanedHooks = removeEventHooks(hooksObj);
      if (Object.keys(cleanedHooks).length > 0) config.hooks = cleanedHooks;
      else delete config.hooks;
      writeJsonFile(paths.claude, config);
    }
    results.push({ tool: 'claude', removed: hadOwned, path: paths.claude });
  } else {
    results.push({ tool: 'claude', removed: false, path: paths.claude });
  }

  if (fs.existsSync(paths.codex)) {
    const config = readJsonFile(paths.codex);
    const hooksObj = config.hooks && typeof config.hooks === 'object' && !Array.isArray(config.hooks) ? config.hooks : null;
    const hadOwnedInHooks = hasAnyEventHook(hooksObj);
    const hadOwnedAtRoot = hasAnyEventHook(config);
    const hadOwned = hadOwnedInHooks || hadOwnedAtRoot;
    if (hadOwned) {
      let nextConfig = { ...config };
      if (hadOwnedInHooks && hooksObj) {
        const cleanedHooks = removeEventHooks(hooksObj);
        if (Object.keys(cleanedHooks).length > 0) nextConfig.hooks = cleanedHooks;
        else delete nextConfig.hooks;
      }
      if (hadOwnedAtRoot) {
        nextConfig = removeEventHooks(nextConfig);
      }
      writeJsonFile(paths.codex, nextConfig);
    }
    results.push({ tool: 'codex', removed: hadOwned, path: paths.codex });
  } else {
    results.push({ tool: 'codex', removed: false, path: paths.codex });
  }

  return results;
}

export function detectHookStatus({ homeDir = os.homedir() } = {}) {
  const paths = toolPaths(homeDir);
  let antigravity = false;
  let claude = false;
  let codex = false;

  try {
    if (fs.existsSync(paths.antigravity)) {
      const config = readJsonFile(paths.antigravity);
      antigravity = [config[ANTIGRAVITY_HOOK_GROUP], config[APP_NAME]].some(group => hasEveryEventHook(group, 'antigravity'));
    }
  } catch {}

  try {
    if (fs.existsSync(paths.claude)) {
      const config = readJsonFile(paths.claude);
      claude = hasEveryEventHook(config?.hooks, 'claude');
    }
  } catch {}

  try {
    if (fs.existsSync(paths.codex)) {
      const config = readJsonFile(paths.codex);
      const group = config?.hooks && typeof config.hooks === 'object' && !Array.isArray(config.hooks)
        ? config.hooks
        : config;
      codex = hasEveryEventHook(group, 'codex');
    }
  } catch {}

  return {
    installed: Boolean(antigravity || claude || codex),
    tools: { antigravity, claude, codex }
  };
}

function readHookSessions(recordsDir) {
  try {
    const file = path.join(recordsDir, HOOK_SESSIONS_FILE);
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function checkAgentRecordingHooks({ recordsDir, agent, tool = agent?.tool, homeDir = os.homedir() }) {
  const status = detectHookStatus({ homeDir });
  const paths = toolPaths(homeDir);
  const config = Object.hasOwn(paths, tool) ? paths[tool] : null;
  if (!(config ? status.tools[tool] : status.installed)) {
    return {
      code: 'hooks_not_installed',
      message: 'Recording hooks are missing. Run "ineedbetterui hooks install --all" in a terminal, or choose Install hooks if the local page shows the setup dialog. Then restart the agent. For Codex, review and approve the hooks when prompted.'
    };
  }
  const proof = readHookSessions(recordsDir)[agent?.nativeSessionId];
  try {
    if (config && agent?.tool === tool && proof?.tool === tool && proof.agentName === agent.name &&
        Date.parse(proof.postToolUseAt) >= Math.floor(fs.statSync(config).mtimeMs)) return null;
  } catch {}
  return {
    code: 'hooks_not_active',
    message: 'Recording hooks are installed but have not run for this agent session. Restart the agent and invoke ineedbetterui again. For Codex, review and approve the hooks when prompted.'
  };
}

function writeHookSessions(recordsDir, sessions) {
  try {
    fs.mkdirSync(recordsDir, { recursive: true });
    const file = path.join(recordsDir, HOOK_SESSIONS_FILE);
    fs.writeFileSync(file, `${JSON.stringify(sessions, null, 2)}\n`, 'utf8');
  } catch {}
}

function resolveCommandAgent(commandText, projectInfo, sessions, nativeSessionId, currentAgentName) {
  const agentsMap = projectInfo?.agents && typeof projectInfo.agents === 'object' ? projectInfo.agents : {};
  const entries = Object.entries(agentsMap)
    .filter(([, agent]) => agent && typeof agent.name === 'string' && agent.name);

  if (!entries.length) return { agentName: currentAgentName || null, token: null };

  const tokenMatch = /--token(?:=|\s+)["']?([A-Za-z0-9_-]+)["']?/.exec(commandText);
  if (tokenMatch && agentsMap[tokenMatch[1]]?.name) {
    return { agentName: agentsMap[tokenMatch[1]].name, token: tokenMatch[1] };
  }

  const agentMatch = /--agent(?:=|\s+)["']?([A-Za-z0-9_-]+)["']?/.exec(commandText);
  if (agentMatch) {
    const found = entries.find(([, agent]) => agent.name === agentMatch[1]);
    if (found) return { agentName: found[1].name, token: found[0] };
  }

  const isRegister = /\bineedbetterui(?:\.mjs)?["']?\s+register\b/i.test(commandText);
  if (!isRegister && currentAgentName) {
    const existing = entries.find(([, agent]) => agent.name === currentAgentName);
    if (existing) return { agentName: existing[1].name, token: existing[0] };
  }

  const boundToOthers = new Set(
    Object.entries(sessions)
      .filter(([id, s]) => id !== nativeSessionId && s?.agentName)
      .map(([, s]) => s.agentName)
  );
  const requestedModel = /--model(?:=|\s+)["']?([\w.:-]+)/.exec(commandText)?.[1];
  const unbound = entries.filter(([, agent]) =>
    !boundToOthers.has(agent.name) && !agent.nativeSessionId && (!requestedModel || agent.model === requestedModel)
  );
  return isRegister && unbound.length === 1
    ? { agentName: unbound[0][1].name, token: unbound[0][0] }
    : { agentName: null, token: null };
}

function tokenOf(projectInfo, agentName) {
  return Object.entries(projectInfo?.agents || {}).find(([, agent]) => agentName && agent?.name === agentName)?.[0] || null;
}

async function reportActivity(fetchImpl, port, token, body) {
  if (!token) return null;
  try {
    const response = await fetchImpl(`http://127.0.0.1:${port}/api/agents/activity`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'X-Ineedbetterui-Agent': token },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(500)
    });
    return response?.status === 200 ? await response.json() : null;
  } catch {
    return null;
  }
}

async function countSubagents(fetchImpl, port, agentName) {
  try {
    const response = await fetchImpl(`http://127.0.0.1:${port}/api/agents`, { signal: AbortSignal.timeout(500) });
    return (await response.json()).agents.find(agent => agent.name === agentName)?.subagents || 0;
  } catch {
    return 0;
  }
}

export async function runHookEvent({ tool, event, input = {}, cwd = process.cwd(), fetchImpl = fetch } = {}) {
  if (process.env.INEEDBETTERUI_MANAGED === '1') return {};
  const normalizedTool = String(tool || '').toLowerCase();
  const normalizedEvent = String(event || '');
  const subagent = subagentOf(normalizedTool, input);
  const nativeSessionId = subagent?.parentId || String(input?.conversationId || input?.session_id || '').trim();
  if (!nativeSessionId) return {};
  // Most tool calls end here: only a subagent's command can be refused. Codex
  // is not documented to name the subagent on tool events, so its writes are
  // looked at below even without one.
  const isWrite = normalizedEvent === 'PreToolUse' && isRecordingWrite(hookCommandText(input));
  if (normalizedEvent === 'PreToolUse' && !subagent && !(normalizedTool === 'codex' && isWrite)) return {};

  let recordsDir;
  let projectInfo;
  try {
    recordsDir = recordsDirFor(cwd);
    projectInfo = JSON.parse(fs.readFileSync(path.join(recordsDir, 'project.json'), 'utf8'));
  } catch {
    return {};
  }

  const port = projectInfo?.server?.port;
  if (!Number.isInteger(port) || port <= 0) return {};

  const sessions = readHookSessions(recordsDir);
  const existingSession = sessions[nativeSessionId] || {
    tool: normalizedTool,
    active: false,
    agentName: null,
    updatedAt: null
  };

  // A subagent never binds, reminds or holds back the session it shares with
  // its parent; it is only kept from writing to the parent's record.
  const token = tokenOf(projectInfo, existingSession.agentName);
  if (subagent) {
    if (!existingSession.active) return {};
    if (normalizedEvent === 'PreToolUse') return isWrite ? denyToolUse(normalizedTool, HOOK_SUBAGENT_DENIAL) : {};
    // Antigravity has no subagent events; the subagent's own Stop ends it, unless
    // subagents it started are still running.
    const finished = normalizedEvent === 'SubagentStop' || (normalizedEvent === 'Stop' && input?.fullyIdle !== false);
    await reportActivity(fetchImpl, port, token, { subagent: subagent.id, state: finished ? 'finished' : 'active' });
    return {};
  }

  // While Codex subagents run, a command that would record under another name
  // cannot be the main agent's.
  if (normalizedEvent === 'PreToolUse') {
    const commandText = hookCommandText(input);
    const usesOtherName = /\bregister\b/i.test(commandText)
      || (/--(?:token|agent)\b/.test(commandText) && !commandText.includes(token) && !commandText.includes(existingSession.agentName));
    return token && usesOtherName && await countSubagents(fetchImpl, port, existingSession.agentName) > 0
      ? denyToolUse(normalizedTool, HOOK_SUBAGENT_DENIAL)
      : {};
  }

  if (normalizedEvent === 'PreInvocation' || normalizedEvent === 'UserPromptSubmit') {
    const promptText = String(input?.lastUserInput || input?.prompt || '');
    const isBackground = BACKGROUND_PROMPT.test(promptText);
    if (!isBackground && promptText.toLowerCase().includes(APP_NAME)) {
      existingSession.tool = normalizedTool;
      existingSession.active = true;
      existingSession.updatedAt = new Date().toISOString();
      sessions[nativeSessionId] = existingSession;
      writeHookSessions(recordsDir, sessions);
    }
    if (!existingSession.active) return {};
    if (normalizedTool === 'antigravity') {
      if (Number(input?.invocationNum) > 1) return {};
      return {
        injectSteps: [
          {
            systemMessage: {
              systemMessage: HOOK_REMINDER_MESSAGE
            }
          }
        ]
      };
    }
    return {
      hookSpecificOutput: {
        hookEventName: 'UserPromptSubmit',
        additionalContext: isBackground ? HOOK_BACKGROUND_MESSAGE : HOOK_REMINDER_MESSAGE
      }
    };
  }

  if (normalizedEvent === 'PostToolUse') {
    const commandText = hookCommandText(input);
    const command = /\bineedbetterui(?:\.(?:mjs|ps1|cmd))?["']?\s+(register|record|inbox)\b/i.exec(commandText);
    const inboxCheck = command?.[1].toLowerCase() === 'inbox';
    if (input?.error || !command ||
        (inboxCheck && (!/\s--check(?:\s|$)/.test(commandText) || !/\s--token(?:\s|=)/.test(commandText)))) {
      return {};
    }
    const { agentName, token: agentToken } = resolveCommandAgent(
      commandText,
      projectInfo,
      sessions,
      nativeSessionId,
      inboxCheck ? null : existingSession.agentName
    );
    existingSession.tool = normalizedTool;
    existingSession.active = true;
    if (!agentName || !agentToken) return {};
    existingSession.agentName = agentName;
    existingSession.updatedAt = new Date().toISOString();
    existingSession.postToolUseAt = existingSession.updatedAt;
    sessions[nativeSessionId] = existingSession;
    writeHookSessions(recordsDir, sessions);

    try {
      await fetchImpl(`http://127.0.0.1:${port}/api/agents/session`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'X-Ineedbetterui-Agent': agentToken
        },
        body: JSON.stringify({
          agent: existingSession.agentName,
          tool: normalizedTool,
          nativeSessionId
        }),
        signal: AbortSignal.timeout(500)
      });
    } catch {}
    return {};
  }

  if (normalizedEvent === 'Stop') {
    if (existingSession.active) {
      const cacheTtlSeconds = normalizedTool === 'claude' ? readTranscriptCacheTtl(input?.transcript_path) : null;
      const running = Array.isArray(input?.background_tasks) && input.background_tasks
        .filter(task => task?.type === 'subagent' && task.status === 'running' && typeof task.id === 'string' && task.id)
        .map(task => task.id);
      await reportActivity(fetchImpl, port, token, { used: true, ...(cacheTtlSeconds ? { cacheTtlSeconds } : {}), ...(running ? { running } : {}) });
    }
    if (!existingSession.active || !existingSession.agentName ||
        input?.continuationActive === true || input?.stop_hook_active === true ||
        input?.terminationReason === 'USER_CANCELED') {
      return {};
    }
    let state = null;
    try {
      const response = await fetchImpl(`http://127.0.0.1:${port}/api/state`, {
        signal: AbortSignal.timeout(600)
      });
      if (!response || response.status !== 200) return {};
      state = await response.json();
    } catch {
      return {};
    }

    if (
      state?.answering?.open === true &&
      !state.answering.cancelled &&
      state.answering.agent === existingSession.agentName
    ) {
      if (normalizedTool === 'antigravity') {
        return {
          decision: 'continue',
          reason: HOOK_STOP_REASON
        };
      }
      return {
        decision: 'block',
        reason: HOOK_STOP_REASON
      };
    }
    return {};
  }

  return {};
}
