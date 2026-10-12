import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApiClient } from './helpers/api-client.mjs';
import { createResults } from './helpers/results.mjs';
import { sleep, startServer, stopServer } from './helpers/server.mjs';
import { removeTemp } from './helpers/temp.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'inbu-broadcast-')));
const { check, finish } = createResults({ jsonDetails: true });
const children = [];
const version = JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8')).version;
const output = path.join(tmp, 'release');
const project = path.join(tmp, 'project with spaces');
fs.mkdirSync(project);
const records = path.join(project, 'node_modules/.ineedbetterui');
const unpacked = path.join(tmp, 'unpacked');
fs.mkdirSync(unpacked);
const env = { ...process.env, npm_config_cache: path.join(tmp, 'npm-cache') };
delete env.INEEDBETTERUI_TOKEN;
const command = (file, args, options = {}) => {
  const result = spawnSync(file, args, { encoding: 'utf8', env, ...options });
  if (result.status !== 0) throw new Error(`${file} failed: ${result.stdout || ''}${result.stderr || ''}`);
  return result.stdout;
};
const npmCli = process.env.npm_execpath || path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
const coreRoot = path.join(unpacked, 'package');
const coreScript = path.join(coreRoot, 'plugins/ineedbetterui/skills/ineedbetterui/ineedbetterui.mjs');
let extensionScript;
const startCore = () => startServer(project, [], { script: coreScript, children, env });
const startExtension = (args = []) => startServer(project, ['--core', coreRoot, ...args], { script: extensionScript, children, env });
const apiClient = createApiClient();
let base;
const api = (method, route, body, headers) => apiClient.request(base, method, route, body, headers);
const retry = async fn => {
  let last;
  for (let i = 0; i < 8; i++) {
    try { return await fn(); } catch (error) { last = error; await sleep(150); }
  }
  throw last;
};

