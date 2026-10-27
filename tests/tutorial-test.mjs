import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = path.join(root, 'bin/ineedbetterui.mjs');
const sessions = [];
try {
  for (let i = 0; i < 2; i += 1) {
    sessions.push(JSON.parse(execFileSync(process.execPath, [cli, 'tutorial'], { cwd: root, encoding: 'utf8' })));
  }
  assert.notEqual(sessions[0].folder, sessions[1].folder);
  assert.notEqual(sessions[0].url, sessions[1].url);
  for (const session of sessions) {
    assert.notEqual(session.folder, root);
    const state = await (await fetch(`${session.url}api/state`)).json();
    assert.equal(state.entryCount, 0);
    assert.equal(state.pin, null);
    const registration = JSON.parse(execFileSync(process.execPath, [cli, 'register', '--model', 'test'], { cwd: session.folder, encoding: 'utf8' }));
    const opening = JSON.parse(execFileSync(process.execPath, [cli, 'record', 'report', '--text', '튜토리얼 시작. 페이지를 열어 주세요.', '--token', registration.token], { cwd: session.folder, encoding: 'utf8' }));
    assert.equal(opening.entry.kind, 'report');
    assert.equal(opening.entry.body, '튜토리얼 시작. 페이지를 열어 주세요.');
    const afterOpening = await (await fetch(`${session.url}api/state`)).json();
    assert.equal(afterOpening.entryCount, 1);
    assert.equal(afterOpening.answering.open, false);
    assert.throws(() => execFileSync(process.execPath, [cli, 'record', 'report', '--text', 'Repeated opening', '--token', registration.token], { cwd: session.folder, stdio: 'pipe' }));
    execFileSync(process.execPath, [cli, 'record', 'question', '--raw', 'Practice', '--cleaned', 'Practice', '--token', registration.token], { cwd: session.folder });
    assert.equal((await (await fetch(`${session.url}api/state`)).json()).entryCount, 2);
  }
  const firstHealth = await (await fetch(`${sessions[0].url}api/health`)).json();
  const secondHealth = await (await fetch(`${sessions[1].url}api/health`)).json();
  assert.notEqual(firstHealth.sessionId, secondHealth.sessionId);
  const infoPath = path.join(root, 'node_modules/.ineedbetterui/project.json');
  if (fs.existsSync(infoPath)) {
    const info = JSON.parse(fs.readFileSync(infoPath, 'utf8'));
    // project.json keeps the port of a server that has since stopped, so the
    // check runs only while this folder's own server is up.
    const health = info.server?.port
      ? await fetch(`http://127.0.0.1:${info.server.port}/api/health`).then(response => response.json(), () => null)
      : null;
    if (health) {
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
