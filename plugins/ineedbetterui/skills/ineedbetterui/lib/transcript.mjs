import { createHash } from 'node:crypto';
import { touchOutlineClaim } from './outline.mjs';

const DEFAULT_MAX_RESPONSE_CHARS = 3_000;
const DEFAULT_MESSAGE_BATCH_SIZE = 20;
const GENESIS_HASH = '0'.repeat(16);
export const QUESTION_MODES = new Set(['cleaned', 'raw']);

// Events that only switch a current value; kept out of the hash chain.
// reply-target is the older name of pin-reply and is still read.
const STATE_EVENTS = new Set(['pin', 'pin-reply', 'reply-target', 'settings', 'broadcast', 'outline', 'outline-heartbeat', 'thread', 'thread-entry']);

function normalizeQr(value) {
  if (!value || !Number.isInteger(value.size) || value.size < 21 || value.size > 177 || typeof value.modules !== 'string') return null;
  if (value.modules.length !== value.size * value.size || /[^01]/.test(value.modules)) return null;
  return { size: value.size, modules: value.modules };
}

// Who is answering which question. A question opens it and the reply to it
// closes it; cancelled names the question the user ended from the page.
function closedAnswer(cancelled = null) {
  return { open: false, since: null, agent: null, question: null, cancelled };
}

function emptyCurrentState() {
  return {
    entries: [],
    byId: new Map(),
    threads: new Map(),
    outline: { items: [] },
    pin: null,
    pinReply: null,
    pinReplyPersistent: false,
    questionMode: 'cleaned',
    maxResponseChars: DEFAULT_MAX_RESPONSE_CHARS,
    messageBatchSize: DEFAULT_MESSAGE_BATCH_SIZE,
    broadcast: null,
    answering: closedAnswer()
  };
}

function eventEntry(event) {
  return {
    id: event.id,
    kind: event.kind,
    time: event.time,
    heading: event.heading || '',
    body: event.body || '',
    rawBody: event.rawBody,
    cleanedBody: event.cleanedBody,
    questionMode: event.questionMode,
    terminalDelivery: event.terminalDelivery,
    clientRef: event.clientRef,
    followUp: typeof event.followUp === 'string' && event.followUp ? event.followUp : undefined,
    replyTo: typeof event.replyTo === 'string' && event.replyTo ? event.replyTo : undefined,
    broadcastId: typeof event.broadcastId === 'string' && event.broadcastId ? event.broadcastId : undefined,
    broadcastUrl: typeof event.broadcastUrl === 'string' && event.broadcastUrl ? event.broadcastUrl : undefined,
    broadcastPort: Number.isInteger(event.broadcastPort) ? event.broadcastPort : undefined,
    qr: normalizeQr(event.qr) || undefined,
    outlineNo: typeof event.outlineNo === 'string' && event.outlineNo ? event.outlineNo : undefined,
    agent: typeof event.agent === 'string' && event.agent ? event.agent : undefined,
    nativeAnchor: event.nativeAnchor && typeof event.nativeAnchor === 'object' ? { ...event.nativeAnchor } : undefined,
    cancelled: event.cancelled === true ? true : undefined,
    revises: typeof event.revises === 'string' && event.revises ? event.revises : undefined,
    patch: event.patch && typeof event.patch.old === 'string' && typeof event.patch.new === 'string' ? { old: event.patch.old, new: event.patch.new } : undefined,
    patches: Array.isArray(event.patches) && event.patches.length && event.patches.every(change => change && typeof change.old === 'string' && typeof change.new === 'string') ? event.patches.map(change => ({ old: change.old, new: change.new })) : undefined,
    notes: [],
    revisions: []
  };
}

