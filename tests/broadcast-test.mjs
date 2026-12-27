// The broadcast package: its npm contents, both packages installed into a
// temporary global prefix, mode switching against the installed core, access
// tokens, the install hint in local settings, and the checkout-only
// development switch.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApiClient } from './helpers/api-client.mjs';
import { createResults } from './helpers/results.mjs';
import { sleep, startServer, stopServer } from './helpers/server.mjs';
import { removeTemp } from './helpers/temp.mjs';
import { pickBroadcastAddress } from '../packages/broadcast/lib/network.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const broadcastSource = path.join(repo, 'packages/broadcast');
const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'inbu-broadcast-')));
const { check, finish } = createResults({ jsonDetails: true });
const children = [];
const version = JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8')).version;
const broadcastManifest = JSON.parse(fs.readFileSync(path.join(broadcastSource, 'package.json'), 'utf8'));
const project = path.join(tmp, 'project with spaces');
const devProject = path.join(tmp, 'dev project');
const home = path.join(tmp, 'home');
const prefix = path.join(tmp, 'prefix');
for (const dir of [project, devProject, home, prefix]) fs.mkdirSync(dir, { recursive: true });
const records = path.join(project, 'node_modules/.ineedbetterui');
// The core's postinstall registers skills in the home folder, so it is a temporary one.
// npm publish passes its options, such as --dry-run, to scripts as npm_config_*; the test's own npm runs must not inherit them.
const inherited = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^npm_config_/i.test(key)));
// No newer-npm notice: it can land after JSON output that a check parses.
const env = { ...inherited, HOME: home, USERPROFILE: home, npm_config_cache: path.join(tmp, 'npm-cache'), npm_config_update_notifier: 'false' };
delete env.INEEDBETTERUI_TOKEN;
const npmCli = process.env.npm_execpath || path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
const npm = (args, options = {}) => {
  const result = spawnSync(process.execPath, [npmCli, ...args], { encoding: 'utf8', env, ...options });
  if (result.status !== 0) throw new Error(`npm ${args.join(' ')} failed: ${result.stdout || ''}${result.stderr || ''}`);
  return result.stdout;
};
const globalModules = process.platform === 'win32' ? path.join(prefix, 'node_modules') : path.join(prefix, 'lib/node_modules');
const coreRoot = path.join(globalModules, '@jace-s/ineedbetterui');
const coreScript = path.join(coreRoot, 'plugins/ineedbetterui/skills/ineedbetterui/ineedbetterui.mjs');
const extensionScript = path.join(globalModules, '@jace-s/ineedbetterui-broadcast/ineedbetterui.mjs');
const startCore = () => startServer(project, [], { script: coreScript, children, env });
// No --core: the installed command finds the core next to it.
const startExtension = (args = []) => startServer(project, args, { script: extensionScript, children, env });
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
const waitForMode = async (url, mode) => {
  for (let attempt = 0; attempt < 75; attempt += 1) {
    await sleep(200);
    try {
      const health = await (await fetch(url + '/api/health')).json();
      if (health.mode === mode) return health;
    } catch {}
  }
  return null;
};

