import { entryPatches } from './checks.mjs';
import { outlineStepHint } from './outline.mjs';

// What an agent must keep doing for the whole conversation, said again now and
// then. Instructions read once are the first thing a long conversation loses,
// and the server has no other way to reach an agent that has forgotten them.
const REMINDER = 'Reminder: record every user message as a question as your first action, before any other step, and every reply you give, nothing else. If context is insufficient and sync.messageBatch.hasMore, request older messages with "ineedbetterui messages --beforeHead <sync.messageBatch.beforeHead>" and continue with nextBeforeHead while hasMore. If you have lost your place, run "ineedbetterui status".';
const REMINDER_EVERY = 10;
// The one line every response to an agent carries; the full REMINDER above
// stays occasional so the repeated part costs little.
export const SHORT_REMINDER = 'Record each user message as a question first and each reply you give.';

export function questionBody(entry, mode) {
  const wanted = mode === 'raw' ? entry.rawBody : entry.cleanedBody;
  return (typeof wanted === 'string' && wanted) || entry.body || '';
}

function eventSummary(runtime, { hash, event }) {
  if (!event) return { hash, t: 'invalid' };
  const item = { hash, t: event.t, time: event.time };
  if (event.t === 'entry') {
    Object.assign(item, { id: event.id, kind: event.kind, heading: event.heading || '' });
    if (event.followUp) item.followUp = event.followUp;
    if (event.replyTo) item.replyTo = event.replyTo;
    if (event.broadcastUrl) item.broadcastUrl = event.broadcastUrl;
    if (event.outlineNo) item.outlineNo = event.outlineNo;
    if (event.agent) item.agent = event.agent;
    if (event.revises && event.patch) return Object.assign(item, { revises: event.revises, old: event.patch.old, new: event.patch.new });
    if (event.revises && entryPatches(event).length) return Object.assign(item, { revises: event.revises, edits: entryPatches(event).map(change => ({ old: change.old, new: change.new })) });
    if (event.kind === 'question') return Object.assign(item, { body: questionBody(event, runtime.current.questionMode), questionMode: runtime.current.questionMode });
    return Object.assign(item, { body: event.body || '' });
  }
  if (event.t === 'note') {
    return Object.assign(item, { id: event.id, target: event.target, anchor: event.anchor || '', title: event.title || '', text: event.text || '' });
  }
  if (event.t === 'revision') {
    Object.assign(item, { id: event.id, target: event.target });
    return Object.assign(item, { body: event.body || '' });
  }
  if (event.t === 'cancel' || event.t === 'turn') return Object.assign(item, { t: 'cancel', target: event.target || null, agent: event.agent || null, cancelledBy: event.source || 'user' });
  if (event.t === 'broadcast') return Object.assign(item, { enabled: event.enabled === true, url: event.url || null, port: event.port || null });
  if (event.t === 'settings') {
    for (const key of ['questionMode', 'maxResponseChars']) if (key in event) item[key] = event[key];
    const messageBatchSize = [event.messageBatchSize, event.maxUnseenEvents]
      .find(value => Number.isInteger(value) && value >= 0);
    if (messageBatchSize !== undefined) item.messageBatchSize = messageBatchSize;
  }
  return item;
}

