import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const launcher = path.join(root, 'plugins/ineedbetterui/skills/ineedbetterui-tutorial/tutorial.mjs');
const cli = path.join(root, 'bin/ineedbetterui.mjs');
const sessions = [];
try {
  for (let i = 0; i < 2; i += 1) {
    sessions.push(JSON.parse(execFileSync(process.execPath, [launcher], { cwd: root, encoding: 'utf8' })));
  }
  assert.notEqual(sessions[0].folder, sessions[1].folder);
  assert.notEqual(sessions[0].url, sessions[1].url);
  for (const session of sessions) {
    assert.notEqual(session.folder, root);
    const state = await (await fetch(`${session.url}api/state`)).json();
    assert.equal(state.entryCount, 0);
    assert.equal(state.pin, null);
    const registration = JSON.parse(execFileSync(process.execPath, [cli, 'register', '--model', 'test'], { cwd: session.folder, encoding: 'utf8' }));
    execFileSync(process.execPath, [cli, 'record', 'question', '--raw', 'Practice', '--cleaned', 'Practice', '--token', registration.token], { cwd: session.folder });
    assert.equal((await (await fetch(`${session.url}api/state`)).json()).entryCount, 1);
  }
  const firstHealth = await (await fetch(`${sessions[0].url}api/health`)).json();
  const secondHealth = await (await fetch(`${sessions[1].url}api/health`)).json();
  assert.notEqual(firstHealth.sessionId, secondHealth.sessionId);
  const infoPath = path.join(root, 'node_modules/.ineedbetterui/project.json');
  if (fs.existsSync(infoPath)) {
    const info = JSON.parse(fs.readFileSync(infoPath, 'utf8'));
    if (info.server?.port) {
      const health = await (await fetch(`http://127.0.0.1:${info.server.port}/api/health`)).json();
      assert.equal(health.sessionId, info.sessionId);
      assert.ok(sessions.every(session => session.url !== `http://127.0.0.1:${info.server.port}/`));
    }
  }
  console.log('PASS independent tutorial folders, ports, registrations and transcripts; project server remains available');
} finally {
  for (const session of sessions) {
    execFileSync(process.execPath, [cli, 'stop'], { cwd: session.folder, stdio: 'ignore' });
  }
}