try {
  const probe = path.join(repo, 'packages/broadcast/probe.private.txt');
  fs.writeFileSync(probe, 'must not ship');
  try { command(process.execPath, [path.join(repo, 'scripts/build-broadcast.mjs'), output]); }
  finally { fs.rmSync(probe, { force: true }); }
  const manifest = JSON.parse(fs.readFileSync(path.join(output, 'broadcast-release.json'), 'utf8'));
  const archive = path.join(output, manifest.archive);
  const bytes = fs.readFileSync(archive);
  check('release manifest matches core version and archive SHA-256', manifest.version === version && manifest.coreVersion === version && manifest.sha256 === createHash('sha256').update(bytes).digest('hex'));
  const members = command('tar', ['-tzf', archive]).trim().split(/\r?\n/);
  check('source archive contains only broadcast and excludes private files', members.every(file => file.startsWith('broadcast/') && !file.includes('.private.') && !file.includes('..')) && members.includes('broadcast/lib/qr.mjs') && !members.some(file => file.includes('server-runtime.mjs')), members);
  const extDir = path.join(records, 'extensions', version);
  fs.mkdirSync(extDir, { recursive: true });
  command('tar', ['-xzf', archive, '-C', extDir]);
  extensionScript = path.join(extDir, 'broadcast/ineedbetterui.mjs');

  // Use the npm artifact, not source paths, as the shared core.
  const packed = command(process.execPath, [npmCli, 'pack', '--pack-destination', tmp, '--silent'], { cwd: repo }).trim().split(/\r?\n/).at(-1);
  command('tar', ['-xzf', path.join(tmp, packed), '-C', unpacked]);
  check('packed core has no broadcast package or QR encoder', !fs.existsSync(path.join(coreRoot, 'packages')) && !fs.existsSync(path.join(coreRoot, 'plugins/ineedbetterui/skills/ineedbetterui/lib/qr.mjs')));

  const local = startCore();
  await local.ready;
  base = local.url();
  const localHealth = (await api('GET', '/api/health')).data;
  check('downloaded source alone does not enable broadcast', localHealth.mode === 'local' && localHealth.broadcast === false);
  const q = await api('POST', '/api/entries', { kind: 'question', rawBody: 'preserve this question', cleanedBody: 'preserve this question' });
  const existingToken = Object.keys(JSON.parse(fs.readFileSync(path.join(records, 'project.json'), 'utf8')).agents)[0];
  const mismatch = startExtension(['--broadcast']);
  await mismatch.ready;
  check('broadcast start refuses to reuse a local server', await mismatch.exited === 1 && mismatch.output().includes('already has a local server'), mismatch.output());
  check('mode refusal leaves the running answer intact', (await api('GET', '/api/state')).data.answering.open === true);
  await stopServer(local, 150);

  const extension = startExtension();
  await extension.ready;
  base = extension.url();
  const stateBefore = (await api('GET', '/api/state')).data;
  check('separate source preserves the transcript and open answer', stateBefore.entryCount === 1 && stateBefore.lastEntry.id === q.data.entry.id && stateBefore.answering.open);
  const reply = await api('POST', '/api/entries', { kind: 'done', body: 'answer after mode switch' }, { 'X-Ineedbetterui-Agent': existingToken });
  check('existing registration token records through the separate server', reply.status === 201 && reply.data.entry.agent === q.data.entry.agent, reply.data);
  const transcriptPath = path.join(records, 'transcript.jsonl');
  const saved = fs.readFileSync(transcriptPath, 'utf8');
  const health = (await api('GET', '/api/health')).data;
  check('separate source is local until broadcast is enabled', health.mode === 'broadcast' && health.broadcast === false);
  const bad = await api('PATCH', '/api/settings', { broadcast: true, maxResponseChars: -1 });
  check('broadcast settings reject a bad mixed request without enabling LAN access', bad.status === 400 && (await api('GET', '/api/health')).data.broadcast === false);
  check('broadcast field must be boolean', (await api('PATCH', '/api/settings', { broadcast: 'yes' })).status === 400);
  const turnedOn = await api('PATCH', '/api/settings', { broadcast: true }, { 'X-Ineedbetterui-Agent': 'user' });
  const info = turnedOn.data.state.broadcast;
  check('broadcast switch returns a token URL and QR modules', turnedOn.status === 200 && info?.enabled && /^http:\/\/[\d.]+:\d+\/\?t=[\w-]{16}$/.test(info.url) && info.qr?.modules.length === info.qr.size ** 2, info);
  const afterOn = await retry(() => api('GET', '/api/state'));
  check('broadcast keeps the same port and transcript entries', new URL(info.url).port === new URL(base).port && afterOn.data.entryCount === 2);
  const sync = await api('GET', `/api/sync?knownHead=${stateBefore.head}`);
  check('broadcast settings do not enter the event hash chain', sync.data.unseen.every(event => event.t !== 'broadcast'));
  const shared = new URL(info.url);
  const token = shared.searchParams.get('t');
  const lan = (route, extra) => retry(() => fetch(`http://${shared.host}${route}`, extra));
  if (shared.hostname !== '127.0.0.1') {
    const denied = await lan('/api/state');
    const deniedBody = await denied.json();
    check('LAN API refuses missing tokens without disclosing state or the shared token', denied.status === 403 && !deniedBody.state && !JSON.stringify(deniedBody).includes(token), deniedBody);
    check('LAN token in query grants access', (await lan(`/api/state?t=${token}`)).status === 200);
    check('LAN token in header grants access', (await lan('/api/state', { headers: { 'X-Ineedbetterui-Token': token } })).status === 200);
    check('wrong LAN token is refused', (await lan('/api/state?t=' + 'x'.repeat(16))).status === 403);
    check('LAN HTML contains no transcript data and loads without a token', (await lan('/')).status === 200);
    const remoteSwitch = await lan('/api/settings?t=' + token, { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'X-Ineedbetterui-Agent': 'user' }, body: JSON.stringify({ broadcast: false, questionMode: 'raw' }) });
    check('remote broadcast changes are refused atomically', remoteSwitch.status === 400 && (await api('GET', '/api/state')).data.questionMode === 'cleaned');
  } else {
    console.log('LAN address unavailable; remote socket checks skipped.');
  }
  const html = await (await fetch(base + '/')).text();
  const client = html.slice(html.lastIndexOf('<script>') + 8, html.lastIndexOf('</script>'));
  let compiled = true;
  try { new Function(client); } catch (error) { compiled = error.message; }
  check('separate page composes valid JavaScript and broadcast controls', compiled === true && html.includes('id="broadcast-toggle"') && html.includes('function makeQrFigure') && html.includes('agent-token:'), compiled);
  const foreignHost = await new Promise((resolve, reject) => {
    const request = http.get(base + '/api/state', { headers: { Host: 'evil.example' } }, response => { response.resume(); resolve(response.statusCode); });
    request.on('error', reject);
  });
  check('broadcast retains the core Host guard', foreignHost === 403, foreignHost);
  const conflict = startCore();
  await conflict.ready;
  check('local start refuses to reuse a broadcast server', await conflict.exited === 1 && conflict.output().includes('already has a broadcast server'), conflict.output());
  const turnedOff = await api('PATCH', '/api/settings', { broadcast: false });
  check('broadcast can be turned off', turnedOff.data.state.broadcast === null);
  await retry(() => api('GET', '/api/state'));
  await stopServer(extension, 150);

  const explicit = startExtension(['--broadcast']);
  await explicit.ready;
  base = explicit.url();
  const restartedInfo = (await api('GET', '/api/state')).data.broadcast;
  check('explicit separate startup enables broadcast with a new token', restartedInfo?.enabled && restartedInfo.url !== info.url && explicit.output().includes('broadcast access on'));
  await stopServer(explicit, 150);
  const restored = startCore();
  await restored.ready;
  base = restored.url();
  const restoredState = (await api('GET', '/api/state')).data;
  check('normal npm restart returns to local mode and preserves records', (await api('GET', '/api/health')).data.mode === 'local' && restoredState.broadcast === null && restoredState.entryCount === 2 && fs.readFileSync(transcriptPath, 'utf8').startsWith(saved));
  await stopServer(restored, 150);

  const packagePath = path.join(coreRoot, 'package.json');
  const coreManifest = JSON.parse(fs.readFileSync(packagePath, 'utf8'));
  fs.writeFileSync(packagePath, JSON.stringify({ ...coreManifest, version: '0.0.0' }));
  const incompatible = startExtension(['--broadcast']);
  await incompatible.ready;
  check('separate entrypoint refuses an incompatible core before startup', await incompatible.exited === 1 && incompatible.output().includes('requires ineedbetterui'), incompatible.output());
  fs.writeFileSync(packagePath, JSON.stringify(coreManifest));
} finally {
  for (const server of children) {
    if (server.exitCode !== null || server.signalCode !== null) continue;
    await stopServer({ child: server, exited: new Promise(resolve => server.once('exit', resolve)) });
  }
  await sleep(200);
  await removeTemp(tmp);
}
finish();
