import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HOOK_BACKGROUND_MESSAGE, runHookEvent } from '../plugins/ineedbetterui/skills/ineedbetterui/lib/hook-events.mjs';
import { cacheTtlSeconds, readTranscriptCacheTtl } from '../plugins/ineedbetterui/skills/ineedbetterui/lib/cache-ttl.mjs';
import { readTurnMetadata } from '../plugins/ineedbetterui/skills/ineedbetterui/lib/agent-runner.mjs';
import { createSubagentActivity } from '../plugins/ineedbetterui/skills/ineedbetterui/lib/subagent-activity.mjs';
import { createApiClient } from './helpers/api-client.mjs';
import { createResults } from './helpers/results.mjs';
import { startServer, stopServer } from './helpers/server.mjs';
import { removeTemp } from './helpers/temp.mjs';

const { check, finish } = createResults({ jsonDetails: true });
const cliPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'ineedbetterui.mjs');
// ---------- The count, with a clock the test moves ----------
let clock = 0;
const activity = createSubagentActivity({ now: () => clock, staleMs: 1000 });
check('starting and finishing a subagent changes the count, repeating either does not',
  activity.active('p', 'a') === true && activity.active('p', 'a') === false && activity.active('p', 'b') === true && activity.count('p') === 2 &&
    activity.finished('p', 'a') === true && activity.finished('p', 'a') === false && activity.count('p') === 1 && activity.count('q') === 0);
clock = 900;
activity.active('p', 'c');
clock = 1000;
check('a subagent that went silent without a stop event is dropped, a working one stays',
  activity.dropStale() === true && activity.count('p') === 1 && activity.dropStale() === false);
check('the parent\'s own list replaces the count', activity.replace('p', ['x', 'y']) === true && activity.count('p') === 2 && activity.replace('p', []) === true && activity.count('p') === 0);
check('claims are refreshed at most once a tenth of the expiry', activity.claimBeatDue('p') === true && activity.claimBeatDue('p') === false && (clock += 100, activity.claimBeatDue('p')) === true);

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'inbu-subagents-')));
const projectDir = path.join(tmp, 'project');
fs.mkdirSync(projectDir);
// Overdue progress turns up within a second here, not after five minutes.
const env = { ...process.env, HOME: tmp, USERPROFILE: tmp, INEEDBETTERUI_PROGRESS_QUIET_MS: '700' };
let server = startServer(projectDir, [], { env });

