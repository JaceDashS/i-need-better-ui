import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CLAIM_STALE_MS,
  activeOutlineItem,
  expireOutlineClaims,
  isClaimStale,
  pageOutline,
  readOutlineInput,
  releaseOutlineClaim,
  stepOutlineStatus,
  touchOutlineClaim
} from '../plugins/ineedbetterui/skills/ineedbetterui/lib/outline.mjs';
import { loadRuntime } from '../plugins/ineedbetterui/skills/ineedbetterui/lib/transcript.mjs';
import { createApiClient } from './helpers/api-client.mjs';
import { createResults } from './helpers/results.mjs';
import { sleep, startServer, stopServer } from './helpers/server.mjs';
import { removeTemp } from './helpers/temp.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cliPath = path.join(repo, 'bin', 'ineedbetterui.mjs');
const { check, finish } = createResults();

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'inbu-outline-share-')));
const hubDir = path.join(tmp, 'hub-project');
const spokeDir = path.join(tmp, 'spoke-project');
fs.mkdirSync(hubDir, { recursive: true });
fs.mkdirSync(spokeDir, { recursive: true });

process.env.INEEDBETTERUI_EDITOR = 'none';

const asPage = { 'X-Ineedbetterui-Agent': 'user' };

function runCli(cwd, args) {
  const result = spawnSync(process.execPath, [cliPath, ...args], {
    cwd,
    encoding: 'utf8',
    windowsHide: true
  });
  let data = null;
  try { data = JSON.parse((result.stdout || '').trim()); } catch {}
  return { code: result.status, stdout: result.stdout || '', stderr: result.stderr || '', data };
}

function holdPort(port) {
  const blocker = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, app: 'other' }));
  });
  return new Promise((resolve, reject) => {
    blocker.once('error', reject);
    blocker.listen(port, '127.0.0.1', () => resolve(blocker));
  });
}

function closeHttpServer(server) {
  if (!server) return Promise.resolve();
  return new Promise(resolve => server.close(() => resolve()));
}

let hubServer = null;
let spokeServer = null;
let portBlocker = null;