export function syncResult(runtime, knownHead, { ownHash = null, limit } = {}) {
  const result = { head: runtime.head, eventCount: runtime.events.length };
  const known = typeof knownHead === 'string' ? runtime.hashIndex.get(knownHead) : undefined;
  const index = known ?? runtime.lastResetIndex;
  const later = runtime.events.slice(index + 1).filter(item => item.hash !== ownHash);
  const cap = limit ?? runtime.current.messageBatchSize;
  const messages = later.filter(item => item.event?.t === 'entry');
  const firstVisibleMessage = cap > 0 && messages.length > cap ? messages[messages.length - cap] : messages[0];
  const shown = cap > 0 && messages.length > cap ? later.slice(later.indexOf(firstVisibleMessage)) : later;
  const visibleMessages = shown.filter(item => item.event?.t === 'entry');
  const batchAnchor = visibleMessages[0]?.hash || ownHash || runtime.head;
  const batchAnchorIndex = runtime.hashIndex.get(batchAnchor);
  const hasMoreMessages = batchAnchorIndex !== undefined
    && batchAnchorIndex > runtime.lastResetIndex
    && runtime.events.slice(runtime.lastResetIndex + 1, batchAnchorIndex).some(item => item.event?.t === 'entry');
  let status = later.length ? 'behind' : 'current';
  if (known === undefined) status = typeof knownHead === 'string' && knownHead ? 'unknown' : 'none';
  return {
    ...result,
    status,
    unseenCount: later.length,
    truncated: shown.length < later.length,
    unseen: shown.map(item => eventSummary(runtime, item)),
    messageBatch: {
      count: visibleMessages.length,
      hasMore: hasMoreMessages,
      beforeHead: hasMoreMessages ? batchAnchor : null
    }
  };
}

export function messagesBeforeHead(runtime, beforeHead, limit) {
  const anchorIndex = runtime.hashIndex.get(beforeHead);
  if (typeof beforeHead !== 'string' || !beforeHead || anchorIndex === undefined) {
    return { status: 400, error: 'beforeHead must be a head hash returned by sync or a previous message batch.' };
  }
  if (anchorIndex < runtime.lastResetIndex) {
    return { status: 409, error: 'The conversation was reset after this beforeHead. Start from the current sync head.' };
  }
  if (anchorIndex === runtime.lastResetIndex) {
    return { status: 200, batch: { beforeHead, messages: [], count: 0, hasMore: false, nextBeforeHead: null } };
  }
  const earlier = runtime.events
    .slice(runtime.lastResetIndex + 1, anchorIndex)
    .filter(item => item.event?.t === 'entry');
  const selected = limit > 0 ? earlier.slice(-limit) : earlier;
  const messages = selected.map(item => {
    const entry = runtime.current.byId.get(item.event.id);
    return entry ? { hash: item.hash, ...publicEntry(entry, true, runtime.current.questionMode) } : null;
  }).filter(Boolean);
  const hasMore = messages.length < earlier.length;
  return {
    status: 200,
    batch: {
      beforeHead,
      messages,
      count: messages.length,
      hasMore,
      nextBeforeHead: hasMore ? selected[0].hash : null
    }
  };
}

