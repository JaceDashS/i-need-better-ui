import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { cacheTtlSeconds } from './cache-ttl.mjs';
import { forkCodexThread } from './codex-fork.mjs';

export const SUPPORTED_TOOLS = ['antigravity', 'claude', 'codex'];
export const ALLOWED_EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max', 'ultra']);
const TOOL_PLACEHOLDER_MODELS = new Set(['antigravity', 'agy', 'claude', 'codex']);

const TOOL_BINARIES = {
  antigravity: 'agy',
  claude: 'claude',
  codex: 'codex'
};

export function buildCommand({ tool, prompt, nativeSessionId, model, effort, forkMessageId } = {}) {
  const normalizedTool = String(tool || '').trim().toLowerCase();
  const text = String(prompt ?? '');
  const sessionId = typeof nativeSessionId === 'string' && nativeSessionId.trim() ? nativeSessionId.trim() : '';
  const rawModel = typeof model === 'string' && model.trim() ? model.trim() : '';
  const modelName = rawModel && !TOOL_PLACEHOLDER_MODELS.has(rawModel.toLowerCase()) ? rawModel : '';
  const effortLevel = typeof effort === 'string' && effort.trim() ? effort.trim().toLowerCase() : '';

  if (normalizedTool === 'claude') {
    return [
      'claude',
      '-p',
      text,
      '--output-format',
      'stream-json',
      '--verbose',
      '--permission-mode',
      'acceptEdits',
      ...(sessionId ? ['--resume', sessionId] : []),
      ...(sessionId && forkMessageId ? ['--fork-session', `--resume-session-at=${forkMessageId}`] : []),
      ...(modelName ? ['--model', modelName] : []),
      ...(effortLevel ? ['--effort', effortLevel] : [])
    ];
  }

  if (normalizedTool === 'codex') {
    const base = sessionId
      ? ['codex', 'exec', 'resume', sessionId, text, '--json', '--skip-git-repo-check']
      : ['codex', 'exec', text, '--json', '--skip-git-repo-check'];
    return [
      ...base,
      ...(modelName ? ['-m', modelName] : []),
      ...(effortLevel ? ['-c', `model_reasoning_effort=${effortLevel}`] : [])
    ];
  }

  if (normalizedTool === 'antigravity') {
    return [
      'agy',
      '-p',
      text,
      '--output-format',
      'stream-json',
      '--mode',
      'accept-edits',
      ...(sessionId ? ['--conversation', sessionId] : []),
      ...(modelName ? ['--model', modelName] : []),
      ...(effortLevel ? ['--effort', effortLevel] : [])
    ];
  }

  throw new Error(`Unsupported tool "${tool}". Choose antigravity, claude, or codex.`);
}

function extractFieldsFromObject(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { text: '', sessionId: null };
  const nestedResult = obj.event === 'result' && obj.result && typeof obj.result === 'object' ? obj.result : null;
  const nestedStep = obj.event === 'step_update' && obj.step_update && typeof obj.step_update === 'object' ? obj.step_update : null;
  const sessionId = [
    obj.session_id,
    obj.sessionId,
    obj.conversationId,
    obj.conversation_id,
    obj.thread_id,
    obj.threadId,
    nestedResult?.conversation_id,
    nestedResult?.conversationId,
    nestedStep?.conversation_id,
    nestedStep?.conversationId
  ].find(val => typeof val === 'string' && val.trim()) || null;

  let text = '';
  if (typeof obj.result === 'string') text = obj.result;
  else if (typeof nestedResult?.response === 'string') text = nestedResult.response;
  else if (typeof obj.response === 'string') text = obj.response;
  else if (typeof obj.text === 'string') text = obj.text;
  else if (typeof obj.output === 'string') text = obj.output;
  else if (typeof obj.message === 'string') text = obj.message;
  else if (typeof obj.content === 'string') text = obj.content;
  else if (obj.item && typeof obj.item === 'object' && typeof obj.item.text === 'string') text = obj.item.text;
  else if (obj.message && typeof obj.message === 'object') {
    if (typeof obj.message.content === 'string') {
      text = obj.message.content;
    } else if (Array.isArray(obj.message.content)) {
      text = obj.message.content
        .map(part => (typeof part === 'string' ? part : part?.text || ''))
        .filter(Boolean)
        .join('\n');
    }
  } else if (Array.isArray(obj.content)) {
    text = obj.content
      .map(part => (typeof part === 'string' ? part : part?.text || ''))
      .filter(Boolean)
      .join('\n');
  }

  return { text: text ? text.trim() : '', sessionId: sessionId ? sessionId.trim() : null };
}