try {
  // ---------- 1. Unit tests for claim lock, heartbeat, and pageOutline ----------
  const t0 = Date.parse('2026-11-22T00:00:00.000Z');
  const t0Iso = new Date(t0).toISOString();
  const baseItems = readOutlineInput([
    { no: '1', title: 'Setup', type: 'report', description: 'Private setup details' },
    { no: '2', title: 'Backend', type: 'report', description: 'Backend criteria' },
    { no: '3', title: 'Frontend', type: 'report', description: 'Frontend criteria' }
  ]);
  const actorA = { ownerAgent: 'claude-otter', ownerSessionId: 'sess-a', ownerLabel: 'hub-project', now: t0, nowIso: t0Iso };
  const actorB = { ownerAgent: 'gpt-falcon', ownerSessionId: 'sess-b', ownerLabel: 'spoke-project', now: t0 + 1_000, nowIso: new Date(t0 + 1_000).toISOString() };

  const afterA = stepOutlineStatus(baseItems, [{ no: '2', status: 'active' }], actorA);
  check('claiming pending -> active attaches owner claim', afterA[1].status === 'active' && afterA[1].claim?.ownerAgent === 'claude-otter' && afterA[1].claim?.ownerSessionId === 'sess-a' && afterA[1].claim?.ownerLabel === 'hub-project', afterA[1]);

  let conflictError = null;
  try {
    stepOutlineStatus(afterA, [{ no: '2', status: 'active' }], actorB);
  } catch (error) {
    conflictError = error;
  }
  check('second actor claiming already-claimed active item throws 409 naming current owner', conflictError?.status === 409 && conflictError.message.includes('claude-otter') && conflictError.message.includes('hub-project'), conflictError?.message);

  const afterB = stepOutlineStatus(afterA, [{ no: '3', status: 'active' }], actorB);
  check('two actors can claim different items simultaneously (2 and 3)', afterB[1].status === 'active' && afterB[2].status === 'active' && afterB[1].claim.ownerAgent === 'claude-otter' && afterB[2].claim.ownerAgent === 'gpt-falcon', afterB);

  check('activeOutlineItem scopes to each owner claim', activeOutlineItem(afterB, actorA)?.no === '2' && activeOutlineItem(afterB, actorB)?.no === '3' && activeOutlineItem(afterB, { ownerAgent: 'gemini-lynx', ownerSessionId: 'sess-c' }) === null);

  const t8m = t0 + 8 * 60 * 1000;
  const touched = touchOutlineClaim(afterB, actorA, new Date(t8m).toISOString());
  check('touchOutlineClaim refreshes lastHeartbeatAt for the owner active leaf', touched === true && !isClaimStale(afterB[1].claim, t0 + 12 * 60 * 1000) && isClaimStale(afterB[2].claim, t0 + 12 * 60 * 1000));

  const pageItemsAt12m = pageOutline(afterB, t0 + 12 * 60 * 1000);
  check('pageOutline strips description and includes claim with stale flag', pageItemsAt12m.every(item => !('description' in item)) && pageItemsAt12m[1].claim?.stale === false && pageItemsAt12m[2].claim?.stale === true, pageItemsAt12m);

  const expiresAt = t0 + 1_000 + CLAIM_STALE_MS;
  const takeoverActor = { ...actorA, now: expiresAt, nowIso: new Date(expiresAt).toISOString() };
  const expired = expireOutlineClaims(afterB, expiresAt);
  check('ten minutes of silence releases the claim and leaves other claims active',
    expireOutlineClaims(afterB, expiresAt - 1) === afterB &&
      expired[2].status === 'pending' && !expired[2].claim && expired[1].status === 'active', expired);
  check('an expired claim cannot be revived by late progress and can be claimed again',
    !touchOutlineClaim(afterB, actorB, takeoverActor.nowIso) &&
      stepOutlineStatus(expired, [{ no: '3', status: 'active' }], takeoverActor)[2].claim.ownerAgent === actorA.ownerAgent);

  const outlineLine = JSON.stringify({ t: 'outline', items: afterA });
  const heartbeatLine = JSON.stringify({ t: 'outline-heartbeat', owner: actorA, time: new Date(t8m).toISOString() });
  const replayed = loadRuntime(Buffer.from(outlineLine + '\n' + heartbeatLine));
  check('heartbeat survives replay without changing the outline version or conversation head',
    replayed.outlineVersion === 1 && replayed.head === loadRuntime().head &&
      replayed.current.outline.items[1].claim.lastHeartbeatAt === new Date(t8m).toISOString());

  const released = releaseOutlineClaim(afterB, '2', actorA);
  check('releaseOutlineClaim removes claim and resets active leaf to pending', released[1].status === 'pending' && released[1].claim === undefined, released[1]);

  // ---------- 2. Server claim lock & Hub-Spoke port sharing tests ----------
  hubServer = startServer(hubDir);
  spokeServer = startServer(spokeDir);
  await Promise.all([hubServer.ready, spokeServer.ready]);
  let hubBase = hubServer.url();
  const spokeBase = spokeServer.url();
  let hubPort = Number(new URL(hubBase).port);
  const spokePort = Number(new URL(spokeBase).port);

  const hubClient = createApiClient();
  const spokeClient = createApiClient();
  const callHub = (method, route, body, headers) => hubClient.request(hubBase, method, route, body, headers);
  const callSpoke = (method, route, body, headers) => spokeClient.request(spokeBase, method, route, body, headers);

  const hubAgent1 = (await callHub('POST', '/api/agents', { model: 'claude-opus-5' })).data;
  const hubAgent2 = (await callHub('POST', '/api/agents', { model: 'gpt-5-codex' })).data;
  const spokeAgent = (await callSpoke('POST', '/api/agents', { model: 'gemini-2.5-pro' })).data;
  const asHub1 = { 'X-Ineedbetterui-Agent': hubAgent1.token };
  const asHub2 = { 'X-Ineedbetterui-Agent': hubAgent2.token };
  const asSpoke = { 'X-Ineedbetterui-Agent': spokeAgent.token };

  const outlinePayload = {
    items: [
      { no: '1', title: 'Architecture', type: 'report', description: 'Spec for step 1' },
      { no: '2', title: 'Claim locking', type: 'report', description: 'Spec for step 2' },
      { no: '3', title: 'Port linking', type: 'report', description: 'Spec for step 3' }
    ]
  };
  const created = await callHub('PATCH', '/api/outline', outlinePayload, asHub1);
  check('hub outline created', created.status === 200 && created.data.written === true);

  // Two agents on hub claiming items 2 and 3 simultaneously
  const claim2 = await callHub('PATCH', '/api/outline/status', { items: [{ no: '2', status: 'active' }] }, asHub1);
  check('hub agent 1 claims step 2', claim2.status === 200);
  const conflictOn2 = await callHub('PATCH', '/api/outline/status', { items: [{ no: '2', status: 'active' }] }, asHub2);
  check('hub agent 2 gets 409 when trying to claim step 2', conflictOn2.status === 409 && conflictOn2.data.error.includes(hubAgent1.agent), conflictOn2.data);
  const claim3 = await callHub('PATCH', '/api/outline/status', { items: [{ no: '3', status: 'active' }] }, asHub2);
  check('hub agent 2 claims step 3 simultaneously', claim3.status === 200);

  // Verify brief.outline and entry.outlineNo scoping per agent on hub
  const q1 = await callHub('POST', '/api/entries', { kind: 'question', rawBody: 'work on 2', cleanedBody: 'Work on 2.' }, asHub1);
  check('hub agent 1 brief.outline matches its own claimed step 2 and includes description', q1.status === 201 && q1.data.brief?.outline?.no === '2' && q1.data.brief?.outline?.description === 'Spec for step 2', q1.data.brief);
  const progress = await callHub('POST', '/api/progress', { text: 'Updating the outline' }, asHub1);
  const edited = await callHub('PATCH', '/api/outline', {
    version: q1.data.outlineVersion,
    items: outlinePayload.items.map(item => item.no === '1' ? { ...item, title: 'Architecture update' } : item)
  }, asHub1);
  check('editing during a conversation keeps progress visible and prompts for one reply',
    progress.status === 200 && edited.status === 200 && edited.data.state.answering.progress === 'Updating the outline' &&
      edited.data.state.answering.open === true && edited.data.next.includes('record one reply summarizing what changed'),
    edited.data);
  const r1 = await callHub('POST', '/api/entries', { kind: 'report', body: 'Step 2 progress report' }, asHub1);
  check('hub agent 1 reply outlineNo matches its own claimed step 2', r1.status === 201 && r1.data.entry?.outlineNo === '2', r1.data.entry);

  const q2 = await callHub('POST', '/api/entries', { kind: 'question', rawBody: 'work on 3', cleanedBody: 'Work on 3.' }, asHub2);
  check('hub agent 2 brief.outline matches its own claimed step 3 and includes description', q2.status === 201 && q2.data.brief?.outline?.no === '3' && q2.data.brief?.outline?.description === 'Spec for step 3', q2.data.brief);
  const r2 = await callHub('POST', '/api/entries', { kind: 'report', body: 'Step 3 progress report' }, asHub2);
  check('hub agent 2 reply outlineNo matches its own claimed step 3', r2.status === 201 && r2.data.entry?.outlineNo === '3', r2.data.entry);

  // Page view on hub strips description and shows claim with stale flag
  const hubPageOutline = (await callHub('GET', '/api/outline', undefined, asPage)).data.items;
  check('page GET /api/outline includes claim with stale:false and strips description', hubPageOutline.every(item => !('description' in item)) && hubPageOutline[1].claim?.ownerAgent === hubAgent1.agent && hubPageOutline[1].claim?.stale === false && hubPageOutline[2].claim?.ownerAgent === hubAgent2.agent, hubPageOutline);

  // Manual release via POST /api/outline/release
  const forbiddenRelease = await callHub('POST', '/api/outline/release', { no: '3' }, asHub1);
  check('agent cannot release another agent fresh claim (409)', forbiddenRelease.status === 409, forbiddenRelease.data);
  const ownRelease = await callHub('POST', '/api/outline/release', { no: '3' }, asHub2);
  check('agent can release its own claim via POST /api/outline/release', ownRelease.status === 200 && (await callHub('GET', '/api/outline')).data.items[2].status === 'pending' && (await callHub('GET', '/api/outline')).data.items[2].claim === undefined);

  // ---------- 3. Hub-Spoke port link, proxy, conflict across hub/spoke, restart rediscovery, CLI ----------
  const selfLink = await callSpoke('POST', '/api/outline/link', { port: spokePort }, asPage);
  check('linking a server to its own port is refused', selfLink.status === 400, selfLink.data);

  const cliLink = runCli(spokeDir, ['outline', 'link', '--port', String(hubPort)]);
  check('CLI ineedbetterui outline link --port <port> links spoke to hub', cliLink.code === 0 && cliLink.data?.linked === true && cliLink.data?.port === hubPort && cliLink.data?.label === 'hub-project', cliLink);

  const cliStatus = runCli(spokeDir, ['outline', 'status']);
  check('CLI ineedbetterui outline status shows shared items and link status', cliStatus.code === 0 && cliStatus.data?.linked === true && cliStatus.data?.items?.length === 3, cliStatus);

  const spokeOutline = (await callSpoke('GET', '/api/outline', undefined, asSpoke)).data;
  check('spoke GET /api/outline proxies to hub and returns descriptions for agents', spokeOutline.items.length === 3 && spokeOutline.items[0].description === 'Spec for step 1' && spokeOutline.items[1].claim?.ownerAgent === hubAgent1.agent, spokeOutline);

  // Spoke agent tries to claim step 2 (already claimed on hub by hubAgent1) -> 409
  const crossConflict = await callSpoke('PATCH', '/api/outline/status', { items: [{ no: '2', status: 'active' }] }, asSpoke);
  check('spoke agent gets 409 when claiming step already claimed by hub agent', crossConflict.status === 409 && crossConflict.data.error.includes(hubAgent1.agent), crossConflict.data);

  // Spoke agent claims step 3 -> proxies to hub
  const spokeClaim3 = await callSpoke('PATCH', '/api/outline/status', { items: [{ no: '3', status: 'active' }] }, asSpoke);
  check('spoke agent claims step 3 on shared outline', spokeClaim3.status === 200 && spokeClaim3.data.written === true, spokeClaim3.data);

  const hubSeesSpokeClaim = (await callHub('GET', '/api/outline', undefined, asPage)).data.items[2];
  check('hub sees spoke agent claim with spoke project label', hubSeesSpokeClaim.status === 'active' && hubSeesSpokeClaim.claim?.ownerAgent === spokeAgent.agent && hubSeesSpokeClaim.claim?.ownerLabel === 'spoke-project', hubSeesSpokeClaim);

  // Hub agent 2 tries to claim step 3 (now claimed by spokeAgent) -> 409
  const hubConflictOnSpokeClaim = await callHub('PATCH', '/api/outline/status', { items: [{ no: '3', status: 'active' }] }, asHub2);
  check('hub agent gets 409 when claiming step claimed by spoke agent', hubConflictOnSpokeClaim.status === 409 && hubConflictOnSpokeClaim.data.error.includes(spokeAgent.agent), hubConflictOnSpokeClaim.data);

  // Spoke agent records question & reply -> scoped to step 3 on hub
  const spokeQ = await callSpoke('POST', '/api/entries', { kind: 'question', rawBody: 'spoke q', cleanedBody: 'Spoke question.' }, asSpoke);
  check('spoke question brief.outline is scoped to spoke agent claimed step 3 on hub', spokeQ.status === 201 && spokeQ.data.brief?.outline?.no === '3' && spokeQ.data.brief?.outline?.description === 'Spec for step 3', spokeQ.data.brief);
  const spokeR = await callSpoke('POST', '/api/entries', { kind: 'report', body: 'Spoke reply on step 3' }, asSpoke);
  check('spoke reply outlineNo is scoped to spoke agent claimed step 3', spokeR.status === 201 && spokeR.data.entry?.outlineNo === '3', spokeR.data.entry);

  // Hub restart on a different port -> spoke automatically rediscovers hub's new port via projectPath
  const oldHubPort = hubPort;
  await stopServer(hubServer, 250);
  portBlocker = await holdPort(oldHubPort);
  hubServer = startServer(hubDir);
  await hubServer.ready;
  hubBase = hubServer.url();
  hubPort = Number(new URL(hubBase).port);
  check('restarted hub bound a new port when old port was occupied', hubPort !== oldHubPort, { oldHubPort, hubPort });

  const afterHubRestart = await callSpoke('PATCH', '/api/outline/status', { items: [{ no: '3', status: 'done' }] }, asSpoke);
  const updatedLink = (await callSpoke('GET', '/api/outline/link')).data;
  check('spoke automatically rediscovers restarted hub port via projectPath and updates outlineLink.port', afterHubRestart.status === 200 && updatedLink.port === hubPort && (await callHub('GET', '/api/outline')).data.items[2].status === 'done', { afterHubRestart: afterHubRestart.data, updatedLink });

  // Page release from spoke on loopback
  const pageReleaseOnSpoke = await callSpoke('POST', '/api/outline/release', { no: '2' }, asPage);
  check('page on spoke can release claim on hub via POST /api/outline/release', pageReleaseOnSpoke.status === 200 && (await callHub('GET', '/api/outline')).data.items[1].status === 'pending', pageReleaseOnSpoke.data);

  // Re-claim step 2 on hub and verify non-loopback requests to a broadcast-like spoke cannot force-release or force-override it
  await callHub('PATCH', '/api/outline/status', { items: [{ no: '2', status: 'active' }] }, asHub1);
  const remoteSpokeDir = path.join(tmp, 'remote-spoke');
  fs.mkdirSync(remoteSpokeDir, { recursive: true });
  const remoteLauncher = path.join(tmp, 'start-remote-spoke.mjs');
  const serverModuleUrl = new URL('../plugins/ineedbetterui/skills/ineedbetterui/ineedbetterui.mjs', import.meta.url).href;
  const runtimeModuleUrl = new URL('../plugins/ineedbetterui/skills/ineedbetterui/lib/server-runtime.mjs', import.meta.url).href;
  fs.writeFileSync(remoteLauncher, [
    `import { startProjectServer } from ${JSON.stringify(serverModuleUrl)};`,
    `import { createServerRuntime } from ${JSON.stringify(runtimeModuleUrl)};`,
    `await startProjectServer({`,
    `  mode: 'broadcast',`,
    `  authorize: () => null,`,
    `  createRuntime: options => {`,
    `    const rt = createServerRuntime(options);`,
    `    return { ...rt, isLoopbackRequest: req => req.headers['x-simulated-lan'] !== '1' && rt.isLoopbackRequest(req) };`,
    `  }`,
    `});`
  ].join('\n'), 'utf8');
  const remoteSpoke = startServer(remoteSpokeDir, [], { script: remoteLauncher });
  await remoteSpoke.ready;
  try {
    const remoteBase = remoteSpoke.url();
    const callRemote = (method, route, body, headers) => spokeClient.request(remoteBase, method, route, body, headers);
    const remoteAgent = (await callRemote('POST', '/api/agents', { model: 'claude-opus-5' })).data;
    await callRemote('POST', '/api/outline/link', { port: hubPort }, asPage);
    const lanPageRelease = await callRemote('POST', '/api/outline/release', { no: '2', force: true }, { ...asPage, 'X-Simulated-Lan': '1' });
    check('non-loopback page on spoke cannot release a claim on hub (403)', lanPageRelease.status === 403 && (await callHub('GET', '/api/outline')).data.items[1].status === 'active', lanPageRelease.data);
    const lanPageStatusOverride = await callRemote('PATCH', '/api/outline/status', { items: [{ no: '2', status: 'done' }], force: true }, { ...asPage, 'X-Simulated-Lan': '1' });
    check('non-loopback page on spoke cannot force-override a fresh claim via status (409)', lanPageStatusOverride.status === 409 && (await callHub('GET', '/api/outline')).data.items[1].status === 'active', lanPageStatusOverride.data);
    const lanAgentForceRelease = await callRemote('POST', '/api/outline/release', { no: '2', force: true }, { 'X-Ineedbetterui-Agent': remoteAgent.token, 'X-Simulated-Lan': '1' });
    check('non-loopback agent on spoke cannot force-release another owner fresh claim (409)', lanAgentForceRelease.status === 409 && (await callHub('GET', '/api/outline')).data.items[1].status === 'active', lanAgentForceRelease.data);
  } finally {
    await stopServer(remoteSpoke, 250);
  }
  await callSpoke('POST', '/api/outline/release', { no: '2' }, asPage);

  // CLI unlink
  const cliUnlink = runCli(spokeDir, ['outline', 'unlink']);
  check('CLI ineedbetterui outline unlink removes link and restores local outline', cliUnlink.code === 0 && cliUnlink.data?.linked === false && (await callSpoke('GET', '/api/outline')).data.items.length === 0, cliUnlink);

  // Seed an almost-expired claim so the running server can release it without a request.
  const idleProject = path.join(tmp, 'idle-project');
  const idleRecords = path.join(idleProject, 'node_modules', '.ineedbetterui');
  fs.mkdirSync(idleRecords, { recursive: true });
  const idleTranscript = path.join(idleRecords, 'transcript.jsonl');
  const nearlyIdle = Date.now() - CLAIM_STALE_MS + 1500;
  const idleItems = stepOutlineStatus(baseItems, [{ no: '1', status: 'active' }], {
    ...actorA, now: nearlyIdle, nowIso: new Date(nearlyIdle).toISOString()
  });
  fs.writeFileSync(idleTranscript, JSON.stringify({ t: 'outline', items: idleItems }) + '\n');
  const idleServer = startServer(idleProject);
  try {
    await idleServer.ready;
    const deadline = Date.now() + 4000;
    let replay;
    do {
      await sleep(100);
      replay = loadRuntime(fs.readFileSync(idleTranscript));
    } while (replay.outlineVersion < 2 && Date.now() < deadline);
    check('the running server releases claims and persists pending status without an API request',
      replay.outlineVersion === 2 && replay.current.outline.items[0].status === 'pending' &&
        !replay.current.outline.items[0].claim, replay.current.outline.items[0]);
  } finally {
    await stopServer(idleServer, 250);
  }
} finally {
  await closeHttpServer(portBlocker);
  await Promise.all([stopServer(spokeServer, 300), stopServer(hubServer, 300)]);
}

await removeTemp(tmp);
finish();