export function nextHint(runtime, writer, sync, replyTarget = null, outlineItems = runtime.current.outline.items, owner = null) {
  const hints = [];
  if (sync.status === 'none' || sync.status === 'unknown') {
    if (sync.unseenCount) hints.push('sync.unseen holds the conversation so far (possibly with other agents); read it and continue from it.');
    hints.push('Send the returned sync.head as knownHead on every write.');
  } else if (sync.status === 'behind') {
    hints.push('sync.unseen holds events you have not seen (other agents or the user); take them into account.');
  }
  if (sync.messageBatch?.hasMore) hints.push(`If the current context is insufficient, request an older message batch with "ineedbetterui messages --beforeHead ${sync.messageBatch.beforeHead}". Use each batch's nextBeforeHead to continue until you have enough or hasMore is false.`);
  const last = runtime.current.entries.findLast(entry => !entry.followUp);
  const { answering } = runtime.current;
  if (answering.cancelled) {
    hints.push(`The user cancelled the answer to question ${answering.cancelled} from the page: it takes no reply. Record their next message as a question.`);
  } else if (last?.kind === 'question') {
    if (replyTarget) hints.push(`Add reply is on: your reply edits pinned entry ${replyTarget.id}. Read it with GET /api/entries/${replyTarget.id} and send the change to POST /api/pin/edit as old and new.`);
    else hints.push('Record your reply to the user when you give it, as the first kind that fits: error (something failed), decision (you need their choice), done (you carried out what was asked), report (explanation only) or other.');
    const limit = runtime.current.maxResponseChars;
    if (limit > 0) hints.push(`Keep what you write within ${limit} characters; if it does not fit, write it shorter rather than splitting it in two.`);
    hints.push('Recording that reply closes the answer. While you work, say what you are doing with POST /api/progress {"text": "..."}; it is shown to the user and not recorded. If your tool tells you when a background command ends, keep one progress --wait "..." running in the background: it ends when progress is overdue, to remind you.');
  } else if (answering.open) {
    hints.push('Record your reply to the user when you give it; it closes the answer.');
  } else {
    hints.push("When the user's next message arrives, record it as a question (rawBody + cleanedBody) before any other step: before reading files, running commands or planning the answer.");
    const answered = runtime.current.entries.findLast(entry => entry.kind === 'question' && entry.agent === writer && !entry.cancelled);
    if (answered) hints.push(`A background result that arrives later is not a user message: record what you tell the user about it with followUp "${answered.id}" (the question it belongs to).`);
  }
  const outlineHint = answering.cancelled ? null : outlineStepHint(outlineItems, answering.open, owner);
  if (outlineHint) hints.push(outlineHint);
  // On the first write of an agent that knows nothing, and every tenth question
  // after that: often enough to outlast a compaction, rare enough to ignore.
  const counted = runtime.questionCount.get(writer) || 0;
  const lost = sync.status === 'none' || sync.status === 'unknown';
  if (writer && writer !== 'user' && (lost || (counted > 0 && counted % REMINDER_EVERY === 0))) hints.push(REMINDER);
  return hints.join(' ');
}

export function answerBrief(runtime, sync, replyTarget = null, outlineItem = null) {
  const brief = {};
  const limit = runtime.current.maxResponseChars;
  if (limit > 0) brief.replyLimit = limit;
  if (replyTarget) brief.replyTo = replyTarget.id;
  if (outlineItem) {
    brief.outline = { no: outlineItem.no, title: outlineItem.title };
    if (outlineItem.description) brief.outline.description = outlineItem.description;
  }
  if (sync.unseen.length) {
    const kinds = {};
    for (const event of sync.unseen) kinds[event.t] = (kinds[event.t] || 0) + 1;
    brief.unseen = { count: sync.unseenCount ?? sync.unseen.length, kinds, in: 'sync.unseen' };
  }
  return brief;
}

export function publicEntry(entry, full = false, questionMode = 'cleaned') {
  const result = { id: entry.id, kind: entry.kind, time: entry.time, heading: entry.heading };
  if (entry.followUp) result.followUp = entry.followUp;
  if (entry.replyTo) result.replyTo = entry.replyTo;
  if (entry.revises) result.revises = entry.revises;
  if (entry.outlineNo) result.outlineNo = entry.outlineNo;
  if (entry.agent) result.agent = entry.agent;
  if (entry.cancelled) result.cancelled = true;
  if (!full) return result;
  result.body = entry.kind === 'question' ? questionBody(entry, questionMode) : entry.body;
  if (entry.patch) result.patch = { ...entry.patch };
  if (entry.patches) result.patches = entry.patches.map(change => ({ ...change }));
  result.notes = entry.notes.map(note => ({ ...note }));
  result.revisions = entry.revisions.map(revision => ({ ...revision }));
  if (entry.kind === 'question') {
    result.questionMode = questionMode;
  }
  if (entry.clientRef) result.clientRef = entry.clientRef;
  if (entry.broadcastUrl && entry.qr) {
    result.broadcastId = entry.broadcastId || entry.id;
    result.broadcastUrl = entry.broadcastUrl;
    result.broadcastPort = entry.broadcastPort;
    result.qr = { ...entry.qr };
  }
  return result;
}