function truncateProgress(text) {
  const cleaned = String(text || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;
  return cleaned.length > 200 ? `${cleaned.slice(0, 199)}…` : cleaned;
}

export function extractProgressFromEvent(tool, obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  const normalizedTool = String(tool || '').trim().toLowerCase();

  if (normalizedTool === 'claude') {
    if (obj.type === 'assistant' && Array.isArray(obj.message?.content)) {
      for (const block of obj.message.content) {
        if (!block || typeof block !== 'object') continue;
        if (block.type === 'tool_use' && block.name) {
          const detail = block.input?.command || block.input?.file_path || block.input?.path || block.input?.pattern || '';
          const suffix = detail ? `: ${String(detail).replace(/\s+/g, ' ').trim().slice(0, 80)}` : '';
          return truncateProgress(`Running ${block.name}${suffix}…`);
        }
        if (block.type === 'thinking') return 'Thinking…';
        if (block.type === 'text') return 'Writing response…';
      }
    }
    return null;
  }

  if (normalizedTool === 'antigravity') {
    if (obj.event === 'step_update' && obj.step_update?.step_type) {
      const stepType = String(obj.step_update.step_type);
      if (stepType === 'user_input') return null;
      if (stepType === 'agent_response') return 'Writing response…';
      return truncateProgress(`Running ${stepType}…`);
    }
    return null;
  }

  if (normalizedTool === 'codex') {
    if (obj.type === 'turn.started') return 'Thinking…';
    if ((obj.type === 'item.started' || obj.type === 'item.completed') && obj.item?.type) {
      const itemType = String(obj.item.type);
      if (itemType === 'command_execution') {
        const cmd = obj.item.command ? `: ${String(obj.item.command).replace(/\s+/g, ' ').trim().slice(0, 80)}` : '';
        return truncateProgress(`Running command${cmd}…`);
      }
      if (itemType === 'file_change') return 'Editing files…';
      if (itemType === 'reasoning') return 'Thinking…';
      if (itemType === 'agent_message') return 'Writing response…';
      return truncateProgress(`Running ${itemType}…`);
    }
    return null;
  }

  return null;
}

export function parseOutput(_tool, stdout) {
  if (typeof stdout !== 'string') return { text: '', sessionId: null };
  const trimmed = stdout.trim();
  if (!trimmed) return { text: '', sessionId: null };

  try {
    const parsed = JSON.parse(trimmed);
    if (Array.isArray(parsed)) {
      let sessionId = null;
      let text = '';
      for (const item of parsed) {
        const extracted = extractFieldsFromObject(item);
        if (extracted.sessionId) sessionId = extracted.sessionId;
        if (extracted.text) text = extracted.text;
      }
      return { text, sessionId };
    }
    if (parsed && typeof parsed === 'object') {
      return extractFieldsFromObject(parsed);
    }
  } catch {}

  const lines = trimmed.split(/\r?\n/);
  let parsedAnyJson = false;
  let sessionId = null;
  let lastText = '';
  let resultText = '';

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line.startsWith('{')) continue;
    try {
      const obj = JSON.parse(line);
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        parsedAnyJson = true;
        const extracted = extractFieldsFromObject(obj);
        if (extracted.sessionId) sessionId = extracted.sessionId;
        if (obj.type === 'result' || obj.event === 'result') {
          if (extracted.text) resultText = extracted.text;
        } else if (extracted.text) {
          lastText = extracted.text;
        }
      }
    } catch {}
  }

  if (parsedAnyJson) {
    return { text: resultText || lastText, sessionId };
  }

  return { text: trimmed, sessionId: null };
}

