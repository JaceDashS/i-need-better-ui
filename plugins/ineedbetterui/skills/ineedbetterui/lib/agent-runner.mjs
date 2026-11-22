import { spawn, spawnSync } from 'node:child_process';

export const SUPPORTED_TOOLS = ['antigravity', 'claude', 'codex'];
const TOOL_PLACEHOLDER_MODELS = new Set(['antigravity', 'agy', 'claude', 'codex']);

const TOOL_BINARIES = {
  antigravity: 'agy',
  claude: 'claude',
  codex: 'codex'
};

export function buildCommand({ tool, prompt, nativeSessionId, model } = {}) {
  const normalizedTool = String(tool || '').trim().toLowerCase();
  const text = String(prompt ?? '');
  const sessionId = typeof nativeSessionId === 'string' && nativeSessionId.trim() ? nativeSessionId.trim() : '';
  const rawModel = typeof model === 'string' && model.trim() ? model.trim() : '';
  const modelName = rawModel && !TOOL_PLACEHOLDER_MODELS.has(rawModel.toLowerCase()) ? rawModel : '';

  if (normalizedTool === 'claude') {
    return [
      'claude',
      '-p',
      text,
      '--output-format',
      'json',
      '--permission-mode',
      'acceptEdits',
      ...(sessionId ? ['--resume', sessionId] : []),
      ...(modelName ? ['--model', modelName] : [])
    ];
  }

  if (normalizedTool === 'codex') {
    const base = sessionId
      ? ['codex', 'exec', 'resume', sessionId, text, '--json']
      : ['codex', 'exec', text, '--json'];
    return [...base, ...(modelName ? ['-m', modelName] : [])];
  }

  if (normalizedTool === 'antigravity') {
    return [
      'agy',
      '-p',
      text,
      '--output-format',
      'json',
      '--mode',
      'accept-edits',
      ...(sessionId ? ['--conversation', sessionId] : []),
      ...(modelName ? ['--model', modelName] : [])
    ];
  }

  throw new Error(`Unsupported tool "${tool}". Choose antigravity, claude, or codex.`);
}

function extractFieldsFromObject(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { text: '', sessionId: null };
  const sessionId = [
    obj.session_id,
    obj.sessionId,
    obj.conversationId,
    obj.conversation_id,
    obj.thread_id,
    obj.threadId
  ].find(val => typeof val === 'string' && val.trim()) || null;

  let text = '';
  if (typeof obj.result === 'string') text = obj.result;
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
        if (obj.type === 'result' && extracted.text) resultText = extracted.text;
        else if (extracted.text) lastText = extracted.text;
      }
    } catch {}
  }

  if (parsedAnyJson) {
    return { text: resultText || lastText, sessionId };
  }

  return { text: trimmed, sessionId: null };
}

function defaultWhich(binary) {
  const checker = process.platform === 'win32' ? 'where' : 'which';
  const res = spawnSync(checker, [binary], { stdio: 'ignore', windowsHide: true });
  return res.status === 0;
}

export function createAgentRunner({ projectPath = process.cwd(), spawnImpl = spawn, whichImpl = defaultWhich } = {}) {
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

  function runTurn({ tool, prompt, nativeSessionId, model, timeoutMs = 120_000 } = {}) {
    return new Promise(resolve => {
      let command;
      try {
        command = buildCommand({ tool, prompt, nativeSessionId, model });
      } catch (error) {
        resolve({ ok: false, text: '', sessionId: nativeSessionId || null, error: error.message });
        return;
      }

      const [bin, ...args] = command;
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
        child = spawnImpl(bin, args, {
          cwd: projectPath,
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe']
        });
      } catch (error) {
        finish({
          ok: false,
          text: '',
          sessionId: nativeSessionId || null,
          error: error.message || `Failed to start ${bin}.`
        });
        return;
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

      child.stdout?.on('data', chunk => { stdout += String(chunk); });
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

  return {
    buildCommand,
    detectTools,
    parseOutput,
    runTurn
  };
}
