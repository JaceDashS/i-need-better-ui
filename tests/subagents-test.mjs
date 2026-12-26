import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HOOK_BACKGROUND_MESSAGE, runHookEvent } from '../plugins/ineedbetterui/skills/ineedbetterui/lib/hooks.mjs';
import { createApiClient } from './helpers/api-client.mjs';
import { createResults } from './helpers/results.mjs';
import { startServer, stopServer } from './helpers/server.mjs';
import { removeTemp } from './helpers/temp.mjs';

const { check, finish } = createResults({ jsonDetails: true });
const cliPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'ineedbetterui.mjs');
const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'inbu-subagents-')));
const projectDir = path.join(tmp, 'project');
fs.mkdirSync(projectDir);
const env = { ...process.env, HOME: tmp, USERPROFILE: tmp };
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