export function readTurnMetadata(tool, stdout, text) {
  const metadata = {};
  for (const line of stdout.split(/\r?\n/)) {
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    if (tool === 'claude' && event?.type === 'assistant' && extractFieldsFromObject(event).text === text) {
      metadata.model = event.message?.model;
      if (typeof event.uuid === 'string' && /^[\w-]+$/.test(event.uuid)) metadata.messageId = event.uuid;
    }
    const cached = tool === 'codex' && event?.type === 'turn.completed' ? event.usage?.cached_input_tokens
      : tool === 'claude' && event?.type === 'result' ? event.usage?.cache_read_input_tokens
      : tool === 'antigravity' && event?.event === 'result' ? event.result?.usage?.cache_read_tokens
      : undefined;
    if (Number.isSafeInteger(cached) && cached >= 0) metadata.cachedInputTokens = cached;
    const ttl = tool === 'claude' && event?.type === 'result' ? cacheTtlSeconds(event.usage) : null;
    if (ttl) metadata.cacheTtlSeconds = ttl;
  }
  return metadata;
}

function resolveWindowsBinary(binary) {
  if (process.platform !== 'win32') return binary;
  try {
    const res = spawnSync('where', [binary], { encoding: 'utf8', windowsHide: true });
    if (res.status === 0 && res.stdout) {
      const candidates = res.stdout.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
      const exe = candidates.find(line => /\.exe$/i.test(line));
      if (exe) return exe;
      const cmd = candidates.find(line => /\.(cmd|bat)$/i.test(line));
      if (cmd) return cmd;
      if (candidates[0]) return candidates[0];
    }
  } catch {}
  return binary;
}

function quoteCmdArg(value) {
  const str = String(value);
  if (!str) return '""';
  if (!/[\s"&|<>^()]/.test(str)) return str;
  return `"${str.replace(/"/g, '\\"')}"`;
}

function defaultWhich(binary) {
  const checker = process.platform === 'win32' ? 'where' : 'which';
  const res = spawnSync(checker, [binary], { stdio: 'ignore', windowsHide: true });
  return res.status === 0;
}

const DEFAULT_TURN_TIMEOUT_MS = 15 * 60 * 1000;
const TOOL_OPTIONS_CACHE_TTL_MS = 60 * 1000;
// `agy models` asks its server and was measured at 3.0-3.7 s; a probe cut short
// reads as a tool that is not signed in and hides it. Probes run at startup, in
// the background, so a generous limit costs nothing when they answer.
const PROBE_TIMEOUT_MS = 10 * 1000;
const DEFAULT_AGY_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const DEFAULT_CLAUDE_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const DEFAULT_CODEX_EFFORTS = ['low', 'medium', 'high', 'xhigh'];

function nonEmptyFile(filePath) {
  try {
    const raw = readFileSync(filePath, 'utf8');
    return raw.trim().length > 0;
  } catch {
    return false;
  }
}

function execProbe(rawBin, rawArgs, { timeoutMs = PROBE_TIMEOUT_MS, spawnImpl = spawn } = {}) {
  return new Promise(resolve => {
    const bin = spawnImpl === spawn && process.platform === 'win32' ? resolveWindowsBinary(rawBin) : rawBin;
    const isWinCmd = spawnImpl === spawn && process.platform === 'win32' && /\.(cmd|bat)$/i.test(bin);
    let settled = false;
    let stdout = '';
    let stderr = '';
    let timer = null;
    let child = null;

    const finish = result => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(result);
    };

    try {
      if (isWinCmd) {
        const cmdLine = [quoteCmdArg(bin), ...rawArgs.map(quoteCmdArg)].join(' ');
        child = spawnImpl(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', cmdLine], {
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe']
        });
      } else {
        child = spawnImpl(bin, rawArgs, {
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe']
        });
      }
    } catch {
      finish({ code: -1, stdout: '', stderr: '' });
      return;
    }

    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        try { child?.kill(); } catch {}
        finish({ code: -1, stdout, stderr });
      }, timeoutMs);
    }

    child.stdout?.on('data', chunk => { stdout += String(chunk); });
    child.stderr?.on('data', chunk => { stderr += String(chunk); });
    child.on('error', () => finish({ code: -1, stdout, stderr }));
    child.on('close', code => finish({ code: code ?? -1, stdout, stderr }));
  });
}