function applyEvent(current, event) {
  if (!event || typeof event !== 'object') return;
  if (event.t === 'entry' && typeof event.id === 'string') {
    const entry = eventEntry(event);
    current.entries.push(entry);
    current.byId.set(entry.id, entry);
    if (entry.broadcastUrl && entry.qr) {
      current.broadcast = {
        enabled: true,
        id: entry.broadcastId || entry.id,
        url: entry.broadcastUrl,
        port: entry.broadcastPort || null,
        entryId: entry.id
      };
    }
    // A follow-up belongs to a question answered earlier, so it neither closes
    // the answer open now nor uses up Add reply.
    if (entry.followUp) return;
    if (event.kind !== 'question' && current.pinReply) {
      if (current.pinReplyPersistent && event.revises === current.pinReply) current.pinReply = entry.id;
      else { current.pinReply = null; current.pinReplyPersistent = false; }
    }
    if (event.kind === 'question') current.answering = { open: true, since: event.time, agent: event.agent || null, question: entry.id, cancelled: null };
    else current.answering = closedAnswer();
    return;
  }
  // The user ended an answer the agent never gave. The question stays, marked,
  // so a conversation that stops mid-answer does not read as a finished one.
  // turn is the older name of cancel and is still read.
  if (event.t === 'cancel' || (event.t === 'turn' && event.open === false)) {
    const question = typeof event.target === 'string' ? current.byId.get(event.target) : null;
    if (question) question.cancelled = true;
    current.answering = closedAnswer(question ? question.id : null);
    return;
  }
  if (event.t === 'note' && current.byId.has(event.target)) {
    current.byId.get(event.target).notes.push({
      id: event.id,
      target: event.target,
      time: event.time,
      anchor: typeof event.anchor === 'string' ? event.anchor : '',
      title: typeof event.title === 'string' ? event.title : '',
      text: typeof event.text === 'string' ? event.text : ''
    });
    return;
  }
  if (event.t === 'revision' && current.byId.has(event.target)) {
    const entry = current.byId.get(event.target);
    const revision = { id: event.id, target: event.target, time: event.time, body: event.body || '' };
    entry.revisions.push(revision);
    entry.body = revision.body;
    return;
  }
  if (event.t === 'pin') {
    const target = typeof event.target === 'string' && event.target ? event.target : null;
    current.pin = { target, source: event.source === 'user' ? 'user' : 'agent' };
    if (current.pinReply && current.pinReply !== target) { current.pinReply = null; current.pinReplyPersistent = false; }
    return;
  }
  if (event.t === 'outline') {
    current.outline = { items: Array.isArray(event.items) ? event.items : [] };
    return;
  }
  if (event.t === 'outline-heartbeat' && Number.isFinite(Date.parse(event.time))) {
    touchOutlineClaim(current.outline.items, event.owner, event.time);
    return;
  }
  if (event.t === 'pin-reply' || event.t === 'reply-target') {
    const target = typeof event.target === 'string' && event.target ? event.target : null;
    const active = event.t === 'pin-reply' ? event.active === true : Boolean(target);
    if (!active || !target) {
      current.pinReply = null;
      current.pinReplyPersistent = false;
      return;
    }
    if (current.pin?.target === target && current.byId.get(target)?.kind !== 'question') {
      current.pinReply = target;
      current.pinReplyPersistent = event.persistent === true;
    }
    return;
  }
  if (event.t === 'settings') {
    if (QUESTION_MODES.has(event.questionMode)) current.questionMode = event.questionMode;
    if (Number.isInteger(event.maxResponseChars) && event.maxResponseChars >= 0) current.maxResponseChars = event.maxResponseChars;
    const messageBatchSize = [event.messageBatchSize, event.maxUnseenEvents]
      .find(value => Number.isInteger(value) && value >= 0);
    if (messageBatchSize !== undefined) current.messageBatchSize = messageBatchSize;
  }
  if (event.t === 'broadcast') {
    current.broadcast = event.enabled === true
      ? { enabled: true, url: event.url || null, port: Number.isInteger(event.port) ? event.port : null }
      : null;
    return;
  }
  if (event.t === 'thread' && typeof event.id === 'string') {
    const existing = current.threads.get(event.id);
    if (existing) {
      if (typeof event.anchorEntryId === 'string' && event.anchorEntryId) existing.anchorEntryId = event.anchorEntryId;
      if (typeof event.anchorHead === 'string' && event.anchorHead) existing.anchorHead = event.anchorHead;
      if (typeof event.title === 'string') existing.title = event.title;
      if (typeof event.tool === 'string' && event.tool) existing.tool = event.tool;
      if (typeof event.model === 'string') existing.model = event.model;
      if (typeof event.effort === 'string') existing.effort = event.effort;
      if (typeof event.contextMode === 'string') existing.contextMode = event.contextMode;
      if (Number.isSafeInteger(event.cachedInputTokens)) existing.cachedInputTokens = event.cachedInputTokens;
      if (typeof event.agent === 'string' && event.agent) existing.agent = event.agent;
      if (typeof event.nativeSessionId === 'string' && event.nativeSessionId) existing.nativeSessionId = event.nativeSessionId;
      else if (event.nativeSessionId === null) existing.nativeSessionId = null;
      return;
    }
    current.threads.set(event.id, {
      id: event.id,
      anchorEntryId: typeof event.anchorEntryId === 'string' ? event.anchorEntryId : '',
      anchorHead: typeof event.anchorHead === 'string' && event.anchorHead ? event.anchorHead : null,
      title: typeof event.title === 'string' ? event.title : '',
      tool: typeof event.tool === 'string' && event.tool ? event.tool : null,
      model: typeof event.model === 'string' ? event.model : '',
      effort: typeof event.effort === 'string' ? event.effort : '',
      contextMode: event.contextMode || null,
      cachedInputTokens: Number.isSafeInteger(event.cachedInputTokens) ? event.cachedInputTokens : null,
      agent: typeof event.agent === 'string' && event.agent ? event.agent : null,
      nativeSessionId: typeof event.nativeSessionId === 'string' && event.nativeSessionId ? event.nativeSessionId : null,
      time: typeof event.time === 'string' ? event.time : '',
      entries: [],
      answering: { open: false, since: null, agent: null }
    });
    return;
  }
  if (event.t === 'thread-entry' && typeof event.id === 'string' && typeof event.threadId === 'string') {
    const thread = current.threads.get(event.threadId);
    if (!thread) return;
    const entry = {
      id: event.id,
      threadId: event.threadId,
      kind: typeof event.kind === 'string' ? event.kind : 'other',
      body: typeof event.body === 'string' ? event.body : '',
      agent: typeof event.agent === 'string' && event.agent ? event.agent : null,
      time: typeof event.time === 'string' ? event.time : ''
    };
    thread.entries.push(entry);
    if (entry.kind === 'question') {
      thread.answering = { open: true, since: entry.time || null, agent: thread.agent || entry.agent || null };
    } else {
      thread.answering = { open: false, since: null, agent: null };
    }
  }
}

