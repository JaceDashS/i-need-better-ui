import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const MAX_VIEW_BYTES = 1024 * 1024;
const LINK_PATTERN = /\]\(file:([^)\s#]+)(?:#L\d+)?\)/g;
// Characters cmd.exe would read as syntax; a path holding one is not handed to it.
const UNSAFE_FOR_CMD = /["%^&|<>!\r\n]/;

export function normalizeLinkPath(value) {
  let decoded;
  try { decoded = decodeURIComponent(String(value || '')); } catch { return null; }
  const normal = path.posix.normalize(decoded.replace(/\\/g, '/')).replace(/^\.\//, '');
  if (!normal || normal === '.' || normal.startsWith('../') || normal === '..' || path.posix.isAbsolute(normal) || /^[A-Za-z]:/.test(normal)) return null;
  return normal;
}

// Links to project files: an agent writes [label](file:src/app.js#L42) and the
// page opens that file in the editor, or shows it when no editor can. Only a
// file some recorded entry links to can be opened or read, so the page never
// becomes a way to browse the project.
export function createLocalFileRoutes({ projectPath, runtime, isLoopbackRequest, readJson, jsonResponse, errorResponse, env = process.env }) {
  let editorFound;

  function linkedPaths() {
    const linked = new Set();
    for (const entry of runtime().current.entries) {
      for (const match of String(entry.body || '').matchAll(LINK_PATTERN)) {
        const normal = normalizeLinkPath(match[1]);
        if (normal) linked.add(normal);
      }
    }
    return linked;
  }

  function resolveLinked(value) {
    const normal = normalizeLinkPath(value);
    if (!normal) throw new Error('path must be a path inside the project, as written in the file: link.');
    if (!linkedPaths().has(normal)) throw Object.assign(new Error('No recorded entry links to this file, so it cannot be opened from the page.'), { status: 404 });
    const absolute = path.resolve(projectPath, normal);
    let real;
    try { real = fs.realpathSync.native(absolute); } catch { throw Object.assign(new Error(`${normal} does not exist in the project any more.`), { status: 404 }); }
    const inside = path.relative(projectPath, real);
    if (!inside || inside.startsWith('..') || path.isAbsolute(inside)) throw new Error('path must stay inside the project.');
    if (!fs.statSync(real).isFile()) throw new Error(`${normal} is not a file.`);
    return { normal, real };
  }

  // The editor command, VS Code's "code" unless INEEDBETTERUI_EDITOR names
  // another that takes -g file:line, or "none" for no editor at all.
  function editorCommand() {
    const chosen = (env.INEEDBETTERUI_EDITOR || 'code').trim();
    if (!chosen || chosen === 'none') return null;
    if (editorFound === undefined) {
      try {
        execFileSync(process.platform === 'win32' ? 'where' : 'which', [chosen], { stdio: 'ignore' });
        editorFound = chosen;
      } catch {
        editorFound = null;
      }
    }
    return editorFound;
  }

  function openInEditor(real, line) {
    const editor = editorCommand();
    if (!editor) return 'No editor was found on this computer.';
    const target = line ? `${real}:${line}` : real;
    if (process.platform === 'win32') {
      if (UNSAFE_FOR_CMD.test(target) || UNSAFE_FOR_CMD.test(editor)) return 'This path cannot be passed to the editor safely.';
      spawn('cmd.exe', ['/d', '/s', '/c', `"${editor} -g "${target}""`], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true, windowsHide: true }).unref();
    } else {
      spawn(editor, ['-g', target], { detached: true, stdio: 'ignore' }).unref();
    }
    return null;
  }

  return async function handleLocalFileRoutes(req, res, url) {
    if (req.method === 'POST' && url.pathname === '/api/local/open') {
      try {
        if (!res.fromPage || !isLoopbackRequest(req)) throw new Error('Only the page on this computer opens files in the editor.');
        const body = await readJson(req);
        const { real } = resolveLinked(body.path);
        const line = Number.isInteger(body.line) && body.line > 0 ? body.line : null;
        const problem = openInEditor(real, line);
        jsonResponse(res, 200, problem ? { ok: true, opened: false, reason: problem } : { ok: true, opened: true });
      } catch (error) {
        errorResponse(res, error.status || 400, error.message);
      }
      return true;
    }
    if (req.method === 'GET' && url.pathname === '/api/local') {
      try {
        const { normal, real } = resolveLinked(url.searchParams.get('path'));
        const size = fs.statSync(real).size;
        if (size > MAX_VIEW_BYTES) throw new Error(`${normal} is too large to show here (${size} bytes); attach it instead.`);
        const bytes = fs.readFileSync(real);
        if (bytes.subarray(0, 8192).includes(0)) throw new Error(`${normal} is not a text file; attach it instead.`);
        jsonResponse(res, 200, { ok: true, path: normal, size, content: bytes.toString('utf8') });
      } catch (error) {
        errorResponse(res, error.status || 400, error.message);
      }
      return true;
    }
    return false;
  };
}
