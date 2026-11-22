import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_NAME, recordsDirFor } from './paths.mjs';

const DEFAULT_CLI_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..', '..', '..', '..', '..', 'bin', 'ineedbetterui.mjs'
);

const HOOK_TIMEOUT_SECONDS = 5;
const HOOK_SESSIONS_FILE = 'hook-sessions.json';

export const HOOK_REMINDER_MESSAGE =
  'ineedbetterui is active: record the user message as a question first (`ineedbetterui record question ...`) and record your reply before finishing.';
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
  return {
    PreInvocation: [
      { type: 'command', command: hookCommand(cliPath, 'antigravity', 'PreInvocation'), timeout: HOOK_TIMEOUT_SECONDS }
    ],
    PostToolUse: [
      {
        matcher: '*',
        hooks: [
          { type: 'command', command: hookCommand(cliPath, 'antigravity', 'PostToolUse'), timeout: HOOK_TIMEOUT_SECONDS }
        ]
      }
    ],
    Stop: [
      { type: 'command', command: hookCommand(cliPath, 'antigravity', 'Stop'), timeout: HOOK_TIMEOUT_SECONDS }
    ]
  };
}

function mergeEventHooks(container, tool, cliPath) {
  const next = { ...container };
  const promptHooks = stripOwnedEntries(next.UserPromptSubmit);
  promptHooks.push({
    hooks: [
      {
        type: 'command',
        command: hookCommand(cliPath, tool, 'UserPromptSubmit'),
        timeout: HOOK_TIMEOUT_SECONDS
      }
    ]
  });
  next.UserPromptSubmit = promptHooks;

  const postToolHooks = stripOwnedEntries(next.PostToolUse);
  postToolHooks.push({
    matcher: '*',
    hooks: [
      {
        type: 'command',
        command: hookCommand(cliPath, tool, 'PostToolUse'),
        timeout: HOOK_TIMEOUT_SECONDS
      }
    ]
  });
  next.PostToolUse = postToolHooks;

  const stopHooks = stripOwnedEntries(next.Stop);
  stopHooks.push({
    hooks: [
      {
        type: 'command',
        command: hookCommand(cliPath, tool, 'Stop'),
        timeout: HOOK_TIMEOUT_SECONDS
      }
    ]
  });
  next.Stop = stopHooks;

  return next;
}

