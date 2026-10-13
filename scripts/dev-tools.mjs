// Development tools for a source checkout. The core server loads this file only
// when it exists next to the skill, which is never the case in the npm package.
//
// Mode switch: a button on the right edge of the page restarts the server for
// this project as the plain core (local) or through the broadcast package with
// LAN sharing off, on the same port, so both versions can be compared.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MODES = {
  local: [path.join(root, 'bin', 'ineedbetterui.mjs')],
  broadcast: [path.join(root, 'packages', 'broadcast', 'ineedbetterui.mjs'), '--core', root]
};
const WAIT_PID = 'INEEDBETTERUI_DEV_WAIT_PID';
const PORT = 'INEEDBETTERUI_DEV_PORT';
const WAIT_MS = 10_000;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

export function createDevTools({ mode }) {
  // A server started by the switch takes over its predecessor's port. Both
  // values are dropped from the environment so later restarts start fresh.
  const waitPid = Number(process.env[WAIT_PID]) || null;
  const preferredPort = Number(process.env[PORT]) || null;
  delete process.env[WAIT_PID];
  delete process.env[PORT];

  async function beforeStart() {
    if (!waitPid) return;
    const until = Date.now() + WAIT_MS;
    while (alive(waitPid) && Date.now() < until) await sleep(50);
  }

  async function handleApi(req, res, url, { fromPage, isLoopback, port, readJson, jsonResponse, errorResponse }) {
    if (url.pathname !== '/api/dev/mode') return false;
    const refuse = (status, message) => { errorResponse(res, status, message); return true; };
    if (req.method !== 'POST') return refuse(405, 'Use POST.');
    if (!fromPage || !isLoopback) return refuse(403, 'Only the page on this computer can switch the development server.');
    let target;
    try {
      target = (await readJson(req)).mode;
    } catch (error) {
      return refuse(400, error.message);
    }
    if (!Object.hasOwn(MODES, target)) return refuse(400, 'mode must be "local" or "broadcast".');
    if (target === mode) {
      jsonResponse(res, 200, { ok: true, written: false, switching: false, mode });
      return true;
    }
    const child = spawn(process.execPath, MODES[target], {
      cwd: process.cwd(),
      env: { ...process.env, [WAIT_PID]: String(process.pid), [PORT]: String(port) },
      detached: true,
      stdio: ['ignore', 'inherit', 'inherit'],
      windowsHide: true
    });
    child.unref();
    res.on('finish', () => setTimeout(() => process.exit(0), 100));
    jsonResponse(res, 202, { ok: true, written: false, switching: true, mode: target });
    return true;
  }

  const ui = {
    css: `.dev-mode-switch{position:fixed;top:50%;right:0;z-index:60;display:flex;flex-direction:column;gap:4px;padding:6px 5px;transform:translateY(-50%);background:var(--card);border:1px solid var(--line);border-right:0;border-radius:8px 0 0 8px;box-shadow:0 2px 10px var(--shadow-2);font-size:11px}
.dev-mode-switch .dev-mode-tag{color:var(--muted);font-weight:700;letter-spacing:.06em;text-align:center}
.dev-mode-switch button{padding:4px 7px;font-size:11px;color:var(--muted);background:transparent;border:1px solid transparent;border-radius:6px;cursor:pointer}
.dev-mode-switch button:hover:not(:disabled){color:var(--fg);border-color:var(--line)}
.dev-mode-switch button[aria-pressed="true"]{color:var(--card);background:var(--accent);border-color:var(--accent);cursor:default}
.dev-mode-switch button:disabled:not([aria-pressed="true"]){opacity:.5;cursor:wait}
.dev-mode-switch .dev-mode-status{max-width:70px;color:var(--muted);text-align:center;overflow-wrap:anywhere}`,
    script: `(() => {
  const current = ${JSON.stringify(mode)};
  const box = document.createElement('div');
  box.className = 'dev-mode-switch';
  box.setAttribute('role', 'group');
  box.setAttribute('aria-label', 'Development server version');
  const tag = document.createElement('span');
  tag.className = 'dev-mode-tag';
  tag.textContent = 'DEV';
  const status = document.createElement('span');
  status.className = 'dev-mode-status';
  status.setAttribute('role', 'status');
  const buttons = [['local', 'Local', 'Core only: settings show how to install broadcast'], ['broadcast', 'Broadcast', 'Broadcast package with LAN sharing off']].map(([mode, label, title]) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.title = title;
    button.setAttribute('aria-pressed', String(mode === current));
    button.addEventListener('click', () => { if (mode !== current) switchTo(mode); });
    return button;
  });
  box.append(tag, ...buttons, status);
  document.body.append(box);
  async function switchTo(mode) {
    buttons.forEach(button => { button.disabled = true; });
    status.textContent = 'Restarting…';
    try {
      const response = await fetch('/api/dev/mode', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Ineedbetterui-Agent': 'user' }, body: JSON.stringify({ mode }) });
      const data = await response.json();
      if (!response.ok || data.ok === false) throw new Error(data.error || 'Switch refused.');
      for (let attempt = 0; attempt < 75; attempt += 1) {
        await new Promise(resolve => setTimeout(resolve, 200));
        try {
          const health = await (await fetch('/api/health', { cache: 'no-store' })).json();
          if (health.mode === mode) { location.reload(); return; }
        } catch {}
      }
      throw new Error('The server did not come back. Check the server log.');
    } catch (error) {
      status.textContent = error.message;
      buttons.forEach(button => { button.disabled = false; });
    }
  }
})();`
  };

  return { beforeStart, handleApi, preferredPort, ui };
}
