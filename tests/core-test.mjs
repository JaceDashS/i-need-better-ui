import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createApiClient } from './helpers/api-client.mjs';
import { createResults } from './helpers/results.mjs';
import { sleep, startServer, stopServer } from './helpers/server.mjs';
import { removeTemp } from './helpers/temp.mjs';

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'inbu-core-')));
const dir = path.join(tmp, 'project');
fs.mkdirSync(dir);
const realDir = fs.realpathSync.native(dir);
const sessionId = createHash('sha256').update(process.platform === 'win32' ? realDir.toLowerCase() : realDir).digest('hex').slice(0, 12);
const dataFile = path.join(realDir, 'node_modules', '.ineedbetterui', 'transcript.jsonl');
const { check, finish } = createResults();

// Opening a linked file must never start a real editor during the tests.
process.env.INEEDBETTERUI_EDITOR = 'none';
// The progress clock runs in milliseconds here, not minutes.
process.env.INEEDBETTERUI_PROGRESS_PROMPT_MS = '600';
process.env.INEEDBETTERUI_PROGRESS_QUIET_MS = '1200';
const runServer = () => startServer(dir);
let server = runServer();
await server.ready;
let base = server.url();
check('server starts', Boolean(base));
const apiClient = createApiClient();
const call = (method, route, body, headers) => apiClient.request(base, method, route, body, headers);
// Resetting is done by the user from the page, which says so on every write.
const asPage = { 'X-Ineedbetterui-Agent': 'user' };