async function detectAntigravityOptions({ whichImpl = defaultWhich, spawnImpl = spawn } = {}) {
  const fallbackModels = [
    { id: '', label: 'Default (latest)', efforts: DEFAULT_AGY_EFFORTS, defaultEffort: 'medium' }
  ];
  let available = false;
  try {
    available = Boolean(whichImpl('agy', 'antigravity'));
  } catch {
    available = false;
  }
  const parsedModels = [];
  if (available) {
    try {
      const res = await execProbe('agy', ['models'], { spawnImpl });
      if (res.code === 0 && typeof res.stdout === 'string' && res.stdout.trim()) {
        for (const rawLine of res.stdout.split(/\r?\n/)) {
          const line = rawLine.trim();
          if (!line || line.startsWith('{')) continue;
          const tabIdx = line.indexOf('\t');
          const id = (tabIdx >= 0 ? line.slice(0, tabIdx) : line).trim();
          const label = (tabIdx >= 0 ? line.slice(tabIdx + 1) : line).trim() || id;
          if (!/^[a-z0-9][a-z0-9._:-]*$/i.test(id)) continue;
          const variantEffort = DEFAULT_AGY_EFFORTS.find(level =>
            id.endsWith(`-${level}`) && label.toLowerCase().endsWith(`(${level})`)
          );
          parsedModels.push({
            id,
            label,
            efforts: variantEffort ? [variantEffort] : DEFAULT_AGY_EFFORTS,
            defaultEffort: variantEffort || 'medium'
          });
        }
      }
    } catch {}
  }
  const loggedIn = available && parsedModels.length > 0;
  const models = parsedModels.length > 0 ? parsedModels : fallbackModels;
  return {
    available,
    loggedIn,
    models,
    defaultModel: models[0].id,
    defaultEffort: models[0].defaultEffort
  };
}