try {
  await server.ready;
  let base = server.url();
  const client = createApiClient();
  const call = (method, route, body, headers) => client.request(base, method, route, body, headers);
  const register = async model => {
    const { data } = await call('POST', '/api/agents', { model });
    return { name: data.agent, token: data.token, as: { 'X-Ineedbetterui-Agent': data.token } };
  };
  const ask = (agent, text) => call('POST', '/api/entries', { kind: 'question', rawBody: text, cleanedBody: text }, agent.as);
  const reply = (agent, body) => call('POST', '/api/entries', { kind: 'report', ...body }, agent.as);
  const state = async () => (await call('GET', '/api/state')).data;
  const parent = await register('claude-opus');
  const other = await register('gpt-6');

  // ---------- Follow-up results ----------
  const first = (await ask(parent, 'Audit the login code')).data.entry.id;
  const early = await reply(parent, { body: 'too early', followUp: first });
  check('a follow-up to a question still waiting for its reply is refused', early.status === 409 && /without followUp/.test(early.data.error), early.data.error);
  const answered = await reply(parent, { body: 'Started the audit in the background.' });
  check('the reply says how to record a later result, with the question ID', answered.data.next.includes(`followUp "${first}"`), answered.data.next);
  const unlinked = await reply(parent, { body: 'The audit found two problems.' });
  check('a second reply without followUp is still refused and names followUp', unlinked.status === 409 && /followUp/.test(unlinked.data.error), unlinked.data.error);
  const later = await reply(parent, { body: 'The audit found two problems.', followUp: first });
  check('a background result is recorded as a follow-up to its question', later.status === 201 && later.data.entry.followUp === first && later.data.entry.agent === parent.name, later.data);
  const retried = await reply(parent, { body: 'The audit found two problems.', followUp: first });
  check('the same follow-up sent again is one entry', retried.status === 200 && retried.data.deduplicated === true && retried.data.entry.id === later.data.entry.id, retried.data);
  check('a question can take more than one follow-up', (await reply(parent, { body: 'A third problem turned up.', followUp: first })).status === 201);
  const lateRetry = await reply(parent, { body: 'Started the audit in the background.' });
  check('a retried reply is still recognized after a follow-up', lateRetry.status === 200 && lateRetry.data.entry.id === answered.data.entry.id, lateRetry.data);

  const second = (await ask(other, 'Rename the button')).data.entry.id;
  await call('POST', '/api/progress', { text: 'renaming' }, other.as);
  const during = await reply(parent, { body: 'The audit is finished.', followUp: first });
  const open = (await state()).answering;
  check('a follow-up leaves the answer another agent is giving, and its progress, alone',
    during.status === 201 && open.open === true && open.agent === other.name && open.question === second && open.progress === 'renaming', open);
  const resent = await ask(other, 'Rename the button');
  check('a retried question is still recognized after a follow-up', resent.data.deduplicated === true && resent.data.entry.id === second, resent.data);
  check('only the agent that answered the question can follow it up', (await reply(other, { body: 'x', followUp: first })).status === 409);
  const synced = await call('GET', '/api/sync?limit=0');
  check('other agents see which question a follow-up belongs to', synced.data.unseen.find(event => event.id === during.data.entry.id)?.followUp === first, synced.data.unseen);
  const renamed = await reply(other, { body: 'Renamed.' });

  await call('POST', '/api/pin', { target: renamed.data.entry.id }, { 'X-Ineedbetterui-Agent': 'user' });
  await call('POST', '/api/pin/reply', { active: true }, { 'X-Ineedbetterui-Agent': 'user' });
  const besidePin = await reply(parent, { body: 'One more audit note.', followUp: first });
  check('a follow-up neither edits the pinned document nor uses up Add reply', besidePin.status === 201 && besidePin.data.state.pin?.replyActive === true, besidePin.data.state?.pin);
  await call('POST', '/api/pin', { target: null }, { 'X-Ineedbetterui-Agent': 'user' });

  const cancelled = (await ask(parent, 'Never mind')).data.entry.id;
  await call('POST', '/api/answer/cancel', { question: cancelled }, { 'X-Ineedbetterui-Agent': 'user' });
  const refused = [
    await reply(parent, { body: 'x', followUp: cancelled }),
    await reply(parent, { body: 'x', followUp: 'a-999' }),
    await reply(parent, { body: 'x', followUp: answered.data.entry.id }),
    await reply(parent, { body: 'x', followUp: 7 }),
    await call('POST', '/api/entries', { kind: 'question', rawBody: 'q', cleanedBody: 'q', followUp: first }, parent.as),
    await reply(parent, { body: 'x'.repeat(3001), followUp: first })
  ];
  check('a cancelled, unknown or non-question target, a question and an overlong text are refused',
    refused.map(result => result.status).join() === '409,400,400,400,400,400' && refused.every(result => result.data.written === false),
    refused.map(result => [result.status, result.data.error]));

  const cli = spawnSync(process.execPath, [cliPath, 'record', 'done', '--followUp', first, '--text', 'Fixed all three.', '--token', parent.token], { cwd: projectDir, env, encoding: 'utf8' });
  const cliData = JSON.parse(cli.stdout || '{}');
  check('the CLI records a follow-up', cli.status === 0 && cliData.entry?.followUp === first && cliData.entry.kind === 'done', cli.stdout || cli.stderr);

  // ---------- A background result reaches Claude Code as a prompt ----------
  const sessionsFile = path.join(projectDir, 'node_modules', '.ineedbetterui', 'hook-sessions.json');
  const prompt = (session_id, text) => runHookEvent({ tool: 'claude', event: 'UserPromptSubmit', input: { session_id, prompt: text }, cwd: projectDir });
  const notice = '<task-notification>\n<result>ineedbetterui audit finished</result>\n</task-notification>';
  const cold = await prompt('cold', notice);
  check('a background result does not switch recording on, even when it names ineedbetterui', Object.keys(cold).length === 0 && !fs.existsSync(sessionsFile), cold);
  await prompt('warm', 'use /ineedbetterui');
  const reminded = await prompt('warm', notice);
  check('a background result is not announced as a user message to record', reminded.hookSpecificOutput?.additionalContext === HOOK_BACKGROUND_MESSAGE, reminded);

  // ---------- Subagents at work ----------
  const report = (body, headers = parent.as) => call('POST', '/api/agents/activity', body, headers);
  const shown = async () => (await call('GET', '/api/agents')).data.agents.find(agent => agent.name === parent.name).subagents;
  const hook = (event, extra = {}) => runHookEvent({ tool: 'claude', event, input: { session_id: 'warm', ...extra }, cwd: projectDir });
  const helper = { agent_id: 'helper-1', agent_type: 'general-purpose' };
  await hook('SubagentStart', helper);
  check('a session that has not named its agent yet reports nothing', await shown() === 0);
  await hook('PostToolUse', { tool_input: { command: `ineedbetterui record question --token ${parent.token}` } });

  await call('PATCH', '/api/outline', { items: [{ no: '1', title: 'Audit', type: 'done' }], version: 0 }, parent.as);
  await call('PATCH', '/api/outline/status', { items: [{ no: '1', status: 'active' }] }, parent.as);
  const claimBeat = async () => (await call('GET', '/api/outline')).data.items[0].claim?.lastHeartbeatAt;
  const third = (await ask(parent, 'Audit the payment code')).data.entry.id;
  const beatBefore = await claimBeat();
  await new Promise(resolve => setTimeout(resolve, 900));
  const overdue = (await state()).answering;
  await hook('SubagentStart', helper);
  const revived = (await state()).answering;
  check('a working subagent is counted and takes back the overdue mark, without moving the agent\'s own clock',
    overdue.quiet === true && revived.quiet === false && revived.subagents === 1 && revived.question === third && revived.since === overdue.since && await shown() === 1,
    { overdue, revived });
  const beatAfter = await claimBeat();
  await hook('PostToolUse', { ...helper, tool_name: 'Read', tool_input: { file_path: 'a.js' } });
  check('subagent work keeps the parent\'s outline claim, without a transcript line per tool call',
    Date.parse(beatAfter) > Date.parse(beatBefore) && await claimBeat() === beatAfter, { beatBefore, beatAfter });
  await hook('SubagentStart', { agent_id: 'helper-2' });
  check('several subagents are counted together', await shown() === 2);
  await hook('SubagentStop', helper);
  check('a finished subagent leaves the count', await shown() === 1);
  await hook('Stop', { background_tasks: [
    { id: 'helper-3', type: 'subagent', status: 'running' },
    { id: 'helper-4', type: 'subagent', status: 'running' },
    { id: 'helper-5', type: 'subagent', status: 'completed' },
    { id: 'build', type: 'shell', status: 'running' }
  ] });
  check('the parent\'s Stop replaces the count with the subagents still running', await shown() === 2);
  await hook('Stop', { background_tasks: [], stop_hook_active: true });
  check('subagents missed by an interruption are cleared at the next Stop', await shown() === 0);

  // ---------- When the prompt cache was last used, and how long it lives ----------
  const written = (hour, minutes, extra = {}) => JSON.stringify({ type: 'assistant', ...extra, message: { usage: { cache_creation: { ephemeral_1h_input_tokens: hour, ephemeral_5m_input_tokens: minutes } } } });
  const sessionFile = path.join(tmp, 'session.jsonl');
  fs.writeFileSync(sessionFile, ['x'.repeat(600 * 1024), written(0, 50), written(120, 0), written(0, 0), written(0, 90, { isSidechain: true }), '{"cache_creation":'].join('\n'));
  check('the cache lifetime comes from the main agent\'s last request that wrote to the cache',
    readTranscriptCacheTtl(sessionFile) === 3600 && cacheTtlSeconds({ cache_creation: { ephemeral_5m_input_tokens: 9 } }) === 300 &&
      cacheTtlSeconds({}) === null && readTranscriptCacheTtl(path.join(tmp, 'gone.jsonl')) === null && readTranscriptCacheTtl(undefined) === null);
  check('a managed Claude turn reports its cache lifetime',
    readTurnMetadata('claude', JSON.stringify({ type: 'result', usage: { cache_creation: { ephemeral_1h_input_tokens: 5 } } }), '').cacheTtlSeconds === 3600 &&
      readTurnMetadata('codex', JSON.stringify({ type: 'turn.completed', usage: {} }), '').cacheTtlSeconds === undefined);
  const use = async () => {
    const { lastUsedAt, cacheTtlSeconds: ttl } = (await call('GET', '/api/agents')).data.agents.find(agent => agent.name === parent.name);
    return { lastUsedAt, ttl };
  };
  const usedBefore = await use();
  await hook('SubagentStart', helper);
  await hook('SubagentStop', helper);
  const usedBySubagent = await use();
  await hook('Stop', { background_tasks: [], transcript_path: sessionFile, stop_hook_active: true });
  const usedByParent = await use();
  check('the main agent\'s Stop marks the last use and lifetime of its cache, a subagent\'s work does not',
    usedBySubagent.lastUsedAt === usedBefore.lastUsedAt && usedBefore.ttl === null &&
      Date.parse(usedByParent.lastUsedAt) > Date.parse(usedBefore.lastUsedAt) && usedByParent.ttl === 3600,
    { usedBefore, usedBySubagent, usedByParent });

  const antigravity = (event, extra) => runHookEvent({ tool: 'antigravity', event, input: { conversationId: 'child', rootConversationId: 'warm', ...extra }, cwd: projectDir });
  await antigravity('PreInvocation', { invocationNum: 0 });
  const agStarted = await shown();
  await antigravity('Stop', { fullyIdle: false });
  const agWaiting = await shown();
  await antigravity('Stop', { fullyIdle: true });
  check('an Antigravity subagent counts from its first call until it is fully idle', agStarted === 1 && agWaiting === 1 && await shown() === 0, { agStarted, agWaiting });

  const codexWrite = command => runHookEvent({ tool: 'codex', event: 'PreToolUse', input: { session_id: 'warm', tool_input: { command } }, cwd: projectDir });
  const alone = await codexWrite('ineedbetterui register --model gpt-6');
  await runHookEvent({ tool: 'codex', event: 'SubagentStart', input: { session_id: 'warm', agent_id: 'cx-1' }, cwd: projectDir });
  const foreign = [await codexWrite('ineedbetterui register --model gpt-6'), await codexWrite(`ineedbetterui record done --token ${other.token} --text x`)];
  const own = await codexWrite(`ineedbetterui record done --token ${parent.token} --text x`);
  await runHookEvent({ tool: 'codex', event: 'SubagentStop', input: { session_id: 'warm', agent_id: 'cx-1' }, cwd: projectDir });
  check('while Codex subagents run, only a write under another name is refused',
    foreign.every(result => result.hookSpecificOutput?.permissionDecision === 'deny') && [alone, own].every(result => Object.keys(result).length === 0),
    { alone, foreign, own });

  const refusedReports = [
    await report({ subagent: 'x', state: 'active' }, { 'X-Ineedbetterui-Agent': 'user' }),
    await report({ subagent: '', state: 'active' }),
    await report({ subagent: 'x', state: 'thinking' }),
    await report({ running: 'x' }),
    await report({ used: true, cacheTtlSeconds: -1 }),
    await report({})
  ];
  check('activity needs an agent, a subagent ID and a known state', refusedReports.map(result => result.status).join() === '403,400,400,400,400,400' && await shown() === 0, refusedReports.map(result => result.data.error));
  await reply(parent, { body: 'Audited.' });

  // Past the lock, only a subagent still at work keeps the answer.
  await stopServer(server);
  const staleId = 'a-900';
  const old = new Date(Date.now() - 20 * 60 * 1000).toISOString();
  fs.appendFileSync(path.join(projectDir, 'node_modules', '.ineedbetterui', 'transcript.jsonl'), JSON.stringify({ t: 'entry', id: staleId, kind: 'question', time: old, heading: '', body: 'long work', rawBody: 'long work', cleanedBody: 'long work', questionMode: 'cleaned', agent: parent.name }) + '\n');
  server = startServer(projectDir, [], { env });
  await server.ready;
  base = server.url();
  const lapsed = (await state()).answering.open;
  await report({ subagent: 'helper-9', state: 'active' });
  const held = (await state()).answering;
  const intruder = await ask(other, 'May I?');
  check('an answer whose subagent is still at work stays locked past ten minutes', lapsed === false && held.open === true && held.question === staleId && intruder.status === 409, { lapsed, held, intruder: intruder.status });

  await stopServer(server);
  server = startServer(projectDir, [], { env });
  await server.ready;
  base = server.url();
  const kept = (await call('GET', `/api/entries/${later.data.entry.id}`)).data.entry;
  check('a follow-up keeps its question across a restart', kept?.followUp === first, kept);
} finally {
  await stopServer(server, 200);
}
await removeTemp(tmp);
finish();
