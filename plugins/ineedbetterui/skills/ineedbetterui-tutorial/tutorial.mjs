#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { pathToFileURL } from 'node:url';

const skillFolder = path.dirname(fileURLToPath(import.meta.url));
let coreRoot;
try { coreRoot = JSON.parse(fs.readFileSync(path.join(skillFolder, '.ineedbetterui-install.json'), 'utf8')).coreRoot; } catch {}
const productServer = coreRoot ? path.join(coreRoot, 'plugins/ineedbetterui/skills/ineedbetterui/ineedbetterui.mjs') : path.resolve(skillFolder, '../ineedbetterui/ineedbetterui.mjs');
const { startProjectServer } = await import(pathToFileURL(productServer).href);

const script = fileURLToPath(import.meta.url);
if (process.argv[2] === '--serve') {
  await startProjectServer({ tutorial: true });
} else {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ineedbetterui-tutorial-'));
  fs.writeFileSync(path.join(folder, 'tutorial.private.json'), JSON.stringify({ purpose: 'tutorial', createdAt: new Date().toISOString() }));
  const log = fs.openSync(path.join(folder, 'server.private.log'), 'a');
  const child = spawn(process.execPath, [script, '--serve'], {
    cwd: folder, detached: true, windowsHide: true, stdio: ['ignore', log, log]
  });
  fs.closeSync(log);
  child.unref();
  let startupError;
  child.on('error', error => { startupError = error; });
  const infoPath = path.join(folder, 'node_modules', '.ineedbetterui', 'project.json');
  let ready = false;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (startupError) throw startupError;
    try {
      const info = JSON.parse(fs.readFileSync(infoPath, 'utf8'));
      const url = `http://127.0.0.1:${info.server.port}/`;
      const response = await fetch(`${url}api/health`, { signal: AbortSignal.timeout(600) });
      const health = await response.json();
      if (response.ok && health.sessionId === info.sessionId) {
        console.log(JSON.stringify({ ok: true, purpose: 'tutorial', folder, url, pid: info.server.pid }));
        ready = true;
        break;
      }
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  if (!ready) {
    try { child.kill(); } catch {}
    throw new Error(`Tutorial startup failed. See ${path.join(folder, 'server.private.log')}`);
  }
}