async function detectCodexOptions({ whichImpl = defaultWhich, spawnImpl = spawn } = {}) {
  const fallbackModels = [
    { id: '', label: 'Default (latest)', efforts: DEFAULT_CODEX_EFFORTS, defaultEffort: 'medium' }
  ];
  let available = false;
  try {
    available = Boolean(whichImpl('codex', 'codex'));
  } catch {
    available = false;
  }
  const codexHome = process.env.CODEX_HOME && process.env.CODEX_HOME.trim()
    ? process.env.CODEX_HOME.trim()
    : join(homedir(), '.codex');
  let loggedIn = false;
  if (available) {
    if (
      Boolean(process.env.OPENAI_API_KEY && process.env.OPENAI_API_KEY.trim()) ||
      nonEmptyFile(join(codexHome, 'auth.json'))
    ) {
      loggedIn = true;
    } else {
      try {
        const res = await execProbe('codex', ['login', 'status'], { spawnImpl });
        const out = `${res.stdout}\n${res.stderr}`.toLowerCase();
        loggedIn = res.code === 0 && !out.includes('not logged in') && !out.includes('logged out');
      } catch {
        loggedIn = false;
      }
    }
  }
  try {
    const raw = readFileSync(join(codexHome, 'models_cache.json'), 'utf8');
    const parsed = JSON.parse(raw);
    const list = Array.isArray(parsed?.models) ? parsed.models : [];
    const models = list
      .filter(m => m && typeof m.slug === 'string' && m.slug.trim() && m.visibility !== 'hide')
      .sort((a, b) => (a.priority ?? Infinity) - (b.priority ?? Infinity))
      .map(m => {
        const efforts = Array.isArray(m.supported_reasoning_levels)
          ? m.supported_reasoning_levels
              .map(r => (typeof r === 'string' ? r : r?.effort))
              .map(e => (typeof e === 'string' ? e.trim().toLowerCase() : ''))
              .filter(e => e && ALLOWED_EFFORTS.has(e))
          : [];
        const effectiveEfforts = efforts.length > 0 ? efforts : DEFAULT_CODEX_EFFORTS;
        const rawDefault = typeof m.default_reasoning_level === 'string' ? m.default_reasoning_level.trim().toLowerCase() : '';
        const defaultEffort = rawDefault && effectiveEfforts.includes(rawDefault)
          ? rawDefault
          : (effectiveEfforts.includes('medium') ? 'medium' : effectiveEfforts[0] || 'medium');
        return {
          id: m.slug.trim(),
          label: (typeof m.display_name === 'string' && m.display_name.trim()) || m.slug.trim(),
          efforts: effectiveEfforts,
          defaultEffort
        };
      });
    if (models.length > 0) {
      return {
        available,
        loggedIn,
        models,
        defaultModel: models[0].id,
        defaultEffort: models[0].defaultEffort
      };
    }
  } catch {}
  return {
    available,
    loggedIn,
    models: fallbackModels,
    defaultModel: fallbackModels[0].id,
    defaultEffort: fallbackModels[0].defaultEffort
  };
}

async function detectClaudeOptions({ whichImpl = defaultWhich, spawnImpl = spawn } = {}) {
  let available = false;
  try {
    available = Boolean(whichImpl('claude', 'claude'));
  } catch {
    available = false;
  }
  const claudeHome = process.env.CLAUDE_CONFIG_DIR && process.env.CLAUDE_CONFIG_DIR.trim()
    ? process.env.CLAUDE_CONFIG_DIR.trim()
    : join(homedir(), '.claude');
  const help = available ? execProbe('claude', ['--help'], { spawnImpl }) : null;
  let loggedIn = false;
  if (available) {
    let parsedAuth = false;
    try {
      const res = await execProbe('claude', ['auth', 'status'], { spawnImpl });
      if (typeof res.stdout === 'string' && res.stdout.trim()) {
        const parsed = JSON.parse(res.stdout.trim());
        if (parsed && typeof parsed === 'object' && 'loggedIn' in parsed) {
          loggedIn = Boolean(parsed.loggedIn);
          parsedAuth = true;
        }
      }
    } catch {}
    if (!parsedAuth) {
      loggedIn = Boolean(
        (process.env.ANTHROPIC_API_KEY && process.env.ANTHROPIC_API_KEY.trim()) ||
        nonEmptyFile(join(claudeHome, '.credentials.json'))
      );
    }
  }
  let configuredModel = '';
  try {
    const raw = readFileSync(join(claudeHome, 'settings.json'), 'utf8');
    const parsed = JSON.parse(raw);
    if (typeof parsed?.model === 'string' && parsed.model.trim()) {
      configuredModel = parsed.model.trim();
    }
  } catch {}
  const helpText = (await help)?.stdout || '';
  const effortList = /--effort[^\r\n]*\s*\(([a-z, |]+)\)/i.exec(helpText)?.[1] || '';
  const advertisedEfforts = effortList.toLowerCase().split(/[, |]+/).filter(level => ALLOWED_EFFORTS.has(level));
  const efforts = advertisedEfforts.length ? advertisedEfforts : DEFAULT_CLAUDE_EFFORTS;
  const defaultEffort = efforts.includes('medium') ? 'medium' : efforts[0];
  // The help names the current aliases, such as 'fable'; the known ones follow,
  // since it lists only examples.
  const modelHelp = /--model <model>([\s\S]*?)\n\s*-/.exec(helpText)?.[1] || '';
  const advertisedAliases = [...modelHelp.matchAll(/'([a-z][a-z0-9-]*)'/g)].map(match => match[1]);
  const aliases = new Set(['', ...advertisedAliases, 'opus', 'sonnet', 'haiku']);
  const baseAliases = [...aliases].map(id => ({
    id,
    label: id || 'CLI default',
    efforts,
    defaultEffort
  }));
  const models = configuredModel && !baseAliases.some(m => m.id === configuredModel)
    ? [
      { id: configuredModel, label: configuredModel, efforts, defaultEffort },
      ...baseAliases
    ]
    : baseAliases;
  return {
    available,
    loggedIn,
    models,
    defaultModel: configuredModel || models[0].id,
    defaultEffort
  };
}