function removeEventHooks(container) {
  if (!container || typeof container !== 'object') return container;
  const next = { ...container };
  for (const eventName of ['UserPromptSubmit', 'PostToolUse', 'Stop']) {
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

export function installHooks({ homeDir = os.homedir(), cliPath = DEFAULT_CLI_PATH, all = false } = {}) {
  const paths = toolPaths(homeDir);
  const results = [];

  for (const tool of ['antigravity', 'claude', 'codex']) {
    const filePath = paths[tool];
    const shouldInstall = all || isToolDetected(tool, homeDir) || fs.existsSync(filePath);
    if (!shouldInstall) {
      results.push({ tool, installed: false, path: filePath });
      continue;
    }

    const config = readJsonFile(filePath);
    if (tool === 'antigravity') {
      config[APP_NAME] = buildAntigravityGroup(cliPath);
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
      for (const eventName of ['UserPromptSubmit', 'PostToolUse', 'Stop']) {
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
    const hadOwned = Boolean(config && typeof config === 'object' && APP_NAME in config);
    if (hadOwned) {
      delete config[APP_NAME];
      writeJsonFile(paths.antigravity, config);
    }
    results.push({ tool: 'antigravity', removed: hadOwned, path: paths.antigravity });
  } else {
    results.push({ tool: 'antigravity', removed: false, path: paths.antigravity });
  }

  if (fs.existsSync(paths.claude)) {
    const config = readJsonFile(paths.claude);
    const hooksObj = config.hooks && typeof config.hooks === 'object' ? config.hooks : null;
    const hadOwned = Boolean(
      hooksObj && (hasOwnedEntry(hooksObj.UserPromptSubmit) || hasOwnedEntry(hooksObj.PostToolUse) || hasOwnedEntry(hooksObj.Stop))
    );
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
    const hadOwnedInHooks = Boolean(
      hooksObj && (hasOwnedEntry(hooksObj.UserPromptSubmit) || hasOwnedEntry(hooksObj.PostToolUse) || hasOwnedEntry(hooksObj.Stop))
    );
    const hadOwnedAtRoot = Boolean(
      hasOwnedEntry(config.UserPromptSubmit) || hasOwnedEntry(config.PostToolUse) || hasOwnedEntry(config.Stop)
    );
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
      const group = config?.[APP_NAME];
      antigravity = Boolean(
        group &&
        hasOwnedEntry(group.PreInvocation) &&
        hasOwnedEntry(group.PostToolUse) &&
        hasOwnedEntry(group.Stop)
      );
    }
  } catch {}

  try {
    if (fs.existsSync(paths.claude)) {
      const config = readJsonFile(paths.claude);
      const group = config?.hooks;
      claude = Boolean(
        group &&
        hasOwnedEntry(group.UserPromptSubmit) &&
        hasOwnedEntry(group.PostToolUse) &&
        hasOwnedEntry(group.Stop)
      );
    }
  } catch {}

  try {
    if (fs.existsSync(paths.codex)) {
      const config = readJsonFile(paths.codex);
      const group = config?.hooks && typeof config.hooks === 'object' && !Array.isArray(config.hooks)
        ? config.hooks
        : config;
      codex = Boolean(
        group &&
        hasOwnedEntry(group.UserPromptSubmit) &&
        hasOwnedEntry(group.PostToolUse) &&
        hasOwnedEntry(group.Stop)
      );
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
    .filter(([, agent]) => agent && typeof agent.name === 'string' && agent.name)
    .sort(([, a], [, b]) => String(b.lastSeenAt || b.createdAt || '').localeCompare(String(a.lastSeenAt || a.createdAt || '')));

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
  const unbound = entries.find(([, agent]) => !boundToOthers.has(agent.name));
  const chosen = unbound || entries[0];
  return { agentName: chosen[1].name, token: chosen[0] };
}

export async function runHookEvent({ tool, event, input = {}, cwd = process.cwd(), fetchImpl = fetch } = {}) {
  if (process.env.INEEDBETTERUI_MANAGED === '1') return {};
  const normalizedTool = String(tool || '').toLowerCase();
  const normalizedEvent = String(event || '');
  const nativeSessionId = String(input?.conversationId || input?.session_id || '').trim();
  if (!nativeSessionId) return {};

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

  if (normalizedEvent === 'PreInvocation' || normalizedEvent === 'UserPromptSubmit') {
    const promptText = String(input?.lastUserInput || input?.prompt || '');
    if (promptText.toLowerCase().includes(APP_NAME)) {
      existingSession.tool = normalizedTool;
      existingSession.active = true;
      existingSession.updatedAt = new Date().toISOString();
      sessions[nativeSessionId] = existingSession;
      writeHookSessions(recordsDir, sessions);
    }
    if (!existingSession.active) return {};
    if (normalizedTool === 'antigravity') {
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
        additionalContext: HOOK_REMINDER_MESSAGE
      }
    };
  }

  if (normalizedEvent === 'PostToolUse') {
    const commandText = String(
      input?.toolCall?.args?.CommandLine ||
      input?.tool_input?.command ||
      input?.tool_input?.cmd ||
      ''
    );
    if (!/\bineedbetterui(?:\.mjs)?["']?\s+(register|record)\b/i.test(commandText)) {
      return {};
    }
    const { agentName, token } = resolveCommandAgent(
      commandText,
      projectInfo,
      sessions,
      nativeSessionId,
      existingSession.agentName
    );
    existingSession.tool = normalizedTool;
    existingSession.active = true;
    if (agentName) existingSession.agentName = agentName;
    existingSession.updatedAt = new Date().toISOString();
    sessions[nativeSessionId] = existingSession;
    writeHookSessions(recordsDir, sessions);

    try {
      await fetchImpl(`http://127.0.0.1:${port}/api/agents/session`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          ...(token ? { 'X-Ineedbetterui-Agent': token } : {})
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
    if (!existingSession.active || input?.continuationActive === true || input?.stop_hook_active === true) {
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
      (!existingSession.agentName || state.answering.agent === existingSession.agentName)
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