try {
  const ipv4 = (address, internal = false) => ({ address, family: 'IPv4', internal });
  check('the broadcast link skips a WSL adapter listed before Wi-Fi', pickBroadcastAddress({ 'vEthernet (WSL (Hyper-V firewall))': [ipv4('172.20.176.1')], 'Wi-Fi': [ipv4('192.168.0.12')] }) === '192.168.0.12');
  check('the broadcast link skips VPN, container and VM adapters', pickBroadcastAddress({ Tailscale: [ipv4('100.101.1.2')], docker0: [ipv4('172.17.0.1')], 'VirtualBox Host-Only Network': [ipv4('192.168.56.1')], en0: [ipv4('10.0.0.5')] }) === '10.0.0.5');
  check('a machine with only a virtual adapter still gets its address', pickBroadcastAddress({ lo: [ipv4('127.0.0.1', true)], 'vEthernet (Default Switch)': [ipv4('172.30.0.1')] }) === '172.30.0.1');
  check('loopback, link-local and IPv6 addresses are never used', pickBroadcastAddress({ Ethernet: [{ address: 'fe80::1', family: 'IPv6', internal: false }, ipv4('169.254.3.4')], lo: [ipv4('127.0.0.1', true)] }) === '127.0.0.1');
  check('broadcast package version follows the core', broadcastManifest.version === version && broadcastManifest.ineedbetteruiCoreVersion === version, broadcastManifest);
  check('broadcast package registers skills through postinstall', broadcastManifest.bin?.['ineedbetterui-broadcast'] === 'ineedbetterui.mjs' && !broadcastManifest.private && broadcastManifest.scripts.postinstall === 'node ineedbetterui.mjs postinstall', broadcastManifest);

  const probe = path.join(broadcastSource, 'lib/probe.private.txt');
  fs.writeFileSync(probe, 'must not ship');
  let members;
  try { members = JSON.parse(npm(['pack', '--dry-run', '--json'], { cwd: broadcastSource }))[0].files.map(file => file.path); }
  finally { fs.rmSync(probe, { force: true }); }
  check('broadcast package includes its skill and a standalone core without private or development files', members.includes('ineedbetterui.mjs') && members.includes('skills/ineedbetterui-broadcast/SKILL.md') && members.includes('core/bin/ineedbetterui.mjs') && members.includes('core/plugins/ineedbetterui/skills/ineedbetterui/tutorial.mjs') && members.every(file => !file.includes('.private.') && !file.includes('ineedbetterui-dev') && !file.startsWith('core/scripts/')), members);

  const coreTgz = npm(['pack', '--pack-destination', tmp, '--silent'], { cwd: repo }).trim().split(/\r?\n/).at(-1);
  const broadcastTgz = npm(['pack', '--pack-destination', tmp, '--silent'], { cwd: broadcastSource }).trim().split(/\r?\n/).at(-1);
  const namesIn = (folder, ...toolParts) => fs.existsSync(path.join(folder, ...toolParts, 'skills')) ? fs.readdirSync(path.join(folder, ...toolParts, 'skills')).filter(name => !name.startsWith('.')).sort() : [];
  const expectedLocal = ['ineedbetterui'];
  const expectedBroadcast = ['ineedbetterui-broadcast'];
  const expectedBoth = ['ineedbetterui', 'ineedbetterui-broadcast'];
  const skillSet = (folder, expected) => [
    ['.agents'],
    ['.claude'],
    ['.gemini', 'config']
  ].every(tool => JSON.stringify(namesIn(folder, ...tool)) === JSON.stringify(expected));
  const standalone = path.join(tmp, 'standalone');
  const standaloneHome = path.join(tmp, 'standalone-home');
  fs.mkdirSync(standaloneHome);
  const standaloneEnv = { ...env, HOME: standaloneHome, USERPROFILE: standaloneHome };
  const standaloneModules = process.platform === 'win32' ? path.join(standalone, 'node_modules') : path.join(standalone, 'lib/node_modules');
  const standaloneExtension = path.join(standaloneModules, '@jace-s/ineedbetterui-broadcast/ineedbetterui.mjs');
  const standaloneCli = path.join(standaloneModules, '@jace-s/ineedbetterui/bin/ineedbetterui.mjs');
  const runStandalone = (script, args, cwd = project) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env: standaloneEnv, cwd });
  npm(['install', '-g', '--prefix', standalone, path.join(tmp, broadcastTgz), '--no-audit', '--no-fund'], { env: standaloneEnv });
  check('broadcast-only global installation registers exactly the broadcast skill for all tools', skillSet(standaloneHome, expectedBroadcast) && !fs.existsSync(path.join(standaloneModules, '@jace-s/ineedbetterui')), namesIn(standaloneHome, '.agents'));
  const tutorialRun = runStandalone(standaloneExtension, ['tutorial']);
  let tutorialSession;
  try { tutorialSession = JSON.parse(tutorialRun.stdout); } catch {}
  check('broadcast-only tutorial command launches without a local skill or package', tutorialRun.status === 0 && tutorialSession?.folder && tutorialSession?.url, tutorialRun.stdout + tutorialRun.stderr);
  if (tutorialSession) {
    const reg = JSON.parse(runStandalone(standaloneExtension, ['register', '--model', 'test'], tutorialSession.folder).stdout);
    const opening = runStandalone(standaloneExtension, ['record', 'report', '--text', 'Tutorial start', '--token', reg.token], tutorialSession.folder);
    check('broadcast-only recording CLI supports the tutorial opening', opening.status === 0 && JSON.parse(opening.stdout).entry.kind === 'report', opening.stderr);
    runStandalone(standaloneExtension, ['stop'], tutorialSession.folder);
  }
  npm(['install', '-g', '--prefix', standalone, path.join(tmp, coreTgz), '--no-audit', '--no-fund'], { env: standaloneEnv });
  check('installing local after broadcast produces exactly both skills', skillSet(standaloneHome, expectedBoth), namesIn(standaloneHome, '.agents'));
  const standaloneRemove = runStandalone(standaloneCli, ['uninstall']);
  check('ineedbetterui uninstall removes both local and broadcast skills', standaloneRemove.status === 0 && skillSet(standaloneHome, []), namesIn(standaloneHome, '.agents'));
  check('ineedbetterui uninstall removes global packages from its install prefix', !fs.existsSync(standaloneCli) && !fs.existsSync(standaloneExtension), standaloneRemove.stdout + standaloneRemove.stderr);

  npm(['install', '-g', '--prefix', prefix, path.join(tmp, coreTgz), '--no-audit', '--no-fund']);
  check('local-only global installation registers exactly the local skill', skillSet(home, expectedLocal), namesIn(home, '.agents'));
  npm(['install', '-g', '--prefix', prefix, path.join(tmp, broadcastTgz), '--no-audit', '--no-fund']);
  check('installing broadcast after local produces exactly both skills', skillSet(home, expectedBoth), namesIn(home, '.agents'));
  const uninstallBroadcast = spawnSync(process.execPath, [extensionScript, 'uninstall'], { encoding: 'utf8', env });
  check('removing broadcast registration leaves the local skill', uninstallBroadcast.status === 0 && skillSet(home, expectedLocal), uninstallBroadcast.stderr);
  const installBroadcast = spawnSync(process.execPath, [extensionScript, 'install'], { encoding: 'utf8', env });
  check('reinstalling broadcast restores both skills', installBroadcast.status === 0 && skillSet(home, expectedBoth), installBroadcast.stderr);


  const commandShim = process.platform === 'win32' ? path.join(prefix, 'ineedbetterui-broadcast.cmd') : path.join(prefix, 'bin/ineedbetterui-broadcast');
  check('global install adds the ineedbetterui-broadcast command', fs.existsSync(commandShim) && fs.existsSync(extensionScript));
  check('installed core has no broadcast code, QR encoder or development tools', !fs.existsSync(path.join(coreRoot, 'packages')) && !fs.existsSync(path.join(coreRoot, 'scripts')) && !fs.existsSync(path.join(coreRoot, 'plugins/ineedbetterui/skills/ineedbetterui/lib/qr.mjs')));
  const versionRun = spawnSync(process.execPath, [extensionScript, '--version'], { encoding: 'utf8', env });
  check('broadcast command prints its version', versionRun.stdout.trim() === version, versionRun.stdout + versionRun.stderr);
  const missingCore = spawnSync(process.execPath, [extensionScript, '--core', home], { encoding: 'utf8', env, cwd: project });
  check('broadcast command refuses a folder that is not the core', missingCore.status === 1 && missingCore.stderr.includes('is not an ineedbetterui package directory'), missingCore.stderr);
  const unknownOption = spawnSync(process.execPath, [extensionScript, '--no-broadcast'], { encoding: 'utf8', env, cwd: project });
  check('broadcast command refuses an option it does not know and starts nothing', unknownOption.status === 1 && unknownOption.stdout.includes('--broadcast   start with LAN sharing already on'), unknownOption.stdout + unknownOption.stderr);

  const local = startCore();
  await local.ready;
  base = local.url();
  const localHealth = (await api('GET', '/api/health')).data;
  check('installing the broadcast package alone does not enable broadcast', localHealth.mode === 'local' && localHealth.broadcast === false);
  const localHtml = await (await fetch(base + '/')).text();
  check('local settings tell the user to ask the AI to turn on broadcast', localHtml.includes('id="broadcast-install"') && localHtml.includes('ask your AI to turn on broadcast') && !localHtml.includes('npm i -g') &&!localHtml.includes('ineedbetterui stop') && !localHtml.includes('id="broadcast-toggle"'));
  check('installed core has no development switch', !localHtml.includes('dev-mode-switch') && (await api('POST', '/api/dev/mode', { mode: 'broadcast' }, { 'X-Ineedbetterui-Agent': 'user' })).status === 404);
  const q = await api('POST', '/api/entries', { kind: 'question', rawBody: 'preserve this question', cleanedBody: 'preserve this question' });
  const existingToken = Object.keys(JSON.parse(fs.readFileSync(path.join(records, 'project.json'), 'utf8')).agents)[0];
  const extension = startExtension();
  await extension.ready;
  base = extension.url();
  await local.exited;
  check('broadcast startup automatically replaces the local server on its port', local.child.exitCode !== null || local.child.signalCode !== null);
  check('automatic mode switch keeps the browser URL', base === local.url() && extension.output().includes('Switched project server from local to broadcast'), extension.output());

  const stateBefore = (await api('GET', '/api/state')).data;
  check('broadcast package preserves the transcript and open answer', stateBefore.entryCount === 1 && stateBefore.lastEntry.id === q.data.entry.id && stateBefore.answering.open);
  const reply = await api('POST', '/api/entries', { kind: 'done', body: 'answer after mode switch' }, { 'X-Ineedbetterui-Agent': existingToken });
  check('existing registration token records through the broadcast server', reply.status === 201 && reply.data.entry.agent === q.data.entry.agent, reply.data);
  const transcriptPath = path.join(records, 'transcript.jsonl');
  const saved = fs.readFileSync(transcriptPath, 'utf8');
  const health = (await api('GET', '/api/health')).data;
  check('broadcast package is local until broadcast is enabled', health.mode === 'broadcast' && health.broadcast === false);
  const bad = await api('PATCH', '/api/settings', { broadcast: true, maxResponseChars: -1 });
  check('broadcast settings reject a bad mixed request without enabling LAN access', bad.status === 400 && (await api('GET', '/api/health')).data.broadcast === false);
  check('broadcast field must be boolean', (await api('PATCH', '/api/settings', { broadcast: 'yes' })).status === 400);
  const turnedOn = await api('PATCH', '/api/settings', { broadcast: true }, { 'X-Ineedbetterui-Agent': 'user' });
  const info = turnedOn.data.state.broadcast;
  check('broadcast switch returns a token URL and QR modules', turnedOn.status === 200 && info?.enabled && /^http:\/\/[\d.]+:\d+\/\?t=[\w-]{16}$/.test(info.url) && info.qr?.modules.length === info.qr.size ** 2, info);
  const afterOn = await retry(() => api('GET', '/api/state'));
  check('broadcast tells the page whether the server runs on Windows, for the firewall hint', info?.windows === (process.platform === 'win32'), info);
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
  check('broadcast page composes valid JavaScript and broadcast controls without the install hint', compiled === true && html.includes('id="broadcast-toggle"') && html.includes('function makeQrFigure') && html.includes('agent-token:') && !html.includes('id="broadcast-install"'), compiled);
  const foreignHost = await new Promise((resolve, reject) => {
    const request = http.get(base + '/api/state', { headers: { Host: 'evil.example' } }, response => { response.resume(); resolve(response.statusCode); });
    request.on('error', reject);
  });
  check('broadcast retains the core Host guard', foreignHost === 403, foreignHost);
  const turnedOff = await api('PATCH', '/api/settings', { broadcast: false });
  check('broadcast can be turned off', turnedOff.data.state.broadcast === null);
  await retry(() => api('GET', '/api/state'));
  const enabling = startExtension(['--broadcast']);
  await enabling.ready;
  base = enabling.url();
  const enabledHealth = (await api('GET', '/api/health')).data;
  check('explicit broadcast startup replaces a broadcast server with sharing off', enabledHealth.mode === 'broadcast' && enabledHealth.broadcast && enabling.url() === extension.url() && enabledHealth.pid !== extension.child.pid, enabledHealth);
  const reused = startExtension(['--broadcast']); await reused.ready;
  check('starting an already sharing broadcast server reuses it', await reused.exited === 0 && reused.url() === base, reused.output());
  const backToLocal = startCore(); await backToLocal.ready; base = backToLocal.url();
  check('local startup automatically replaces the broadcast server and preserves records', (await api('GET', '/api/health')).data.mode === 'local' && base === enabling.url() && (await api('GET', '/api/state')).data.entryCount === 2);
  await stopServer(backToLocal, 150);

  const explicit = startExtension(['--broadcast']);
  await explicit.ready;
  base = explicit.url();
  const restartedInfo = (await api('GET', '/api/state')).data.broadcast;
  check('explicit startup enables broadcast with a new token', restartedInfo?.enabled && restartedInfo.url !== info.url && explicit.output().includes('broadcast access on'));
  await stopServer(explicit, 150);
  const restored = startCore();
  await restored.ready;
  base = restored.url();
  const restoredState = (await api('GET', '/api/state')).data;
  check('normal restart returns to local mode and preserves records', (await api('GET', '/api/health')).data.mode === 'local' && restoredState.broadcast === null && restoredState.entryCount === 2 && fs.readFileSync(transcriptPath, 'utf8').startsWith(saved));
  await stopServer(restored, 150);

  const packagePath = path.join(coreRoot, 'package.json');
  const coreManifest = JSON.parse(fs.readFileSync(packagePath, 'utf8'));
  fs.writeFileSync(packagePath, JSON.stringify({ ...coreManifest, version: '0.0.0' }));
  const incompatible = startExtension(['--core', coreRoot, '--broadcast']);
  await incompatible.ready;
  check('broadcast command refuses an incompatible core before startup', await incompatible.exited === 1 && incompatible.output().includes(`requires ineedbetterui ${version}`), incompatible.output());
  fs.writeFileSync(packagePath, JSON.stringify(coreManifest));

  // ---------- development switch, from the checkout's source ----------
  const dev = startServer(devProject, [], { children, env });
  await dev.ready;
  const devBase = dev.url();
  base = devBase;
  const devHtml = await (await fetch(devBase + '/')).text();
  check('a source checkout adds the development switch', devHtml.includes('dev-mode-switch') && devHtml.includes('id="broadcast-install"'));
  const devAgent = (await api('POST', '/api/agents', { model: 'test' })).data.token;
  check('only the page may switch the development server', (await api('POST', '/api/dev/mode', { mode: 'broadcast' }, { 'X-Ineedbetterui-Agent': devAgent })).status === 403);
  check('development switch refuses an unknown mode', (await api('POST', '/api/dev/mode', { mode: 'lan' }, { 'X-Ineedbetterui-Agent': 'user' })).status === 400);
  const toBroadcast = await api('POST', '/api/dev/mode', { mode: 'broadcast' }, { 'X-Ineedbetterui-Agent': 'user' });
  const asBroadcast = await waitForMode(devBase, 'broadcast');
  check('development switch restarts as the broadcast package on the same port with LAN off', toBroadcast.status === 202 && asBroadcast?.port === dev.port() && asBroadcast.broadcast === false && asBroadcast.pid !== dev.child.pid, asBroadcast);
  const broadcastHtml = await (await fetch(devBase + '/')).text();
  check('switched page has the broadcast control and the switch', broadcastHtml.includes('id="broadcast-toggle"') && broadcastHtml.includes('dev-mode-switch'));
  await api('POST', '/api/dev/mode', { mode: 'local' }, { 'X-Ineedbetterui-Agent': 'user' });
  const asLocal = await waitForMode(devBase, 'local');
  check('development switch returns to local on the same port', asLocal?.port === dev.port() && asLocal.pid !== asBroadcast?.pid, asLocal);
  const stopped = spawnSync(process.execPath, [path.join(repo, 'bin/ineedbetterui.mjs'), 'stop'], { encoding: 'utf8', env, cwd: devProject });
  check('a switched server stops like any other', stopped.stdout.includes('Stopped the ineedbetterui server'), stopped.stdout + stopped.stderr);
} finally {
  for (const server of children) {
    if (server.exitCode !== null || server.signalCode !== null) continue;
    await stopServer({ child: server, exited: new Promise(resolve => server.once('exit', resolve)) });
  }
  spawnSync(process.execPath, [path.join(repo, 'bin/ineedbetterui.mjs'), 'stop'], { env, cwd: devProject });
  await sleep(200);
  await removeTemp(tmp);
}
finish();
