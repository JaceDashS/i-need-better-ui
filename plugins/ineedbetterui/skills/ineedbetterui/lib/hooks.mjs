import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readHookSessions } from './hook-events.mjs';
import { APP_NAME } from './paths.mjs';

const SKILL_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// A skill copied by another installer, such as "npx skills add", has no CLI of
// its own, so the globally installed npm package on PATH provides it.
function findInstalledCli() {
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!path.isAbsolute(dir)) continue;
    // npm puts packages beside its commands on Windows and links to them elsewhere.
    const packaged = path.join(dir, 'node_modules', '@jace-s', APP_NAME, 'bin', `${APP_NAME}.mjs`);
    if (fs.existsSync(packaged)) return packaged;
    try {
      const linked = fs.realpathSync(path.join(dir, APP_NAME));
      if (path.basename(linked) === `${APP_NAME}.mjs`) return linked;
    } catch {}
  }
  return null;
}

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
  const installed = findInstalledCli();
  if (installed) return installed;
  throw new Error('The ineedbetterui command is not installed. Run "npx @jace-s/ineedbetterui@latest setup" in a terminal; it installs the hooks too.');
}

const HOOK_TIMEOUT_SECONDS = 5;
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

// Where each tool keeps its settings. Claude Code and Codex read another folder
// when CLAUDE_CONFIG_DIR or CODEX_HOME names one, as terminals that switch
// accounts do. The first folder is the one the tool reads now; the usual folder
// follows, so the hooks also work in a terminal without the variable.
function toolDirs(homeDir, env) {
  const dirs = (override, usual) => {
    const active = override?.trim() ? path.resolve(override.trim()) : usual;
    return active === usual ? [usual] : [active, usual];
  };
  return {
    antigravity: [path.join(homeDir, '.gemini', 'config')],
    claude: dirs(env.CLAUDE_CONFIG_DIR, path.join(homeDir, '.claude')),
    codex: dirs(env.CODEX_HOME, path.join(homeDir, '.codex'))
  };
}

const CONFIG_FILES = { antigravity: 'hooks.json', claude: 'settings.json', codex: 'hooks.json' };

function toolPaths(homeDir, env) {
  return Object.fromEntries(Object.entries(toolDirs(homeDir, env))
    .map(([tool, dirs]) => [tool, dirs.map(dir => path.join(dir, CONFIG_FILES[tool]))]));
}

// A home folder passed in stands on its own; only this user's real home goes
// together with the folders the environment names.
function hookLocation({ homeDir, env } = {}) {
  return { homeDir: homeDir ?? os.homedir(), env: env ?? (homeDir === undefined ? process.env : {}) };
}

