import { entryPatches } from '../checks.mjs';

export async function handleMutationRoutes(req, res, url, context) {
  const runtime = () => context.runtime();
  const parts = url.pathname.split('/').filter(Boolean);

  // A question sent again while its answer is still open - a retry after a lost
  // response - is the same message, so it is not recorded twice.
  function repeatedQuestion(writer, rawBody, cleanedBody) {
    const { answering, entries } = runtime().current;
    if (!answering.open || answering.agent !== writer) return null;
    for (let index = entries.length - 1; index >= 0; index -= 1) {
      const entry = entries[index];
      if (entry.followUp) continue;
      if (entry.kind !== 'question') break;
      if (entry.agent === writer && entry.rawBody === rawBody && entry.cleanedBody === cleanedBody) return entry;
    }
    return null;
  }

  // A reply or pin edit sent again after it closed the answer - a retry after
  // a lost response - is the last entry, from the same agent with the same
  // content. Anything recorded after it makes the same text a new write.
  function repeatedReply(writer, same) {
    const { answering, entries } = runtime().current;
    const last = entries.findLast(entry => !entry.followUp);
    if (answering.open || !last || last.kind === 'question' || last.agent !== writer) return null;
    return same(last) ? last : null;
  }

  // Background work can finish after its question was answered. Its result is
  // recorded as a follow-up to that question, the one exception to one reply per
  // question, so it is accepted only for the writer's own answered question.
  function checkFollowUp(writer, body) {
    if (typeof body.followUp !== 'string' || !body.followUp) throw new Error('followUp must be the ID of the question this result belongs to, such as "a-7".');
    if (body.kind === 'question') throw new Error("followUp is for a reply. Record the user's next message as a question without it.");
    const { answering, byId } = runtime().current;
    const question = byId.get(body.followUp);
    if (question?.kind !== 'question') throw new Error(`${body.followUp} is not a question in this conversation, so nothing was recorded. followUp names the question you started the work for.`);
    if (question.agent !== writer) throw context.statusError(409, `${body.followUp} was answered by ${question.agent || 'another agent'}, so only that agent can add a follow-up to it. Nothing was recorded.`);
    if (question.cancelled) throw context.statusError(409, `The user cancelled the answer to question ${body.followUp} from the page, so it takes no follow-up. Do not record this result anywhere.`);
    if (answering.open && answering.question === body.followUp) throw context.statusError(409, `${body.followUp} is still waiting for its reply. Record this as the reply, without followUp.`);
  }

  function repeatedFollowUp(writer, followUp, same) {
    const last = runtime().current.entries.findLast(entry => entry.followUp === followUp && entry.agent === writer);
    return last && same(last) ? last : null;
  }

  function sameEdits(entry, body) {
    const sent = body.old !== undefined || body.new !== undefined ? [{ old: body.old, new: body.new }] : body.edits;
    const saved = entryPatches(entry);
    return Array.isArray(sent) && sent.length === saved.length
      && sent.every((edit, index) => edit && edit.old === saved[index].old && edit.new === saved[index].new);
  }

  if (req.method === 'POST' && url.pathname === '/api/entries') {
    try {
      const body = await context.readJson(req);
      if (!context.kinds.has(body.kind)) throw new Error('kind must be question, report, decision, error, done or other.');
      const hasBody = typeof body.body === 'string';
      const hasRaw = typeof body.rawBody === 'string';
      const hasCleaned = typeof body.cleanedBody === 'string';
      if (!hasBody && !hasRaw && !hasCleaned) throw new Error('Send body, or rawBody and cleanedBody for a question.');
      if (body.kind === 'question' && !(hasRaw && hasCleaned)) throw new Error("A question needs both rawBody (the user's words) and cleanedBody (your cleaned version, in the conversation's language).");
      const fallback = hasBody ? body.body : (hasRaw ? body.rawBody : body.cleanedBody);
      const rawBody = body.kind === 'question' ? (hasRaw ? body.rawBody : fallback) : undefined;
      const cleanedBody = body.kind === 'question' ? (hasCleaned ? body.cleanedBody : fallback) : undefined;
      const sourceBody = body.kind === 'question'
        ? (runtime().current.questionMode === 'raw' ? rawBody : cleanedBody)
        : fallback;
      const clientRef = typeof body.clientRef === 'string' && body.clientRef ? body.clientRef : '';
      context.requiredText(sourceBody, 'body');
      const heading = typeof body.heading === 'string' ? body.heading : '';
      const isFollowUp = body.followUp !== undefined;
      if (isFollowUp) checkFollowUp(res.writer, body);
      const sameReply = last => !last.revises && last.kind === body.kind && last.heading === heading && last.body === sourceBody;
      const existing = clientRef
        ? runtime().clientRefs.get(clientRef)
        : (body.kind === 'question'
          ? repeatedQuestion(res.writer, rawBody, cleanedBody)
          : isFollowUp
            ? repeatedFollowUp(res.writer, body.followUp, sameReply)
            : repeatedReply(res.writer, sameReply));
      if ( existing ) {
        await context.touchAgentOutlineClaim?.(res);
        context.writeResponse(res, 200, { written: false, deduplicated: true, entry: context.publicEntry(existing, true) }, body.knownHead, null, { brief: existing.kind === 'question' });
        return true;
      }
      const { answering } = runtime().current;
      const tutorialOpening = context.tutorial && runtime().current.entries.length === 0
        && body.kind === 'report' && res.writer && !res.fromPage;
      if (body.kind === 'question' && context.answerLocked() && answering.agent !== res.writer) {
        throw context.statusError(409, `${answering.agent} is answering right now, so this message was not recorded. Tell the user that it cannot be recorded while another agent is answering, and that they can ask you to try again once it has answered. Do not record a reply, and do not retry on your own; record the message again only when the user asks you to.`);
      }
      context.refuseFinal(body);
      if (body.kind !== 'question' && !isFollowUp && !answering.open && !tutorialOpening) {
        throw context.statusError(409, answering.cancelled
          ? `The user cancelled the answer to question ${answering.cancelled} from the page, so it takes no reply and nothing was recorded. Do not record this answer anywhere: tell the user it was cancelled, and record their next message as a question.`
          : "No question is waiting for a reply, so nothing was recorded. One question takes one reply. Record the user's next message as a question before any other step. If this is the later result of background work you started for an answered question, send it with followUp and that question's ID.");
      }
      if (!isFollowUp) context.refuseOtherAnswer(res);
      const pinned = body.kind === 'question' || isFollowUp ? null : context.activeReplyTarget();
      if (pinned) throw new Error(`Add reply is on for pinned entry ${pinned.id}: your reply edits that document. Send it to POST /api/pin/edit as old and new.`);
      if (body.kind !== 'question') context.enforceResponseLimit(sourceBody, runtime().current.maxResponseChars);
      await context.touchAgentOutlineClaim?.(res);
      const id = `a-${runtime().nextEntryNo + 1}`;
      const event = {
        t: 'entry',
        id,
        kind: body.kind,
        time: context.nowIso(),
        heading,
        body: sourceBody
      };
      if (isFollowUp) event.followUp = body.followUp;
      if (res.writer) event.agent = res.writer;
      if (body.kind !== 'question') {
        const step = context.currentOutlineNo(res);
        if (step) event.outlineNo = step;
      }
      if (body.kind === 'question') {
        event.rawBody = rawBody;
        event.cleanedBody = cleanedBody;
        event.questionMode = runtime().current.questionMode;
      }
      if (clientRef) event.clientRef = clientRef;
      const ownHash = context.appendEvent(event);
      if (res.writer && !res.fromPage) {
        context.updateAgentSession?.(res.writer, {
          ...(body.kind !== 'question' ? { status: 'online', lastError: null, lastUsedAt: context.nowIso() } : {}),
          lastSyncedHead: ownHash || runtime().head
        });
      }
      context.writeResponse(res, 201, { written: true, entry: context.publicEntry(runtime().current.byId.get(id), true) }, body.knownHead, ownHash, { brief: body.kind === 'question' });
    } catch (error) {
      context.errorResponse(res, error.status || 400, error.message, error.maxResponseChars === undefined ? {} : { maxResponseChars: error.maxResponseChars, length: error.length });
    }
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/pin/edit') {
    try {
      const body = await context.readJson(req);
      const clientRef = typeof body.clientRef === 'string' && body.clientRef ? body.clientRef : '';
      // Checked first: the edit being retried has already closed the answer and
      // may have turned Add reply off.
      const existing = clientRef
        ? runtime().clientRefs.get(clientRef)
        : repeatedReply(res.writer, last => Boolean(last.revises) && sameEdits(last, body)
          && (typeof body.heading !== 'string' || body.heading === last.heading));
      if (existing) {
        context.writeResponse(res, 200, { written: false, deduplicated: true, entry: context.publicEntry(existing, true) }, body.knownHead, null);
        return true;
      }
      const pinned = context.activeReplyTarget();
      if (!pinned) throw new Error('Add reply is off, so the pinned document cannot be edited. Do not edit it another way: reply to the user asking them to pin the reply and turn on Add reply, then make the edit when they write next.');
      if (body.body !== undefined) throw new Error('A pinned document is edited only with old and new, or edits for several places; send only the parts that change.');
      context.refuseFinal(body);
      if (!runtime().current.answering.open) throw context.statusError(409, "No question is waiting for a reply, so nothing was recorded. Record the user's next message as a question before editing again.");
      context.refuseOtherAnswer(res);
      const { document, edits } = context.applyPatch(pinned.body || '', body, 'the pinned document', `read it with GET /api/entries/${pinned.id}`);
      context.requiredText(document, 'The edited document');
      context.enforceResponseLimit(edits.map(change => change.new).join(''), runtime().current.maxResponseChars);
      await context.touchAgentOutlineClaim?.(res);
      const id = `a-${runtime().nextEntryNo + 1}`;
      const event = {
        t: 'entry', id, kind: pinned.kind, time: context.nowIso(),
        heading: typeof body.heading === 'string' ? body.heading : pinned.heading,
        body: document, revises: pinned.id, ...(edits.length === 1 ? { patch: edits[0] } : { patches: edits })
      };
      if (res.writer) event.agent = res.writer;
      const step = context.currentOutlineNo(res);
      if (step) event.outlineNo = step;
      if (clientRef) event.clientRef = clientRef;
      const ownHash = context.appendEvent(event);
      context.appendEvent({ t: 'pin', time: context.nowIso(), target: id, source: 'agent' });
      if (res.writer && !res.fromPage) {
        context.updateAgentSession?.(res.writer, {
          status: 'online',
          lastError: null,
          lastUsedAt: context.nowIso(),
          lastSyncedHead: runtime().head
        });
      }
      context.writeResponse(res, 201, { written: true, entry: context.publicEntry(runtime().current.byId.get(id), true) }, body.knownHead, ownHash);
    } catch (error) {
      context.errorResponse(res, error.status || 400, error.message, error.maxResponseChars === undefined ? {} : { maxResponseChars: error.maxResponseChars, length: error.length });
    }
    return true;
  }

  if (parts[0] === 'api' && parts[1] === 'entries' && parts[2]) {
    const id = decodeURIComponent(parts[2]);
    try {
      const entry = context.currentEntry(id);
      if (req.method === 'GET' && !parts[3]) {
        context.jsonResponse(res, 200, { ok: true, entry: context.publicEntry(entry, true) });
        return true;
      }
      if (req.method === 'POST' && (parts[3] === 'notes' || parts[3] === 'revisions')) {
        throw new Error('Recorded replies cannot be edited. To correct something, say so in a new reply; to work on a reply as a document, the user pins it and turns on Add reply, then send the change to POST /api/pin/edit.');
      }
      context.errorResponse(res, 404, 'Unsupported endpoint.');
    } catch (error) {
      context.errorResponse(res, 400, error.message, error.maxResponseChars === undefined ? {} : { maxResponseChars: error.maxResponseChars, length: error.length });
    }
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/progress') {
    try {
      const body = await context.readJson(req);
      if (typeof body.text !== 'string' || !body.text.trim()) throw new Error('text must be a non-empty string saying what you are doing.');
      if (body.text.length > 200) throw new Error('text must be 200 characters or fewer: it is one line under the conversation, not a reply.');
      const { answering } = runtime().current;
      if (!answering.open) {
        throw context.statusError(409, answering.cancelled
          ? `The user cancelled the answer to question ${answering.cancelled} from the page, so there is nothing to report progress on. Stop working on it and wait for their next message.`
          : "No question is waiting for a reply, so there is nothing to report progress on. Record the user's message first.");
      }
      context.refuseOtherAnswer(res);
      // The lock is there to free an answer nobody is working on. A progress
      // line is the agent saying it still is, so it starts the clock again: the
      // answer opens up only after ten minutes of silence, not ten minutes of work.
      if (body.wait !== undefined && typeof body.wait !== 'boolean') throw new Error('wait must be true or false.');
      await context.touchAgentOutlineClaim?.(res);
      answering.since = context.nowIso();
      runtime().progress = body.text.trim();
      runtime().stateVersion += 1;
      context.notifyWatchers();
      context.answerWatch.check();
      if (body.wait) {
        // Answered later, by the answer watch: when progress stops coming, when
        // the answer closes, or when a newer wait takes over.
        context.answerWatch.hold(answering.agent, res, result => context.jsonResponse(res, 200, { ok: true, written: false, ...result, state: context.responseState(res) }));
        return true;
      }
      context.jsonResponse(res, 200, { ok: true, written: false, state: context.responseState(res), next: 'Keep working; record your reply when you give it.' });
    } catch (error) {
      context.errorResponse(res, error.status || 400, error.message);
    }
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/pin') {
    try {
      const body = await context.readJson(req);
      if (body.target !== null && typeof body.target !== 'string') throw new Error('target must be a reply ID or null.');
      if (body.target) context.pinEntry(body.target);
      const source = res.fromPage ? 'user' : 'agent';
      const ownHash = context.appendEvent({ t: 'pin', time: context.nowIso(), target: body.target, source });
      context.writeResponse(res, 200, { written: true }, body.knownHead, ownHash);
    } catch (error) {
      context.errorResponse(res, 400, error.message);
    }
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/pin/reply') {
    try {
      const body = await context.readJson(req);
      if (typeof body.active !== 'boolean') throw new Error('This switches Add reply for the pinned entry and needs {"active": true|false}. To edit the pinned document, send old and new to POST /api/pin/edit.');
      if (body.persistent !== undefined && typeof body.persistent !== 'boolean') throw new Error('persistent must be a boolean.');
      if (body.persistent === true && !body.active) throw new Error('Persistent Add reply must be active.');
      const pinned = runtime().current.pin?.target ? context.currentEntry(runtime().current.pin.target) : null;
      if (body.active && (!pinned || pinned.kind === 'question')) throw new Error('Pin a reply before turning on Add reply.');
      const source = res.fromPage ? 'user' : 'agent';
      const ownHash = context.appendEvent({ t: 'pin-reply', time: context.nowIso(), active: body.active, persistent: body.active && body.persistent === true, target: body.active ? pinned.id : null, source });
      context.writeResponse(res, 200, { written: true }, body.knownHead, ownHash);
    } catch (error) {
      context.errorResponse(res, 400, error.message);
    }
    return true;
  }
  if (req.method === 'POST' && url.pathname === '/api/reply-target') {
    context.errorResponse(res, 400, 'This endpoint was renamed: switch Add reply with POST /api/pin/reply {"active": true|false}.');
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/turn/cancel') {
    context.errorResponse(res, 400, 'This endpoint was renamed: cancel an answer with POST /api/answer/cancel.');
    return true;
  }

  // The user's way out of an answer the agent stopped giving. Without it the
  // page can only wait for the 10-minute unlock, which says nothing.
  if (req.method === 'POST' && url.pathname === '/api/answer/cancel') {
    try {
      const body = await context.readJson(req);
      if (!res.fromPage || !context.isLoopbackRequest(req)) {
        throw new Error('Only the user cancels an answer, with the button under the conversation on this computer. Record your reply instead, or tell the user the answer can be cancelled there.');
      }
      // Also past the 10-minute lock: an answer nobody gave is what Cancel is
      // for. What the page asked to cancel must still be the open answer,
      // though, so an answer another agent has taken since is not ended.
      const { answering } = runtime().current;
      if (!answering.open) throw context.statusError(409, 'No question is waiting for a reply, so there is nothing to cancel.');
      if (body.question !== undefined && body.question !== answering.question) {
        throw context.statusError(409, `${answering.agent || 'Another agent'} is answering ${answering.question} now, so ${body.question} was not cancelled. The page shows the current answer.`);
      }
      const cancelledAgent = answering.agent;
      const ownHash = context.appendEvent({
        t: 'cancel',
        time: context.nowIso(),
        target: answering.question,
        agent: answering.agent,
        source: 'user'
      });
      if (cancelledAgent) {
        context.agentRunner?.cancelActive?.(cancelledAgent);
        context.updateAgentSession?.(cancelledAgent, {
          status: 'online',
          lastSyncedHead: ownHash || runtime().head
        });
      }
      context.writeResponse(res, 200, { written: true }, body.knownHead, ownHash);
    } catch (error) {
      context.errorResponse(res, error.status || 400, error.message);
    }
    return true;
  }

  if (req.method !== 'POST' || url.pathname !== '/api/reset') return false;
  try {
    const body = await context.readJson(req);
    if (!res.fromPage || !context.isLoopbackRequest(req)) {
      throw new Error('Only the user resets the conversation, with the Reset button in the page\'s settings on this computer. If the user asks you to reset, tell them where that button is.');
    }
    if (context.answerLocked()) throw context.statusError(409, 'An answer is in progress; reset once it has been given.');
    if (body.confirm !== true) throw new Error('Reset needs confirm:true.');
    const ownHash = context.appendEvent({ t: 'reset', time: context.nowIso() });
    context.writeResponse(res, 200, { written: true }, body.knownHead, ownHash);
  } catch (error) {
    context.errorResponse(res, error.status || 400, error.message);
  }
  return true;
}