try {
  const second = runServer();
  await second.ready;
  check('second start reuses running server', second.url() === base);
  await second.exited;

  const cleaned = await call('POST', '/api/entries', { kind: 'question', rawBody: 'raw text', cleanedBody: 'clean text', clientRef: 'q1' });
  check('question in cleaned mode uses cleanedBody', cleaned.status === 201 && cleaned.data.entry.body === 'clean text' && !('rawBody' in cleaned.data.entry) && !('cleanedBody' in cleaned.data.entry));
  const dup = await call('POST', '/api/entries', { kind: 'question', rawBody: 'raw text', cleanedBody: 'clean text', clientRef: 'q1' });
  check('same clientRef is deduplicated, even while the answer is open', dup.status === 200 && dup.data.deduplicated === true && dup.data.state.entryCount === 1);
  check('a question opens the answer', cleaned.data.state.answering.open === true && cleaned.data.state.answering.question === cleaned.data.entry.id, cleaned.data.state.answering);
  check('the state has no turn any more', cleaned.data.state.turn === undefined && cleaned.data.entry.turn === undefined, cleaned.data.state);

  // The user may say several things before the agent answers: an answer it was
  // stopped from giving must not lock them out of their own transcript.
  const stacked = await call('POST', '/api/entries', { kind: 'question', rawBody: 'raw 2', cleanedBody: 'clean 2' });
  check('the same agent may record another message before it has answered', stacked.status === 201 && stacked.data.state.answering.open === true && stacked.data.state.answering.question === stacked.data.entry.id, stacked.data.state.answering);
  const resent = await call('POST', '/api/entries', { kind: 'question', rawBody: 'raw 2', cleanedBody: 'clean 2' });
  check('the same question sent again while its answer is open is one entry', resent.status === 200 && resent.data.deduplicated === true && resent.data.entry.id === stacked.data.entry.id && resent.data.state.entryCount === 2, resent.data);
  const third = await call('POST', '/api/entries', { kind: 'question', rawBody: 'raw 3', cleanedBody: 'clean 3' });
  await sleep(5);
  const working = await call('POST', '/api/progress', { text: 'reading the outline code' });
  // The lock frees an answer nobody is working on, so saying what you are doing
  // starts its ten minutes again: work that takes longer keeps its answer.
  check('progress starts the answer clock again', Date.parse(working.data.state.answering.since) > Date.parse(third.data.entry.time), { since: working.data.state.answering.since, question: third.data.entry.time });
  check('progress is shown, not recorded, and keeps the answer open', working.status === 200 && working.data.written === false && working.data.state.answering.progress === 'reading the outline code' && working.data.state.entryCount === 3, working.data);
  check('progress must say something, and cannot be a reply in disguise', (await call('POST', '/api/progress', { text: '' })).status === 400 && (await call('POST', '/api/progress', { text: 'x'.repeat(201) })).status === 400);
  // progress --wait: an open request the server answers when progress is overdue.
  const firstWait = call('POST', '/api/progress', { text: 'running a long job', wait: true });
  await sleep(150);
  const steady = await call('POST', '/api/progress', { text: 'still on the long job' });
  check('a wait stays open while progress keeps coming', steady.status === 200 && steady.data.state.answering.waiting === true, steady.data.state.answering);
  const prompted = await firstWait;
  check('an open wait is answered once progress is overdue, asking for progress', prompted.status === 200 && prompted.data.waited === 'prompt' && /progress --wait/.test(prompted.data.next) && prompted.data.state.answering.waiting === false, prompted.data);
  check('progress reminders happen only while progress is overdue', Date.now() - Date.parse(steady.data.state.answering.since) >= 600);
  await sleep(800);
  check('long enough without progress, the answer is marked quiet', (await call('GET', '/api/state')).data.answering.quiet === true);
  const revived = await call('POST', '/api/progress', { text: 'back at it' });
  check('the next progress clears the quiet mark', revived.data.state.answering.quiet === false, revived.data.state.answering);
  const olderWait = call('POST', '/api/progress', { text: 'first wait', wait: true });
  await sleep(50);
  const newerWait = call('POST', '/api/progress', { text: 'second wait', wait: true });
  check('a newer wait ends the older one quietly', (await olderWait).data.waited === 'replaced');
  // What a Windows shell left of "한글" passed as an argument: a lone surrogate first.
  const broken = await call('POST', '/api/progress', { text: '\udced占 reading' });
  check('text with a lone surrogate is refused with how to resend it, and not shown', broken.status === 400 && /^text has a lone surrogate/.test(broken.data.error) && /--file -/.test(broken.data.error) && broken.data.state?.answering?.progress !== '\udced占 reading', broken.data);
  const brokenEntry = await call('POST', '/api/entries', { kind: 'report', body: 'ok', heading: 'x\udced' });
  check('a lone surrogate anywhere in the body is refused, with where it is', brokenEntry.status === 400 && /^heading has a lone surrogate/.test(brokenEntry.data.error), brokenEntry.data);
  check('wait must be a boolean', (await call('POST', '/api/progress', { text: 'x', wait: 'yes' })).status === 400);
  const closing = await call('POST', '/api/entries', { kind: 'report', body: 'done' });
  const closedWait = await newerWait;
  check('recording the reply ends the open wait', closedWait.data.waited === 'closed' && closedWait.data.state.answering.open === false, closedWait.data);
  check('the reply closes the answer and clears the progress line', closing.data.state.answering.open === false && closing.data.state.answering.progress === null && closing.data.next.includes("record it as a question") && closing.data.next.includes('before any other step'), closing.data);
  check('a second reply to the same question is refused', (await call('POST', '/api/entries', { kind: 'report', body: 'more' })).status === 409);
  const resentReply = await call('POST', '/api/entries', { kind: 'report', body: 'done' });
  check('the same reply sent again after it closed the answer is one entry', resentReply.status === 200 && resentReply.data.deduplicated === true && resentReply.data.written === false && resentReply.data.entry.id === closing.data.entry.id && resentReply.data.state.entryCount === closing.data.state.entryCount, resentReply.data);
  check('a resent reply of another kind is not the same reply', (await call('POST', '/api/entries', { kind: 'done', body: 'done' })).status === 409);
  check('progress without an open answer is refused', (await call('POST', '/api/progress', { text: 'still going' })).status === 409);
  check('final is refused and says why', (await call('POST', '/api/entries', { kind: 'question', rawBody: 'x', cleanedBody: 'x', final: true })).status === 400);
  await call('PATCH', '/api/settings', { questionMode: 'raw' });
  check('question in raw mode uses rawBody', (await call('POST', '/api/entries', { kind: 'question', rawBody: 'raw 2', cleanedBody: 'clean 2' })).data.entry.body === 'raw 2');
  await call('POST', '/api/entries', { kind: 'report', body: 'answered' });

  await call('PATCH', '/api/settings', { maxResponseChars: 10 });
  await call('POST', '/api/entries', { kind: 'question', rawBody: 'ten?', cleanedBody: 'ten?' });
  const ok10 = await call('POST', '/api/entries', { kind: 'report', body: '0123456789' });
  check('10-char response accepted', ok10.status === 201);
  await call('POST', '/api/entries', { kind: 'question', rawBody: 'eleven?', cleanedBody: 'eleven?' });
  const over = await call('POST', '/api/entries', { kind: 'report', body: '01234567890' });
  check('11-char response rejected with limit and length', over.status === 400 && over.data.maxResponseChars === 10 && over.data.length === 11);
  const revisionRefused = await call('POST', `/api/entries/${ok10.data.entry.id}/revisions`, { body: 'x' });
  check('recorded replies cannot be revised', revisionRefused.status === 400 && /cannot be edited/.test(revisionRefused.data.error), revisionRefused.data);
  check('notes cannot be added any more', (await call('POST', `/api/entries/${ok10.data.entry.id}/notes`, { text: 'x' })).status === 400);
  check('local mode refuses broadcast settings', (await call('PATCH', '/api/settings', { broadcast: true })).status === 400);
  const mixed = await call('PATCH', '/api/settings', { broadcast: true, maxResponseChars: -1 });
  check('a settings request with one bad field applies nothing, broadcast included', mixed.status === 400 && (await call('GET', '/api/state')).data.broadcast === null && (await call('GET', '/api/health')).data.broadcast === false, mixed.data);
  check('negative message count rejected', (await call('PATCH', '/api/settings', { messageBatchSize: -1 })).status === 400);
  check('older message count names are refused as settings', (await call('PATCH', '/api/settings', { maxMessages: 3 })).status === 400 && (await call('PATCH', '/api/settings', { maxUnseenEvents: 3 })).status === 400);
  await call('PATCH', '/api/settings', { messageBatchSize: 20 });
  await call('PATCH', '/api/settings', { maxResponseChars: 0 });
  check('limit 0 is unlimited', (await call('POST', '/api/entries', { kind: 'report', body: 'x'.repeat(5000) })).status === 201);

  const reportId = ok10.data.entry.id;
  check('question cannot be pinned', (await call('POST', '/api/pin', { target: cleaned.data.entry.id })).status === 400);

  // Working on a pinned reply as a document.
  await call('PATCH', '/api/settings', { maxResponseChars: 1200 });
  await call('PATCH', '/api/outline', { items: [{ no: '1', title: 'Intro' }, { no: '2', title: 'Details' }] });
  await call('PATCH', '/api/outline/status', { items: [{ no: '1', status: 'active' }] });
  await call('PATCH', '/api/outline/status', { items: [{ no: '1', status: 'done' }, { no: '2', status: 'active' }] });
  await call('POST', '/api/entries', { kind: 'question', rawBody: 'the document?', cleanedBody: 'the document?' });
  const doc = await call('POST', '/api/entries', { kind: 'report', body: 'The estimate is 0.27.\nThe estimate is rounded.' });
  const docId = doc.data.entry.id;
  await call('POST', '/api/pin', { target: docId });
  check('a pin switch does not move the head', (await call('GET', '/api/state')).data.head === doc.data.sync.head);
  check('Add reply needs {active: true|false} and points agents to the pin edit', (await call('POST', '/api/pin/reply', { target: docId })).status === 400);
  check('the old reply-target endpoint explains the new name', /POST \/api\/pin\/reply/.test((await call('POST', '/api/reply-target', { target: docId })).data.error));
  const replyOn = await call('POST', '/api/pin/reply', { active: true });
  check('Add reply turns on for the pinned entry and shows in state.pin', replyOn.status === 200 && replyOn.data.state.pin.replyActive === true, replyOn.data.state.pin);
  const briefed = await call('POST', '/api/entries', { kind: 'question', rawBody: 'add that it is noisy', cleanedBody: 'Add that it is noisy.', knownHead: ok10.data.sync.head });
  const brief = briefed.data.brief || {};
  check('question response carries the brief', brief.replyLimit === 1200 && brief.replyTo === docId && brief.outline?.no === '2' && brief.outline?.title === 'Details' && brief.unseen?.count >= 2 && brief.unseen.kinds.entry >= 1 && brief.unseen.kinds.pin === undefined && brief.unseen.kinds.settings === undefined && brief.unseen.in === 'sync.unseen' && briefed.data.sync.unseen.length === brief.unseen.count && briefed.data.turn === undefined, brief);
  check('the next hint sends the reply to the pin edit and names the limit', /Add reply is on/.test(briefed.data.next) && /POST \/api\/pin\/edit/.test(briefed.data.next) && /within 1200 characters/.test(briefed.data.next), briefed.data.next);
  const normal = await call('POST', '/api/entries', { kind: 'report', body: 'A normal reply.' });
  check('a normal reply while Add reply is on is refused and points to the pin edit', normal.status === 400 && /pin\/edit/.test(normal.data.error), normal.data);
  const edit = body => call('POST', '/api/pin/edit', body);
  check('a pin edit refuses a whole body', (await edit({ body: 'everything' })).status === 400);
  const ambiguous = await edit({ old: 'The estimate', new: 'X' });
  check('a pin edit refuses an old text that occurs twice', ambiguous.status === 400 && /occurs 2 times/.test(ambiguous.data.error), ambiguous.data);
  check('a pin edit refuses an old text that is not there', (await edit({ old: 'is 0.31', new: 'y' })).status === 400);
  const edited = await edit({ old: 'is 0.27.', new: 'is 0.27, and noisy.' });
  const editedId = edited.data.entry?.id;
  check('a pin edit records a new reply with the whole document and the change', edited.status === 201 && edited.data.entry.revises === docId && edited.data.entry.body === 'The estimate is 0.27, and noisy.\nThe estimate is rounded.' && edited.data.entry.patch.new === 'is 0.27, and noisy.', edited.data.entry);
  check('the pin moves to the new version and Add reply turns off', edited.data.state.pin?.target === editedId && edited.data.state.pin.replyActive === false, edited.data.state);
  check('a pin edit is the reply, so it closes the answer', edited.data.state.answering.open === false);
  check('the earlier version is left as it was', (await call('GET', `/api/entries/${docId}`)).data.entry.body === 'The estimate is 0.27.\nThe estimate is rounded.');
  const shared = (await call('GET', `/api/sync?knownHead=${briefed.data.sync.head}`)).data.unseen.at(-1);
  check('other agents get the change, not the whole document', shared?.revises === docId && shared.new === 'is 0.27, and noisy.' && shared.body === undefined && shared.preview === undefined, shared);
  const resentEdit = await edit({ old: 'is 0.27.', new: 'is 0.27, and noisy.' });
  check('the same pin edit sent again returns the first version, though Add reply is off now', resentEdit.status === 200 && resentEdit.data.deduplicated === true && resentEdit.data.entry.id === editedId && resentEdit.data.state.entryCount === edited.data.state.entryCount, resentEdit.data);
  check('a pin edit without Add reply is refused', (await edit({ old: 'noisy', new: 'loud' })).status === 400);
  await call('POST', '/api/pin/reply', { active: true });
  const multiQuestion = await call('POST', '/api/entries', { kind: 'question', rawBody: 'two fixes', cleanedBody: 'Two fixes.' });
  check('a pin edit refuses old/new and edits together', (await edit({ old: '0.27', new: '0.3', edits: [{ old: 'rounded', new: 'exact' }] })).status === 400);
  check('a pin edit refuses an empty edits list', (await edit({ edits: [] })).status === 400);
  const overlap = await edit({ edits: [{ old: 'is 0.27, and', new: 'is 0.3, and' }, { old: 'and noisy', new: 'and loud' }] });
  check('a pin edit refuses edits that overlap', overlap.status === 400 && /overlap/.test(overlap.data.error), overlap.data);
  const missing = await edit({ edits: [{ old: 'noisy', new: 'loud' }, { old: 'absent', new: 'x' }] });
  check('one bad edit refuses the whole request and names it', missing.status === 400 && /edits\[1\]\.old was not found/.test(missing.data.error) && (await call('GET', `/api/entries/${editedId}`)).data.entry.body.includes('noisy'), missing.data);
  const multi = await edit({ edits: [{ old: 'rounded', new: 'exact' }, { old: 'noisy', new: 'loud' }] });
  check('several edits apply to the places each old names, in one new version', multi.status === 201 && multi.data.entry.body === 'The estimate is 0.27, and loud.\nThe estimate is exact.' && multi.data.entry.patches?.length === 2 && multi.data.entry.patch === undefined && multi.data.state.answering.open === false, multi.data.entry);
  const resentMulti = await edit({ edits: [{ old: 'rounded', new: 'exact' }, { old: 'noisy', new: 'loud' }] });
  check('a resent multi-place edit returns the first version', resentMulti.status === 200 && resentMulti.data.deduplicated === true && resentMulti.data.entry.id === multi.data.entry.id, resentMulti.data);
  check('a resent edit with only some of the changes is not the same edit', (await edit({ edits: [{ old: 'rounded', new: 'exact' }] })).status === 400);
  const multiShared = (await call('GET', `/api/sync?knownHead=${multiQuestion.data.sync.head}`)).data.unseen.at(-1);
  check('other agents get every change of a multi-place edit', multiShared?.revises === editedId && multiShared.edits?.length === 2 && multiShared.edits[1].new === 'loud' && multiShared.body === undefined, multiShared);
  check('persistent mode rejects non-boolean values', (await call('POST', '/api/pin/reply', { active: true, persistent: 'yes' })).status === 400);
  check('persistent mode cannot be inactive', (await call('POST', '/api/pin/reply', { active: false, persistent: true })).status === 400);
  await call('POST', '/api/pin/reply', { active: true, persistent: true });
  await call('POST', '/api/entries', { kind: 'question', rawBody: 'keep editing', cleanedBody: 'Keep editing.' });
  const lockedEdit = await edit({ old: 'loud', new: 'quiet', clientRef: 'edit-1' });
  check('persistent Add reply follows the edited document and closes the answer', lockedEdit.status === 201 && lockedEdit.data.state.pin.target === lockedEdit.data.entry.id && lockedEdit.data.state.pin.replyActive && lockedEdit.data.state.pin.replyPersistent && !lockedEdit.data.state.answering.open, lockedEdit.data);
  await stopServer(server);
  server = runServer(); await server.ready; base = server.url();
  const restoredPin = (await call('GET', '/api/state')).data.pin;
  check('persistent Add reply survives server restart and transcript replay', restoredPin?.target === lockedEdit.data.entry.id && restoredPin.replyActive && restoredPin.replyPersistent, restoredPin);
  const refEdit = await edit({ old: 'changed since', new: 'anything', clientRef: 'edit-1' });
  check('a pin edit with a known clientRef returns that version, after a restart too', refEdit.status === 200 && refEdit.data.deduplicated === true && refEdit.data.entry.id === lockedEdit.data.entry.id, refEdit.data);
  const nextLockedQuestion = await call('POST', '/api/entries', { kind: 'question', rawBody: 'another edit', cleanedBody: 'Another edit.' });
  check('next question still directs the reply to the locked document', nextLockedQuestion.data.brief.replyTo === lockedEdit.data.entry.id);
  const nextLockedEdit = await edit({ old: 'quiet', new: 'silent' });
  check('a second edit retains persistent mode', nextLockedEdit.status === 201 && nextLockedEdit.data.state.pin.replyPersistent && nextLockedEdit.data.state.pin.target === nextLockedEdit.data.entry.id);
  const unlocked = await call('POST', '/api/pin/reply', { active: false });
  check('turning Add reply off clears persistence', !unlocked.data.state.pin.replyActive && !unlocked.data.state.pin.replyPersistent);
  await call('POST', '/api/pin/reply', { active: true, persistent: true });
  const changedPin = await call('POST', '/api/pin', { target: docId });
  check('changing the pin clears persistent Add reply', !changedPin.data.state.pin.replyActive && !changedPin.data.state.pin.replyPersistent);
  await call('POST', '/api/pin/reply', { active: true, persistent: true });
  await call('POST', '/api/pin', { target: null });
  await call('POST', '/api/pin', { target: docId });
  check('unpinning clears persistent Add reply', !(await call('GET', '/api/state')).data.pin.replyPersistent);
  await call('POST', '/api/pin', { target: multi.data.entry.id });
  check('question without cleanedBody is refused', (await call('POST', '/api/entries', { kind: 'question', rawBody: 'only raw' })).status === 400);
  check('question with only body is refused', (await call('POST', '/api/entries', { kind: 'question', body: 'plain' })).status === 400);
  const ui = asPage;
  await call('DELETE', '/api/outline', undefined, ui);
  check('an item carrying a status is refused', (await call('PATCH', '/api/outline', { items: [{ no: '1', title: 'a', status: 'active' }] })).status === 400);
  check('an item without a title is refused', (await call('PATCH', '/api/outline', { items: [{ no: '1' }] })).status === 400);
  check('an item with a non-string description is refused', (await call('PATCH', '/api/outline', { items: [{ no: '1', title: 'a', description: 123 }] })).status === 400);
  check('an item with a description over 4000 Unicode characters is refused', (await call('PATCH', '/api/outline', { items: [{ no: '1', title: 'a', description: '가🚀'.repeat(2_000) + 'x' }] })).status === 400);
  check('two items sharing a number are refused', (await call('PATCH', '/api/outline', { items: [{ no: '1', title: 'a' }, { no: '1', title: 'b' }] })).status === 400);
  check('an empty outline is refused, and without an outline there is no outlineVersion', (await call('PATCH', '/api/outline', { items: [] })).status === 400 && (await call('GET', '/api/state')).data.outlineVersion === undefined);

  const items = [{ no: '1', title: 'Basics', type: 'report', description: '  Cover **prior** and *likelihood*.  ' }, { no: '2', title: 'Training', type: 'report' }, { no: '2-1', title: 'Add noise', type: 'report', description: '   ' }, { no: '3', title: 'Sampling', type: 'report' }];
  const created = await call('PATCH', '/api/outline', { items });
  const read = (await call('GET', '/api/outline')).data;
  const agentStateOutline = (await call('GET', '/api/state')).data.outline;
  const pageStateOutline = (await call('GET', '/api/state', undefined, ui)).data.outline;
  const pageOutlineRead = (await call('GET', '/api/outline', undefined, ui)).data;
  check('a new outline starts every item at pending, with the same version as the write', created.status === 200 && read.items.every(item => item.status === 'pending') && read.items.length === 4 && read.version === created.data.outlineVersion, read);
  check('agent outline reads include trimmed description and omit empty or missing description keys', read.items[0].description === 'Cover **prior** and *likelihood*.' && !('description' in read.items[1]) && !('description' in read.items[2]) && agentStateOutline[0].description === 'Cover **prior** and *likelihood*.' && !('description' in agentStateOutline[1]), read.items);
  check('page outline and state reads strip description completely', pageOutlineRead.items.every(item => !('description' in item)) && pageStateOutline.every(item => !('description' in item)), pageOutlineRead.items);
  check('an outline change is state: it does not move the head', created.data.sync.head === (await call('GET', '/api/sync')).data.head);
  check('write responses to agents leave the whole outline out', created.data.state.outline === undefined, created.data.state);
  check('an outline change is not an unseen event', (await call('GET', '/api/sync?knownHead=' + created.data.sync.head)).data.unseen.every(event => event.t !== 'outline'));

  check('a status may not jump from pending to done', (await call('PATCH', '/api/outline/status', { items: [{ no: '1', status: 'done' }] })).status === 400);
  check('a status on an unknown number is refused', (await call('PATCH', '/api/outline/status', { items: [{ no: '9', status: 'active' }] })).status === 400);
  check('a status on an item with sub-items is refused', (await call('PATCH', '/api/outline/status', { items: [{ no: '2', status: 'active' }] })).status === 400);
  const moved = await call('PATCH', '/api/outline/status', { items: [{ no: '1', status: 'active' }] });
  check('a status move bumps the version', moved.status === 200 && moved.data.outlineVersion > created.data.outlineVersion);
  await call('POST', '/api/entries', { kind: 'report', body: 'closing before step 1 question' });
  const onDescribedStep = await call('POST', '/api/entries', { kind: 'question', rawBody: 'step 1?', cleanedBody: 'Step 1?' });
  check('the brief includes description when the active step has one', onDescribedStep.data.brief?.outline?.no === '1' && onDescribedStep.data.brief?.outline?.description === 'Cover **prior** and *likelihood*.', onDescribedStep.data.brief);
  const stepped = await call('PATCH', '/api/outline/status', { items: [{ no: '1', status: 'done' }, { no: '2-1', status: 'active' }] });
  const derived = (await call('GET', '/api/outline')).data.items;
  check('a parent is active because its sub-item is, and nothing stores current', stepped.status === 200 && derived[1].status === 'active' && derived[2].status === 'active' && derived.every(item => item.current === undefined), derived);
  await call('POST', '/api/entries', { kind: 'report', body: 'closing' });
  const onStep = await call('POST', '/api/entries', { kind: 'question', rawBody: 'and then?', cleanedBody: 'And then?' });
  check('the brief names the deepest active item and omits description when the active step has none', onStep.data.brief?.outline?.no === '2-1' && onStep.data.brief?.outline?.description === undefined, onStep.data.brief);
  check('while an answer is open the hint names the active step and asks to move it when finished', onStep.data.next.includes('You are on outline step 2-1 (Add noise)') && onStep.data.next.includes('PATCH /api/outline/status'), onStep.data.next);
  const stepReply = await call('POST', '/api/entries', { kind: 'report', body: 'ok' });
  check('after a reply the hint asks to mark the active step done before the next one', stepReply.data.next.includes('If outline step 2-1 (Add noise) is finished, mark it done'), stepReply.data.next);
  check('a parent is done once every sub-item is', (await call('PATCH', '/api/outline/status', { items: [{ no: '2-1', status: 'done' }] })).status === 200 && (await call('GET', '/api/outline')).data.items[1].status === 'done');
  const half = await call('PATCH', '/api/outline/status', { items: [{ no: '3', status: 'active' }, { no: '1', status: 'pending' }] });
  check('one bad move in a request rolls the whole request back', half.status === 400 && (await call('GET', '/api/outline')).data.items[3].status === 'pending', half.data.error);
  const idle = await call('POST', '/api/entries', { kind: 'question', rawBody: 'go on', cleanedBody: 'Go on.' });
  check('a question with steps left and none active asks to activate the next step', idle.data.next.includes('none is active'), idle.data.next);
  const idleReply = await call('POST', '/api/entries', { kind: 'report', body: 'ok' });
  check('with no active step a reply adds no outline hint', !/outline step|none is active/.test(idleReply.data.next), idleReply.data.next);

  const version = (await call('GET', '/api/outline')).data.version;
  check('an edit at the wrong version is refused', (await call('PATCH', '/api/outline', { version: version - 1, items: [...items, { no: '5', title: 'Extra', type: 'report' }] })).status === 409);
  const resentOutline = await call('PATCH', '/api/outline', { version: version - 1, items });
  check('an edit that changes nothing writes nothing, whatever its version', resentOutline.status === 200 && resentOutline.data.deduplicated === true && resentOutline.data.written === false && (await call('GET', '/api/outline')).data.version === version, resentOutline.data);
  const outlineNow = (await call('GET', '/api/outline')).data.items.find(item => item.no === '1');
  const resentStatus = await call('PATCH', '/api/outline/status', { version: version - 1, items: [{ no: '1', status: outlineNow.status }] });
  check('a status move sent again after the version moved on writes nothing', resentStatus.status === 200 && resentStatus.data.deduplicated === true && (await call('GET', '/api/outline')).data.version === version, resentStatus.data);
  check('a status move that changes something still needs the current version', (await call('PATCH', '/api/outline/status', { version: version - 1, items: [{ no: '3', status: 'active' }] })).status === 409);
  const descUpdatedItems = items.map((item, index) => index === 0 ? { ...item, description: 'Updated **Markdown** criteria (' + '가🚀'.repeat(2_000 - 20) + ')' } : item);
  const descUpdated = await call('PATCH', '/api/outline', { version, items: descUpdatedItems });
  check('updating only description writes a new outline version', descUpdated.status === 200 && descUpdated.data.written === true && descUpdated.data.outlineVersion > version && (await call('GET', '/api/outline')).data.items[0].description.startsWith('Updated **Markdown** criteria'), descUpdated.data);
  const descDeduplicated = await call('PATCH', '/api/outline', { version: descUpdated.data.outlineVersion, items: descUpdatedItems });
  check('retrying the same description update is deduplicated', descDeduplicated.status === 200 && descDeduplicated.data.deduplicated === true && descDeduplicated.data.written === false, descDeduplicated.data);
  const renamed = await call('PATCH', '/api/outline', { version: descUpdated.data.outlineVersion, items: [...descUpdatedItems.slice(0, 2), { no: '2-1', title: 'Mix in noise', type: 'report' }, { no: '2-2', title: 'Predict noise', type: 'report' }, { no: '4', title: 'Sampling', type: 'report' }] });
  const editedItems = (await call('GET', '/api/outline')).data.items;
  check('an edit renames, adds and renumbers while keeping the statuses it had', renamed.status === 200 && editedItems.map(item => item.no).join() === '1,2,2-1,2-2,4' && editedItems[2].title === 'Mix in noise' && editedItems[2].status === 'done' && editedItems[4].status === 'pending', editedItems);
  check('an edit dropping an item is refused', (await call('PATCH', '/api/outline', { version: renamed.data.outlineVersion, items: items.slice(0, 2) })).status === 400);
  check('an edit renumbering an item that has started is refused', (await call('PATCH', '/api/outline', { version: renamed.data.outlineVersion, items: [{ no: '1', title: 'Basics' }, { no: '2', title: 'Training' }, { no: '2-9', title: 'Mix in noise' }, { no: '2-2', title: 'Predict noise' }, { no: '4', title: 'Sampling' }] })).status === 400);
  check('agents cannot clear the outline', (await call('PATCH', '/api/outline', { done: true })).status === 400 && (await call('DELETE', '/api/outline')).status === 403);
  check('the user clears it from the page, and then a new outline is allowed', (await call('DELETE', '/api/outline', undefined, ui)).status === 200 && (await call('GET', '/api/outline')).data.items.length === 0);
  const restarted = await call('PATCH', '/api/outline', { items: [{ no: '1', title: 'a', type: 'report', description: 'Survives restart' }] });
  check('a new outline gets a version never used before', restarted.data.outlineVersion > renamed.data.outlineVersion && (await call('GET', '/api/state')).data.outline.length === 1, restarted.data.outlineVersion);

  const countBeforeRestart = (await call('GET', '/api/state')).data.entryCount;
  await stopServer(server, 250);
  server = runServer();
  await server.ready;
  base = server.url();
  const afterRestart = (await call('GET', '/api/state')).data;
  check('state survives restart, including outline item description', afterRestart.entryCount === countBeforeRestart && afterRestart.questionMode === 'raw' && afterRestart.maxResponseChars === 1200 && afterRestart.pin?.target === multi.data.entry.id && afterRestart.outline.length === 1 && afterRestart.outline[0].description === 'Survives restart', JSON.stringify(afterRestart));
  check('a multi-place edit keeps its changes across a restart', (await call('GET', `/api/entries/${multi.data.entry.id}`)).data.entry.patches?.length === 2);

  const stream = await fetch(base + '/api/events');
  const reader = stream.body.getReader();
  const readMessage = async () => {
    let text = '';
    while (!text.includes('\n\n')) text += new TextDecoder().decode((await reader.read()).value);
    return JSON.parse(/data: (.*)/.exec(text)[1]);
  };
  const opened = await readMessage();
  check('events stream starts with the current head', stream.headers.get('content-type').startsWith('text/event-stream') && typeof opened.head === 'string', opened);
  const pushed = readMessage();
  const written = await call('POST', '/api/entries', { kind: 'question', rawBody: 'pushed?', cleanedBody: 'pushed?' });
  check('a write pushes the new head to open streams', (await pushed).head === written.data.sync.head);
  await reader.cancel();
  await call('POST', '/api/entries', { kind: 'report', body: 'pushed' });
  const all = (await call('GET', '/api/entries?limit=1000')).data.entries;
  const lastTwo = await call('GET', '/api/entries?last=2');
  check('entries?last reports older entries with hasBefore', lastTwo.data.hasBefore === true && lastTwo.data.entries.at(-1).id === all.at(-1).id);
  const older = await call('GET', `/api/entries?before=${lastTwo.data.entries[0].id}&limit=2`);
  check('entries?before returns the entries right before the given one', older.data.entries.map(entry => entry.id).join() === all.slice(-4, -2).map(entry => entry.id).join(), older.data);
  const oldest = await call('GET', `/api/entries?before=${all[1].id}&limit=5`);
  check('entries?before at the start returns what exists and no hasBefore', oldest.data.entries.length === 1 && oldest.data.hasBefore === false, oldest.data);
  // replyTo threads come only from older records now; the filter still works.
  const threaded = await call('GET', `/api/entries?replyTo=${docId}&limit=1000`);
  check('entries?replyTo lists only replies to that entry', threaded.status === 200 && threaded.data.entries.every(entry => entry.replyTo === docId), threaded.data);
  const page = await (await fetch(base + '/')).text();
  check('the page carries no transcript data', !page.includes('initial-data') && !page.includes(all.at(-1).id + '"'));
  check('only / serves the page', (await fetch(base + '/anything.html')).status === 404);
  // Two agents share one thread: A answers 1 and 2, B joins with answer 3,
  // then A answers 4 and must learn about 3 only.
  const agentReset = await call('POST', '/api/reset', { confirm: true });
  check('an agent cannot reset; it is told the user has a button for it', agentReset.status === 400 && /Reset button/.test(agentReset.data.error), agentReset.data);
  await call('POST', '/api/reset', { confirm: true }, asPage);
  const ask = (text, knownHead) => call('POST', '/api/entries', { kind: 'question', rawBody: text, cleanedBody: text, knownHead });
  const reply = (text, knownHead) => call('POST', '/api/entries', { kind: 'report', body: text, knownHead });
  const a1q = await ask('A q1');
  check('multi-agent: the first agent on an empty thread sees nothing', a1q.data.sync.status === 'none' && a1q.data.sync.unseen.length === 0, a1q.data.sync);
  const a1 = await reply('A answer 1', a1q.data.sync.head);
  const a2q = await ask('A q2', a1.data.sync.head);
  const a2 = await reply('A answer 2', a2q.data.sync.head);
  check('multi-agent: A does not get its own answer back', a2.data.sync.status === 'current' && a2.data.sync.unseen.length === 0, a2.data.sync);
  const b3q = await ask('B q3');
  const b3Bodies = b3q.data.sync.unseen.map(event => event.body);
  check('multi-agent: B joining without a head sees the thread so far but not the reset or its own', b3q.data.sync.status === 'none' && b3Bodies.join('|') === 'A q1|A answer 1|A q2|A answer 2' && b3q.data.next.includes('conversation so far'), b3q.data.sync);
  const b3 = await reply('B answer 3', b3q.data.sync.head);
  const a4q = await ask('A q4', a2.data.sync.head);
  check('multi-agent: A learns only what B added', a4q.data.sync.status === 'behind' && a4q.data.sync.unseen.map(event => event.body).join('|') === 'B q3|B answer 3', a4q.data.sync);
  const a4 = await reply('A answer 4', a4q.data.sync.head);
  const b5q = await ask('B q5', b3.data.sync.head);
  check('multi-agent: B learns only what A added', b5q.data.sync.unseen.map(event => event.body).join('|') === 'A q4|A answer 4', b5q.data.sync);
  await reply('B answer 5', b5q.data.sync.head);
  // ---------- who wrote it ----------
  const register = model => call('POST', '/api/agents', { model });
  const asAgent = async (token, method, url, body) => call(method, url, body, { 'X-Ineedbetterui-Agent': token });
  const one = (await register('claude-opus-5')).data;
  const two = (await register('claude-opus-5')).data;
  const geminiAgent = (await register('gemini-3.8-flash')).data;
  check('registering gives a name from the model and an animal', /^claude-[a-z]+$/.test(one.agent), one);
  check('registering gemini model gives gemini family and animal', /^gemini-[a-z]+$/.test(geminiAgent.agent), geminiAgent);
  check('a second agent of the same model gets a different name and token', two.agent !== one.agent && two.token !== one.token, two);
  check('a write with no identity is refused with 401', (await fetch(base + '/api/entries', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'question', rawBody: 'x', cleanedBody: 'x' }) })).status === 401);
  check('an unknown token is refused', (await asAgent('nope', 'POST', '/api/entries', { kind: 'question', rawBody: 'x', cleanedBody: 'x' })).status === 401);
  check('reading needs no identity', (await fetch(base + '/api/state')).status === 200);

  const mine = await asAgent(one.token, 'POST', '/api/entries', { kind: 'question', rawBody: 'who?', cleanedBody: 'Who is there?' });
  check('an entry records the name of whoever wrote it', mine.data.entry.agent === one.agent, mine.data.entry);
  check('the open answer belongs to that agent', mine.data.state.answering.agent === one.agent, mine.data.state.answering);
  const intruder = await asAgent(two.token, 'POST', '/api/entries', { kind: 'report', body: 'not mine' });
  check("another agent cannot answer someone else's question, and is told who is", intruder.status === 409 && intruder.data.error.includes(one.agent), intruder.data.error);
  check("another agent cannot report progress on it either", (await asAgent(two.token, 'POST', '/api/progress', { text: 'meddling' })).status === 409);
  const cutIn = await asAgent(two.token, 'POST', '/api/entries', { kind: 'question', rawBody: 'mine now', cleanedBody: 'Mine now.' });
  check('another agent cannot ask over this answer, and is told who is answering', cutIn.status === 409 && cutIn.data.error.includes(one.agent) && /only when the user asks/.test(cutIn.data.error), cutIn.data.error);
  const again = await asAgent(one.token, 'POST', '/api/entries', { kind: 'question', rawBody: 'actually', cleanedBody: 'Actually, never mind that.' });
  check('the agent answering may add to it, which is what an interrupted answer looks like', again.status === 201 && again.data.state.answering.agent === one.agent, again.data.state.answering);
  await asAgent(one.token, 'POST', '/api/progress', { text: 'still here' });
  check('a new message clears what the agent last said it was doing', (await asAgent(one.token, 'POST', '/api/entries', { kind: 'question', rawBody: 'and', cleanedBody: 'And one more.' })).data.state.answering.progress === null);
  const ours = await asAgent(one.token, 'POST', '/api/entries', { kind: 'report', body: 'mine' });
  check('the agent answering replies and the answer is free again', ours.status === 201 && ours.data.entry.agent === one.agent && ours.data.state.answering.open === false, ours.data.state.answering);
  // An agent that lost its context asks who is registered and how far each got.
  const connected = (await call('GET', '/api/agents')).data;
  const listed = connected.agents.find(agent => agent.name === one.agent);
  check('the registry says who is registered and how far each one got', listed?.questions === 3 && listed.answering === false && listed.model === 'claude-opus-5' && listed.lastTurn === undefined, connected);
  check('the registry hands out no tokens', !JSON.stringify(connected).includes(one.token), connected);

  const registry = JSON.parse(fs.readFileSync(path.join(path.dirname(dataFile), 'project.json'), 'utf8'));
  check('registrations are kept in project.json, not the transcript', Object.values(registry.agents).some(agent => agent.name === one.agent && agent.lastSeenAt) && !fs.readFileSync(dataFile, 'utf8').includes('"t":"agent"'), Object.keys(registry.agents).length);
  check('the page is the user, and says so with the same header', (await call('POST', '/api/pin', { target: ours.data.entry.id }, asPage)).data.state.pin.source === 'user');
  await call('POST', '/api/pin', { target: null }, asPage);

  // An agent that knows nothing yet, and one every tenth question, is told again
  // what recording is: a long conversation loses the instructions it read once.
  const fresh = (await register('gpt-5-codex')).data;
  const firstWrite = await asAgent(fresh.token, 'POST', '/api/entries', { kind: 'question', rawBody: 'hello', cleanedBody: 'Hello.' });
  check('a first write reminds the agent what recording is', firstWrite.data.next.includes('Reminder: record every user message'), firstWrite.data.next);
  await asAgent(fresh.token, 'POST', '/api/entries', { kind: 'report', body: 'answer', knownHead: firstWrite.data.sync.head });
  let head = null;
  for (let n = 2; n <= 10; n += 1) {
    const question = await asAgent(fresh.token, 'POST', '/api/entries', { kind: 'question', rawBody: 'q' + n, cleanedBody: 'Q' + n, knownHead: head });
    head = question.data.sync.head;
    const reply = await asAgent(fresh.token, 'POST', '/api/entries', { kind: 'report', body: 'a' + n, knownHead: head });
    head = reply.data.sync.head;
    if (n === 9) check('an agent in step is not reminded on every question', !reply.data.next.includes('Reminder:'), reply.data.next);
    if (n === 10) check('every tenth question says the rule again', reply.data.next.includes('Reminder: record every user message'), reply.data.next);
  }

  const asked = await call('POST', '/api/entries', { kind: 'question', rawBody: 'hint q', cleanedBody: 'hint q' });
  check('write response reminds to send knownHead', asked.data.next.includes('knownHead'), asked.data.next);
  check('after a question the hint asks for the reply', asked.data.next.includes('Record your reply'), asked.data.next);
  check('the hint says how to pick the reply kind', /first kind that fits: error .* decision .* done .* report .* other/.test(asked.data.next), asked.data.next);
  const answered = await call('POST', '/api/entries', { kind: 'report', body: 'answer', knownHead: asked.data.sync.head });
  check('after the reply the hint asks for the next question and offers an older message batch when needed', answered.data.next.includes("When the user's next message arrives") && answered.data.next.includes('ineedbetterui messages --beforeHead') && !answered.data.next.includes('knownHead'), answered.data.next);
  const linesBefore = fs.readFileSync(dataFile, 'utf8').trim().split('\n').length;
  // An answer the agent stops giving: the user ends it from the page, and the
  // question keeps the mark so the conversation does not read as finished.
  const abandoned = await call('POST', '/api/entries', { kind: 'question', rawBody: 'are you there?', cleanedBody: 'Are you there?' });
  const waitingAtCancel = call('POST', '/api/progress', { text: 'checking', wait: true });
  check('an agent cannot cancel an answer itself', (await call('POST', '/api/answer/cancel', {})).status === 400);
  check('the old cancel endpoint says where it went', (await call('POST', '/api/turn/cancel', {}, asPage)).data.error?.includes('/api/answer/cancel'));
  const cancelled = await call('POST', '/api/answer/cancel', {}, asPage);
  check('the user cancels the open answer from the page', cancelled.status === 200 && cancelled.data.state.answering.open === false && cancelled.data.state.answering.cancelled === abandoned.data.entry.id, cancelled.data.state.answering);
  check('the cancel response says the question takes no reply', /takes no reply/.test(cancelled.data.next), cancelled.data.next);
  const toldCancelled = (await waitingAtCancel).data;
  check('an open wait ends at once with the cancellation, telling the agent to stop', toldCancelled.waited === 'cancelled' && toldCancelled.next.includes(abandoned.data.entry.id) && /Stop working/.test(toldCancelled.next), toldCancelled);
  check('cancelling with no open answer is refused', (await call('POST', '/api/answer/cancel', {}, asPage)).status === 409);
  const late = await call('POST', '/api/entries', { kind: 'report', body: 'sorry, here it is' });
  check('a reply to a cancelled question is refused and told why', late.status === 409 && /cancelled the answer/.test(late.data.error), late.data.error);
  check('progress on a cancelled question is refused too', (await call('POST', '/api/progress', { text: 'still going' })).status === 409);
  const marked = (await call('GET', '/api/entries/' + abandoned.data.entry.id)).data;
  check('the cancelled question carries the mark', (marked.entry || marked).cancelled === true, marked);
  check('the cancellation is on the chain, so agents see it in sync', fs.readFileSync(dataFile, 'utf8').includes('"t":"cancel"'));
  const afterCancel = await call('POST', '/api/entries', { kind: 'question', rawBody: 'next one', cleanedBody: 'Next one.' });
  check('the next question is accepted after a cancelled answer', afterCancel.status === 201);
  const taken = await call('POST', '/api/answer/cancel', { question: abandoned.data.entry.id }, asPage);
  check('a cancel for a question the answer has moved on from is refused', taken.status === 409 && taken.data.error.includes(afterCancel.data.entry.id) && (await call('GET', '/api/state')).data.answering.open === true, taken.data);
  await call('POST', '/api/entries', { kind: 'report', body: 'answer' });
  // A question left waiting longer than the lock: written straight into the
  // transcript with an old time, then read back by a restarted server.
  const staleId = 'a-900';
  fs.appendFileSync(dataFile, JSON.stringify({ t: 'entry', id: staleId, kind: 'question', time: new Date(Date.now() - 20 * 60 * 1000).toISOString(), heading: '', body: 'still there?', rawBody: 'still there?', cleanedBody: 'still there?', questionMode: 'cleaned', agent: afterCancel.data.entry.agent }) + '\n');
  await stopServer(server);
  server = runServer(); await server.ready; base = server.url();
  check('past the lock the answer no longer shows as open', (await call('GET', '/api/state')).data.answering.open === false);
  const lateCancel = await call('POST', '/api/answer/cancel', { question: staleId }, asPage);
  check('the user can still cancel an answer past the 10-minute lock', lateCancel.status === 200 && lateCancel.data.state.answering.cancelled === staleId, lateCancel.data);

  // ---------- links to project files ----------
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src', 'app.js'), 'const a = 1;\nconst b = 2;\n');
  fs.writeFileSync(path.join(dir, 'secret.env'), 'TOKEN=1\n');
  fs.writeFileSync(path.join(dir, 'image.bin'), Buffer.from([1, 0, 2]));
  await call('POST', '/api/entries', { kind: 'question', rawBody: 'where?', cleanedBody: 'Where?' });
  await call('POST', '/api/entries', { kind: 'report', body: 'See [app.js:2](file:src/app.js#L2), [the image](file:./image.bin) and [gone](file:src/gone.js).' });
  const viewed = await call('GET', '/api/local?path=' + encodeURIComponent('src/app.js'));
  check('a linked project file can be read for the page viewer', viewed.status === 200 && viewed.data.content === 'const a = 1;\nconst b = 2;\n' && viewed.data.path === 'src/app.js', viewed.data);
  check('a link written with ./ or backslashes names the same file', (await call('GET', '/api/local?path=' + encodeURIComponent('src\\app.js'))).status === 200);
  check('a project file no entry links to cannot be read', (await call('GET', '/api/local?path=secret.env')).status === 404);
  check('a path out of the project is refused', (await call('GET', '/api/local?path=' + encodeURIComponent('../outside.txt'))).status === 400);
  check('a binary file is not shown as text', (await call('GET', '/api/local?path=image.bin')).status === 400);
  check('a linked file that no longer exists is not found', (await call('GET', '/api/local?path=src/gone.js')).status === 404);
  const openedLocal = await call('POST', '/api/local/open', { path: 'src/app.js', line: 2 }, asPage);
  check('with no editor, opening says so and the page falls back to the viewer', openedLocal.status === 200 && openedLocal.data.opened === false && /No editor/.test(openedLocal.data.reason), openedLocal.data);
  check('only the page opens files in the editor, not an agent', (await call('POST', '/api/local/open', { path: 'src/app.js' })).status === 400);
  check('the page cannot open a file no entry links to', (await call('POST', '/api/local/open', { path: 'secret.env' }, asPage)).status === 404);

  // ---------- files the agent hands to the user ----------
  const fileText = '보고서 (draft)\n<script>alert(1)</script>\n';
  const attached = await call('POST', '/api/files', { name: 'report (1).html', content: Buffer.from(fileText).toString('base64') });
  const fileInfo = attached.data.file || {};
  check('attaching a file returns a download link and a ready Markdown link', attached.status === 201 && /^\/api\/files\/[0-9a-f]{12}\/report%20%281%29\.html$/.test(fileInfo.url) && fileInfo.markdown === `[report (1).html](${fileInfo.url})` && fileInfo.size === Buffer.byteLength(fileText), attached.data);
  check('the copy is kept under the records folder', fs.readFileSync(path.join(path.dirname(dataFile), 'files', fileInfo.id, 'report (1).html'), 'utf8') === fileText);
  const download = await fetch(base + fileInfo.url);
  check('the link downloads the same bytes as an attachment, never as a page', download.status === 200 && await download.text() === fileText && download.headers.get('content-type') === 'application/octet-stream' && /^attachment; filename\*=UTF-8''report%20\(1\)\.html$/.test(download.headers.get('content-disposition')) && download.headers.get('x-content-type-options') === 'nosniff', Object.fromEntries(download.headers));
  const reattached = await call('POST', '/api/files', { name: 'report (1).html', content: Buffer.from(fileText).toString('base64') });
  check('the same file attached again returns the first copy', reattached.status === 200 && reattached.data.deduplicated === true && reattached.data.written === false && reattached.data.file.id === fileInfo.id && fs.readdirSync(path.join(path.dirname(dataFile), 'files')).length === 1, reattached.data);
  const changedFile = await call('POST', '/api/files', { name: 'report (1).html', content: Buffer.from(fileText + 'v2').toString('base64') });
  check('the same name with other bytes is a new copy', changedFile.status === 201 && changedFile.data.file.id !== fileInfo.id, changedFile.data);
  check('a file that was never attached is not found', (await fetch(base + '/api/files/000000000000/report.html')).status === 404);
  check('a path out of the files folder is not found', (await fetch(base + `/api/files/${fileInfo.id}/..%2F..%2Ftranscript.jsonl`)).status === 404 && (await fetch(base + `/api/files/${fileInfo.id}/x/y`)).status === 404);
  check('a name with folders is refused', (await call('POST', '/api/files', { name: '../evil.txt', content: '' })).status === 400);
  check('attaching needs an agent token', (await fetch(base + '/api/files', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'a.txt', content: '' }) })).status === 401);

  check('reset without confirm rejected', (await call('POST', '/api/reset', {}, asPage)).status === 400);
  await call('POST', '/api/entries', { kind: 'question', rawBody: 'wait', cleanedBody: 'wait' });
  check('reset is refused while an answer is open', (await call('POST', '/api/reset', { confirm: true }, asPage)).status === 409);
  await call('POST', '/api/entries', { kind: 'report', body: 'ok' });
  await call('PATCH', '/api/settings', { messageBatchSize: 7 });
  const settingsBeforeReset = (await call('GET', '/api/state')).data;
  const linesBeforeReset = fs.readFileSync(dataFile, 'utf8').trim().split('\n').length;
  const reset = await call('POST', '/api/reset', { confirm: true }, asPage);
  const linesAfter = fs.readFileSync(dataFile, 'utf8').trim().split('\n');
  check('reset clears current state', reset.data.state.entryCount === 0 && reset.data.state.pin === null);
  check('reset keeps settings', ['questionMode', 'maxResponseChars', 'messageBatchSize'].every(key => reset.data.state[key] === settingsBeforeReset[key]) && reset.data.state.messageBatchSize === 7, { before: settingsBeforeReset, after: reset.data.state });
  check('reset appends one line', linesAfter.length === linesBeforeReset + 1 && JSON.parse(linesAfter.at(-1)).t === 'reset');
  const raw = (method, route, headers, body) => new Promise((resolve, reject) => {
    const target = new URL(base + route);
    const request = http.request({ hostname: '127.0.0.1', port: target.port, path: route, method, headers }, response => { response.resume(); response.on('end', () => resolve(response.statusCode)); });
    request.on('error', reject);
    request.end(body);
  });
  const host = new URL(base).host;
  check('foreign Host is refused (DNS rebinding)', await raw('GET', '/api/sync', { host: 'evil.example:' + new URL(base).port }) === 403);
  check('text/plain POST is refused (cross-site form)', await raw('POST', '/api/reset', { host, 'content-type': 'text/plain' }, '{"confirm":true}') === 403);
  check('cross-origin JSON POST is refused', await raw('POST', '/api/reset', { host, 'content-type': 'application/json', origin: 'http://evil.example' }, '{"confirm":true}') === 403);
  check('localhost Host is allowed', await raw('GET', '/api/state', { host: 'localhost:' + new URL(base).port }) === 200);
  check('GET / serves the page', (await (await fetch(base + '/')).text()).includes('<title>I Need Better UI</title>'));
} finally {
  await stopServer(server, 400);
}
await removeTemp(tmp);

finish();
