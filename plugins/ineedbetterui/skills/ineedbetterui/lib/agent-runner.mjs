import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const SUPPORTED_TOOLS = ['antigravity', 'claude', 'codex'];
export const ALLOWED_EFFORTS = new Set(['', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']);
const TOOL_PLACEHOLDER_MODELS = new Set(['antigravity', 'agy', 'claude', 'codex']);

const TOOL_BINARIES = {
  antigravity: 'agy',
  claude: 'claude',
  codex: 'codex'
};

export function buildCommand({ tool, prompt, nativeSessionId, model, effort } = {}) {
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
const DEFAULT_AGY_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const DEFAULT_CLAUDE_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const DEFAULT_CODEX_EFFORTS = ['low', 'medium', 'high', 'xhigh'];

function detectAntigravityOptions() {
  const fallbackModels = [
    { id: '', label: 'Default (latest)', efforts: DEFAULT_AGY_EFFORTS, defaultEffort: 'medium' }
  ];
  try {
    const bin = process.platform === 'win32' ? resolveWindowsBinary('agy') : 'agy';
    const isWinCmd = process.platform === 'win32' && /\.(cmd|bat)$/i.test(bin);
    const res = isWinCmd
      ? spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `${quoteCmdArg(bin)} models`], {
        encoding: 'utf8',
        timeout: 3000,
        windowsHide: true
      })
      : spawnSync(bin, ['models'], {
        encoding: 'utf8',
        timeout: 3000,
        windowsHide: true
      });
    if (res.status === 0 && typeof res.stdout === 'string' && res.stdout.trim()) {
      const models = [];
      for (const rawLine of res.stdout.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        const tabIdx = line.indexOf('\t');
        const id = (tabIdx >= 0 ? line.slice(0, tabIdx) : line).trim();
        const label = (tabIdx >= 0 ? line.slice(tabIdx + 1) : line).trim() || id;
        if (!id) continue;
        models.push({
          id,
          label,
          efforts: DEFAULT_AGY_EFFORTS,
          defaultEffort: 'medium'
        });
      }
      if (models.length > 0) {
        return {
          models,
          defaultModel: models[0].id,
          defaultEffort: models[0].defaultEffort
        };
      }
    }
  } catch {}
  return {
    models: fallbackModels,
    defaultModel: fallbackModels[0].id,
    defaultEffort: fallbackModels[0].defaultEffort
  };
}

function detectCodexOptions() {
  const fallbackModels = [
    { id: '', label: 'Default (latest)', efforts: DEFAULT_CODEX_EFFORTS, defaultEffort: 'medium' }
  ];
  try {
    const codexHome = process.env.CODEX_HOME && process.env.CODEX_HOME.trim()
      ? process.env.CODEX_HOME.trim()
      : join(homedir(), '.codex');
    const raw = readFileSync(join(codexHome, 'models_cache.json'), 'utf8');
    const parsed = JSON.parse(raw);
    const list = Array.isArray(parsed?.models) ? parsed.models : [];
    const models = list
      .filter(m => m && typeof m.slug === 'string' && m.slug.trim() && m.visibility !== 'hide')
      .map(m => {
        const efforts = Array.isArray(m.supported_reasoning_levels)
          ? m.supported_reasoning_levels.map(r => (typeof r === 'string' ? r : r?.effort)).filter(Boolean)
          : [];
        const effectiveEfforts = efforts.length > 0 ? efforts : DEFAULT_CODEX_EFFORTS;
        const defaultEffort = typeof m.default_reasoning_level === 'string' && m.default_reasoning_level.trim()
          ? m.default_reasoning_level.trim()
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
        models,
        defaultModel: models[0].id,
        defaultEffort: models[0].defaultEffort
      };
    }
  } catch {}
  return {
    models: fallbackModels,
    defaultModel: fallbackModels[0].id,
    defaultEffort: fallbackModels[0].defaultEffort
  };
}

function detectClaudeOptions() {
  let configuredModel = '';
  try {
    const raw = readFileSync(join(homedir(), '.claude', 'settings.json'), 'utf8');
    const parsed = JSON.parse(raw);
    if (typeof parsed?.model === 'string' && parsed.model.trim()) {
      configuredModel = parsed.model.trim();
    }
  } catch {}
  const baseAliases = [
    { id: '', label: 'Default (latest)', efforts: DEFAULT_CLAUDE_EFFORTS, defaultEffort: 'medium' },
    { id: 'sonnet', label: 'sonnet', efforts: DEFAULT_CLAUDE_EFFORTS, defaultEffort: 'medium' },
    { id: 'opus', label: 'opus', efforts: DEFAULT_CLAUDE_EFFORTS, defaultEffort: 'medium' },
    { id: 'haiku', label: 'haiku', efforts: DEFAULT_CLAUDE_EFFORTS, defaultEffort: 'medium' }
  ];
  const models = configuredModel && !baseAliases.some(m => m.id === configuredModel)
    ? [
      { id: configuredModel, label: configuredModel, efforts: DEFAULT_CLAUDE_EFFORTS, defaultEffort: 'medium' },
      ...baseAliases
    ]
    : baseAliases;
  return {
    models,
    defaultModel: configuredModel || models[0].id,
    defaultEffort: 'medium'
  };
}

export function defaultDetectToolOptions() {
  return {
    antigravity: detectAntigravityOptions(),
    claude: detectClaudeOptions(),
    codex: detectCodexOptions()
  };
}

export function createAgentRunner({
  projectPath = process.cwd(),
  spawnImpl = spawn,
  whichImpl = defaultWhich,
  detectToolOptionsImpl = null
} = {}) {
  const activeChildren = new Map();
  let cachedToolOptions = null;
  let cachedToolOptionsAt = 0;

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

  function detectToolOptions() {
    if (typeof detectToolOptionsImpl === 'function') {
      return detectToolOptionsImpl();
    }
    const now = Date.now();
    if (cachedToolOptions && now - cachedToolOptionsAt < TOOL_OPTIONS_CACHE_TTL_MS) {
      return cachedToolOptions;
    }
    cachedToolOptions = defaultDetectToolOptions();
    cachedToolOptionsAt = now;
    return cachedToolOptions;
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

  function runTurn({ tool, prompt, nativeSessionId, model, effort, timeoutMs = DEFAULT_TURN_TIMEOUT_MS, agentKey = null, onProgress = null } = {}) {
    return new Promise(resolve => {
      let command;
      try {
        command = buildCommand({ tool, prompt, nativeSessionId, model, effort });
      } catch (error) {
        resolve({ ok: false, text: '', sessionId: nativeSessionId || null, error: error.message });
        return;
      }

      const [rawBin, ...rawArgs] = command;
      const bin = spawnImpl === spawn && process.platform === 'win32' ? resolveWindowsBinary(rawBin) : rawBin;
      const isWinCmd = spawnImpl === spawn && process.platform === 'win32' && /\.(cmd|bat)$/i.test(bin);
      const childEnv = { ...process.env, INEEDBETTERUI_MANAGED: '1' };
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
        if (isWinCmd) {
          const normalizedTool = String(tool || '').trim().toLowerCase();
          const cmdArgs = rawArgs.slice();
          let stdinText = null;
          if (normalizedTool === 'codex') {
            const promptText = String(prompt ?? '');
            const idx = cmdArgs.indexOf(promptText);
            if (idx >= 0) {
              cmdArgs[idx] = '-';
              stdinText = promptText;
            }
          }
          const cmdLine = [quoteCmdArg(bin), ...cmdArgs.map(quoteCmdArg)].join(' ');
          child = spawnImpl(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', cmdLine], {
            cwd: projectPath,
            env: childEnv,
            windowsHide: true,
            stdio: [stdinText !== null ? 'pipe' : 'ignore', 'pipe', 'pipe']
          });
          if (stdinText !== null && child.stdin) {
            child.stdin.end(stdinText);
          }
        } else {
          child = spawnImpl(bin, rawArgs, {
            cwd: projectPath,
            env: childEnv,
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'pipe']
          });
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

  function queueCodex({ nativeSessionId, text, timeoutMs = 15_000 } = {}) {
    return new Promise(resolve => {
      const sessionId = typeof nativeSessionId === 'string' && nativeSessionId.trim() ? nativeSessionId.trim() : '';
      const messageText = String(text ?? '').trim();
      if (!sessionId || !messageText) {
        resolve({ ok: false, error: 'nativeSessionId and text are required to queue a Codex turn.' });
        return;
      }

      const rawBin = 'codex';
      const rawArgs = ['queue', '--thread', sessionId, '--message', messageText, '--resume'];
      const bin = spawnImpl === spawn && process.platform === 'win32' ? resolveWindowsBinary(rawBin) : rawBin;
      const isWinCmd = spawnImpl === spawn && process.platform === 'win32' && /\.(cmd|bat)$/i.test(bin);
      const childEnv = { ...process.env, INEEDBETTERUI_MANAGED: '1' };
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
    parseOutput,
    queueCodex,
    runTurn
  };
}