export async function defaultDetectToolOptions(opts = {}) {
  const [antigravity, claude, codex] = await Promise.all([
    detectAntigravityOptions(opts),
    detectClaudeOptions(opts),
    detectCodexOptions(opts)
  ]);
  return {
    antigravity,
    claude,
    codex
  };
}

export function createAgentRunner({
  projectPath = process.cwd(),
  spawnImpl = spawn,
  whichImpl = defaultWhich,
  detectToolOptionsImpl = null
} = {}) {
  const activeChildren = new Map();
  let toolOptionsCache = null;
  let toolOptionsCacheAt = 0;
  let toolOptionsPromise = null;

  function detectTools() {
    const result = {};
    for (const tool of SUPPORTED_TOOLS) {
      const binary = TOOL_BINARIES[tool];
      try {
        result[tool] = Boolean(whichImpl(binary, tool));
      } catch {
        result[tool] = false;
      }
    }
    return result;
  }

  async function detectToolOptions() {
    if (typeof detectToolOptionsImpl === 'function') {
      return await detectToolOptionsImpl();
    }
    const now = Date.now();
    if (toolOptionsCache && now - toolOptionsCacheAt < TOOL_OPTIONS_CACHE_TTL_MS) {
      return toolOptionsCache;
    }
    if (toolOptionsPromise) {
      return toolOptionsPromise;
    }
    toolOptionsPromise = defaultDetectToolOptions({ whichImpl, spawnImpl })
      .then(result => {
        toolOptionsCache = result;
        toolOptionsCacheAt = Date.now();
        toolOptionsPromise = null;
        return result;
      })
      .catch(error => {
        toolOptionsPromise = null;
        throw error;
      });
    return toolOptionsPromise;
  }

  function prefetchToolOptions() {
    return Promise.resolve()
      .then(() => detectToolOptions())
      .catch(() => null);
  }

  function cancelActive(agentKey) {
    if (typeof agentKey !== 'string' || !agentKey) return false;
    const active = activeChildren.get(agentKey);
    if (!active) return false;
    activeChildren.delete(agentKey);
    try { active.kill?.(); } catch {}
    try { active.onCancel?.(); } catch {}
    return true;
  }

  function runTurn({ tool, prompt, nativeSessionId, model, effort, forkMessageId, sideToken, timeoutMs = DEFAULT_TURN_TIMEOUT_MS, agentKey = null, onProgress = null } = {}) {
    return new Promise(resolve => {
      let command;
      try {
        command = buildCommand({ tool, prompt, nativeSessionId, model, effort, forkMessageId });
      } catch (error) {
        resolve({ ok: false, text: '', sessionId: nativeSessionId || null, error: error.message });
        return;
      }

      const [rawBin, ...rawArgs] = command;
      const bin = spawnImpl === spawn && process.platform === 'win32' ? resolveWindowsBinary(rawBin) : rawBin;
      const isWinCmd = spawnImpl === spawn && process.platform === 'win32' && /\.(cmd|bat)$/i.test(bin);
      const childEnv = { ...process.env, INEEDBETTERUI_MANAGED: '1' };
      if (sideToken) {
        childEnv.INEEDBETTERUI_SIDE_CHAT = '1';
        childEnv.INEEDBETTERUI_TOKEN = sideToken;
      }
      let settled = false;
      let stdout = '';
      let stderr = '';
      let timer = null;
      let child = null;

      const finish = payload => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        if (agentKey && activeChildren.get(agentKey)?.child === child) {
          activeChildren.delete(agentKey);
        }
        resolve(payload);
      };

      try {
        const cmdArgs = rawArgs.slice();
        let stdinText = null;
        const normalizedTool = String(tool || '').trim().toLowerCase();
        if (sideToken || (normalizedTool === 'codex' && isWinCmd)) {
          stdinText = String(prompt ?? '');
          if (normalizedTool === 'codex') {
            const hasSession = typeof nativeSessionId === 'string' && nativeSessionId.trim();
            cmdArgs[hasSession ? 3 : 1] = '-';
          }
          else if (normalizedTool === 'antigravity') {
            cmdArgs.splice(0, 2, '--input-format', 'stream-json');
            stdinText = JSON.stringify({ event: 'user', message: { content: stdinText } }) + '\n';
          } else cmdArgs.splice(1, 1);
        }
        const stdio = [stdinText === null ? 'ignore' : 'pipe', 'pipe', 'pipe'];
        if (isWinCmd) {
          const cmdLine = [quoteCmdArg(bin), ...cmdArgs.map(quoteCmdArg)].join(' ');
          child = spawnImpl(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', cmdLine], {
            cwd: projectPath,
            env: childEnv,
            windowsHide: true,
            stdio
          });
        } else {
          child = spawnImpl(bin, cmdArgs, {
            cwd: projectPath,
            env: childEnv,
            windowsHide: true,
            stdio
          });
        }
        if (stdinText !== null && child.stdin) {
          child.stdin.on('error', () => {});
          child.stdin.end(stdinText);
        }
      } catch (error) {
        finish({
          ok: false,
          text: '',
          sessionId: nativeSessionId || null,
          error: error.message || `Failed to start ${bin}.`
        });
        return;
      }

      if (agentKey && child) {
        activeChildren.set(agentKey, {
          child,
          kill: () => { try { child.kill(); } catch {} },
          onCancel: () => finish({
            ok: false,
            cancelled: true,
            text: '',
            sessionId: nativeSessionId || null,
            error: `${bin} was cancelled.`
          })
        });
      }

      if (timeoutMs > 0) {
        timer = setTimeout(() => {
          try { child?.kill(); } catch {}
          finish({
            ok: false,
            text: '',
            sessionId: nativeSessionId || null,
            error: `${bin} timed out after ${timeoutMs}ms.`
          });
        }, timeoutMs);
      }

      let lineBuffer = '';
      let lastProgressText = '';
      const emitLine = rawLine => {
        if (typeof onProgress !== 'function') return;
        const trimmedLine = rawLine.trim();
        if (!trimmedLine.startsWith('{')) return;
        try {
          const obj = JSON.parse(trimmedLine);
          const progressText = extractProgressFromEvent(tool, obj);
          if (progressText && progressText !== lastProgressText) {
            lastProgressText = progressText;
            try { onProgress(progressText); } catch {}
          }
        } catch {}
      };
      child.stdout?.on('data', chunk => {
        const textChunk = String(chunk);
        stdout += textChunk;
        if (typeof onProgress === 'function') {
          lineBuffer += textChunk;
          const parts = lineBuffer.split(/\r?\n/);
          lineBuffer = parts.pop() || '';
          for (const line of parts) emitLine(line);
        }
      });
      child.stderr?.on('data', chunk => { stderr += String(chunk); });

      child.on('error', error => {
        finish({
          ok: false,
          text: '',
          sessionId: nativeSessionId || null,
          error: error.message || `Failed to execute ${bin}.`
        });
      });

      child.on('close', code => {
        const parsed = parseOutput(tool, stdout);
        const sessionId = parsed.sessionId || nativeSessionId || null;
        if (code === 0) {
          finish({
            ok: true,
            text: parsed.text || stdout.trim(),
            sessionId,
            ...readTurnMetadata(tool, stdout, parsed.text),
            error: null
          });
        } else {
          finish({
            ok: false,
            text: parsed.text || '',
            sessionId,
            error: (stderr && stderr.trim()) || parsed.text || `${bin} exited with code ${code}.`
          });
        }
      });
    });
  }

  function forkCodex(anchor) {
    const bin = spawnImpl === spawn && process.platform === 'win32' ? resolveWindowsBinary('codex') : 'codex';
    const isCmd = spawnImpl === spawn && process.platform === 'win32' && /\.(cmd|bat)$/i.test(bin);
    const child = spawnImpl(isCmd ? (process.env.ComSpec || 'cmd.exe') : bin,
      isCmd ? ['/d', '/s', '/c', `${quoteCmdArg(bin)} app-server`] : ['app-server'], {
        cwd: projectPath,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe']
      });
    return forkCodexThread(child, anchor);
  }

  function queueCodex({ nativeSessionId, text, timeoutMs = 15_000 } = {}) {
    return new Promise(resolve => {
      const sessionId = typeof nativeSessionId === 'string' && nativeSessionId.trim() ? nativeSessionId.trim() : '';
      const messageText = String(text ?? '').trim();
      if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(sessionId) || !messageText) {
        resolve({ ok: false, error: 'A Codex session UUID and message are required.' });
        return;
      }

      const rawBin = 'codex';
      const rawArgs = ['queue', '--thread', sessionId, '--message', messageText];
      const bin = spawnImpl === spawn && process.platform === 'win32' ? resolveWindowsBinary(rawBin) : rawBin;
      const isWinCmd = spawnImpl === spawn && process.platform === 'win32' && /\.(cmd|bat)$/i.test(bin);
      const childEnv = { ...process.env };
      delete childEnv.INEEDBETTERUI_MANAGED;
      let settled = false;
      let stdout = '';
      let stderr = '';
      let timer = null;
      let child = null;

      const finish = payload => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        resolve(payload);
      };

      try {
        if (isWinCmd) {
          const cmdLine = [quoteCmdArg(bin), ...rawArgs.map(quoteCmdArg)].join(' ');
          child = spawnImpl(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', cmdLine], {
            cwd: projectPath,
            env: childEnv,
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'pipe']
          });
        } else {
          child = spawnImpl(bin, rawArgs, {
            cwd: projectPath,
            env: childEnv,
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'pipe']
          });
        }
      } catch (error) {
        finish({ ok: false, error: error.message || 'Failed to start codex queue.' });
        return;
      }

      if (timeoutMs > 0) {
        timer = setTimeout(() => {
          try { child?.kill(); } catch {}
          finish({ ok: false, error: `codex queue timed out after ${timeoutMs}ms.` });
        }, timeoutMs);
      }

      child.stdout?.on('data', chunk => { stdout += String(chunk); });
      child.stderr?.on('data', chunk => { stderr += String(chunk); });
      child.on('error', error => {
        finish({ ok: false, error: error.message || 'Failed to execute codex queue.' });
      });
      child.on('close', code => {
        if (code === 0) {
          finish({ ok: true, error: null });
        } else {
          finish({
            ok: false,
            error: (stderr && stderr.trim()) || (stdout && stdout.trim()) || `codex queue exited with code ${code}.`
          });
        }
      });
    });
  }

  return {
    buildCommand,
    cancelActive,
    detectToolOptions,
    detectTools,
    forkCodex,
    parseOutput,
    prefetchToolOptions,
    queueCodex,
    runTurn
  };
}