function emptyRuntime() {
  return {
    current: emptyCurrentState(),
    allEntries: new Map(),
    clientRefs: new Map(),
    nextEntryNo: 0,
    nextThreadNo: 0,
    nextThreadEntryNo: 0,
    events: [],
    head: GENESIS_HASH,
    hashIndex: new Map([[GENESIS_HASH, -1]]),
    fileBytes: Buffer.alloc(0),
    lastResetIndex: -1,
    outlineVersion: 0,
    stateVersion: 0,
    progress: null,
    questionCount: new Map()
  };
}

export function ingestLine(rt, line) {
  if (!line.trim()) return;
  let event = null;
  try {
    event = JSON.parse(line);
  } catch {}
  if (event && typeof event === 'object' && STATE_EVENTS.has(event.t)) {
    rt.stateVersion += 1;
    if (event.t === 'outline') rt.outlineVersion += 1;
    if (event.t === 'thread' && typeof event.id === 'string') {
      const match = /^t-(\d+)$/.exec(event.id);
      if (match) rt.nextThreadNo = Math.max(rt.nextThreadNo, Number(match[1]));
    }
    if (event.t === 'thread-entry' && typeof event.id === 'string') {
      const match = /^te-(\d+)$/.exec(event.id);
      if (match) rt.nextThreadEntryNo = Math.max(rt.nextThreadEntryNo, Number(match[1]));
    }
    applyEvent(rt.current, event);
    return;
  }
  rt.head = createHash('sha256').update(`${rt.head}\n${line}`).digest('hex').slice(0, 16);
  rt.hashIndex.set(rt.head, rt.events.length);
  if (!event || typeof event !== 'object') {
    rt.events.push({ hash: rt.head, event: null });
    return;
  }
  rt.events.push({ hash: rt.head, event });
  if (event.t === 'entry' && typeof event.id === 'string') {
    const match = /^a-(\d+)$/.exec(event.id);
    if (match) rt.nextEntryNo = Math.max(rt.nextEntryNo, Number(match[1]));
    const entry = eventEntry(event);
    rt.allEntries.set(entry.id, entry);
    if (typeof entry.clientRef === 'string' && entry.clientRef) rt.clientRefs.set(entry.clientRef, entry);
    if (event.kind === 'question' && event.agent) {
      rt.questionCount.set(event.agent, (rt.questionCount.get(event.agent) || 0) + 1);
    }
  }
  if (event.t === 'reset') rt.outlineVersion += 1;
  if (event.t === 'reset') {
    rt.lastResetIndex = rt.events.length - 1;
    const { current } = rt;
    current.entries = [];
    current.byId = new Map();
    current.threads.clear();
    current.outline = { items: [] };
    current.pin = null;
    current.pinReply = null;
    current.pinReplyPersistent = false;
    current.broadcast = null;
    current.answering = closedAnswer();
    rt.questionCount = new Map();
    rt.clientRefs = new Map();
    return;
  }
  applyEvent(rt.current, event);
}

export function loadRuntime(bytes = Buffer.alloc(0)) {
  const rt = emptyRuntime();
  for (const line of bytes.toString('utf8').split(/\r?\n/)) ingestLine(rt, line);
  rt.fileBytes = bytes;
  return rt;
}