function isToolDetected(tool, configPath, homeDir) {
  if (tool === 'antigravity') return fs.existsSync(path.join(homeDir, '.gemini'));
  return fs.existsSync(path.dirname(configPath));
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

function addHooks(tool, filePath, cliPath) {
  const config = readJsonFile(filePath);
  const existing = config.hooks && typeof config.hooks === 'object' && !Array.isArray(config.hooks) ? { ...config.hooks } : {};
  if (tool === 'antigravity') {
    delete config[APP_NAME];
    config[ANTIGRAVITY_HOOK_GROUP] = buildAntigravityGroup(cliPath);
  } else {
    if (tool === 'claude') ensureClaudeBackup(filePath);
    else {
      // An older Codex layout kept the events at the top level.
      for (const eventName of COMMAND_HOOK_EVENTS) {
        if (!Array.isArray(config[eventName])) continue;
        const legacyRemaining = stripOwnedEntries(config[eventName]);
        if (legacyRemaining.length > 0) {
          existing[eventName] = [...(Array.isArray(existing[eventName]) ? existing[eventName] : []), ...legacyRemaining];
        }
        delete config[eventName];
      }
    }
    config.hooks = mergeEventHooks(existing, tool, cliPath);
  }
  writeJsonFile(filePath, config);
}

// The agents whose settings folder exists on this computer.
export function detectTools(location) {
  const { homeDir, env } = hookLocation(location);
  return Object.entries(toolPaths(homeDir, env)).filter(([tool, files]) => files.some(file => isToolDetected(tool, file, homeDir))).map(([tool]) => tool);
}

// The files an install for the given tools writes: the one each tool reads now,
// and the usual one where its folder exists.
export function hookTargets({ tools, ...location } = {}) {
  const { homeDir, env } = hookLocation(location);
  return Object.entries(toolPaths(homeDir, env)).filter(([tool]) => tools.includes(tool)).flatMap(([tool, files]) =>
    files.filter((file, index) => index === 0 || isToolDetected(tool, file, homeDir)).map(file => ({ tool, path: file })));
}

export function installHooks({ cliPath = resolveHookCliPath(), all = false, requiredTool, tools, ...location } = {}) {
  if (tools) {
    return hookTargets({ tools, ...location }).map(({ tool, path: filePath }) => {
      addHooks(tool, filePath, cliPath);
      return { tool, installed: true, path: filePath };
    });
  }
  const { homeDir, env } = hookLocation(location);
  const paths = toolPaths(homeDir, env);
  if (requiredTool !== undefined && (typeof requiredTool !== 'string' || !Object.hasOwn(paths, requiredTool))) {
    throw new Error('tool must be antigravity, claude, or codex.');
  }
  return Object.entries(paths).flatMap(([tool, files]) => files.map((filePath, index) => {
    // --all and a required tool ask for the folder the tool reads now.
    const wanted = index === 0 && (all || tool === requiredTool);
    if (!wanted && !isToolDetected(tool, filePath, homeDir)) return { tool, installed: false, path: filePath };
    addHooks(tool, filePath, cliPath);
    return { tool, installed: true, path: filePath, ...(tool === 'codex' ? { needsTrustApproval: true } : {}) };
  }));
}

function removeHooks(tool, filePath) {
  if (!fs.existsSync(filePath)) return false;
  let config = readJsonFile(filePath);
  if (tool === 'antigravity') {
    if (!(APP_NAME in config) && !(ANTIGRAVITY_HOOK_GROUP in config)) return false;
    delete config[APP_NAME];
    delete config[ANTIGRAVITY_HOOK_GROUP];
    writeJsonFile(filePath, config);
    return true;
  }
  const hooks = config.hooks && typeof config.hooks === 'object' && !Array.isArray(config.hooks) ? config.hooks : null;
  const ownedInHooks = hasAnyEventHook(hooks);
  const ownedAtRoot = tool === 'codex' && hasAnyEventHook(config);
  if (!ownedInHooks && !ownedAtRoot) return false;
  if (tool === 'claude') ensureClaudeBackup(filePath);
  if (ownedInHooks) {
    const cleaned = removeEventHooks(hooks);
    if (Object.keys(cleaned).length > 0) config.hooks = cleaned;
    else delete config.hooks;
  }
  if (ownedAtRoot) config = removeEventHooks(config);
  writeJsonFile(filePath, config);
  return true;
}

// The settings files that hold any of this app's hooks, complete or not.
export function installedHookFiles(location) {
  const { homeDir, env } = hookLocation(location);
  return Object.entries(toolPaths(homeDir, env)).flatMap(([tool, files]) => files.filter(file => {
    try {
      const config = readJsonFile(file);
      if (tool === 'antigravity') return APP_NAME in config || ANTIGRAVITY_HOOK_GROUP in config;
      return hasAnyEventHook(config.hooks) || (tool === 'codex' && hasAnyEventHook(config));
    } catch {
      return false;
    }
  }).map(file => ({ tool, path: file })));
}

export function uninstallHooks({ tools, ...location } = {}) {
  const { homeDir, env } = hookLocation(location);
  return Object.entries(toolPaths(homeDir, env)).filter(([tool]) => !tools || tools.includes(tool)).flatMap(([tool, files]) =>
    files.map(filePath => ({ tool, removed: removeHooks(tool, filePath), path: filePath })));
}

function hasHooks(tool, filePath) {
  try {
    const config = readJsonFile(filePath);
    if (tool === 'antigravity') {
      return [config[ANTIGRAVITY_HOOK_GROUP], config[APP_NAME]].some(group => hasEveryEventHook(group, tool));
    }
    const grouped = config.hooks && typeof config.hooks === 'object' && !Array.isArray(config.hooks);
    return hasEveryEventHook(tool === 'codex' && !grouped ? config : config.hooks, tool);
  } catch {
    return false;
  }
}

// Judged by the file each tool reads now: hooks elsewhere do not run.
export function detectHookStatus(location) {
  const { homeDir, env } = hookLocation(location);
  const tools = Object.fromEntries(Object.entries(toolPaths(homeDir, env)).map(([tool, [active]]) => [tool, hasHooks(tool, active)]));
  return { installed: Object.values(tools).some(Boolean), tools };
}

export function checkAgentRecordingHooks({ recordsDir, agent, tool = agent?.tool, ...location }) {
  const { homeDir, env } = hookLocation(location);
  const status = detectHookStatus({ homeDir, env });
  const paths = toolPaths(homeDir, env);
  const config = Object.hasOwn(paths, tool) ? paths[tool][0] : null;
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
