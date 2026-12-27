const ineedbetteruiEntries = (() => {
  'use strict';

  const agentColors = ['#245ac7', '#0f8f6b', '#b0602a', '#8a4fc0', '#1f7fa8', '#a8456b', '#5d7a1f', '#3f5bb5'];
  const agentDarkColors = ['#94b7ff', '#5fc79d', '#e0a06a', '#c9a6f5', '#77c6e8', '#f093b2', '#b2cc6a', '#9fb3f2'];

  function create(options) {
    const { document, root, entriesList, markdown, labels, language, getState, getEntries, setPin, setPinReply, openSideChat, decorateEntry } = options;
    const { escapeHtml, inlineMarkdown, renderMarkdown, splitMemoryCitation } = markdown;
    const rendered = new Map();
    // When each pinned entry's Add reply locked (0 while unlocked), so the lock
    // animation plays once: a redraw during it resumes it, later ones skip it.
    const replyLocked = new Map();
    const LOCK_ANIMATION_MS = 320;
    let agentView = { show: false };

    function agentColor(name) {
      let hash = 0;
      for (const character of name) hash = (hash * 31 + character.codePointAt(0)) % 100000;
      const index = hash % agentColors.length;
      return (root.dataset.theme === 'dark' ? agentDarkColors : agentColors)[index];
    }

    // The server selects question wording using the current project setting.
    function questionText(entry) {
      return entry.body || '';
    }

    // A reply's trailing memory citation is shown folded under the body. A
    // question keeps it as text: the user may be asking about the block itself.
    function memoryCitationHtml(citation) {
      const items = citation.sources.map(item => '<li><code>' + escapeHtml(item.source) + '</code>' + (item.note ? ' ' + escapeHtml(item.note) : '') + '</li>').join('');
      const rollouts = citation.rolloutIds.length ? '<p class="memory-citation-rollouts">' + citation.rolloutIds.map(id => '<code>' + escapeHtml(id) + '</code>').join(' ') + '</p>' : '';
      return '<details class="memory-citation"><summary>' + escapeHtml(labels().memorySources) + ' (' + citation.sources.length + ')</summary><ul>' + items + '</ul>' + rollouts + '</details>';
    }

    function bodyHtml(entry) {
      const text = questionText(entry);
      const citation = entry.kind === 'question' ? null : splitMemoryCitation(text);
      let html = renderMarkdown(citation ? citation.body : text);
      if (citation) html += memoryCitationHtml(citation);
      const notes = Array.isArray(entry.notes) ? entry.notes : [];
      if (!notes.length) return html;
      const pending = [];
      notes.forEach(note => {
        const content = '<aside class="note" aria-label="' + escapeHtml(labels().note) + ': ' + escapeHtml(note.anchor || '') + '"><strong>' + escapeHtml(note.title || labels().note) + '</strong>' + renderMarkdown(note.text || '') + '</aside>';
        const anchor = escapeHtml(note.anchor || '');
        if (anchor) {
          const position = html.indexOf(anchor);
          if (position >= 0) { pending.push({ position: position + anchor.length, content }); return; }
        }
        html += content;
      });
      pending.sort((a, b) => b.position - a.position);
      pending.forEach(note => { html = html.slice(0, note.position) + note.content + html.slice(note.position); });
      return html;
    }

    async function copyCodeText(text) {
      const clipboard = document.defaultView?.navigator?.clipboard;
      if (clipboard?.writeText) {
        try { await clipboard.writeText(text); return; } catch {}
      }
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.left = '-9999px';
      document.body.append(textarea);
      let copied = false;
      try {
        textarea.select();
        copied = typeof document.execCommand === 'function' && document.execCommand('copy');
      } finally { textarea.remove(); }
      if (!copied) throw new Error('Clipboard copy failed.');
    }

    function codeCopyIcon(state) {
      const ns = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(ns, 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('aria-hidden', 'true');
      svg.setAttribute('fill', 'none');
      svg.setAttribute('stroke', 'currentColor');
      svg.setAttribute('stroke-width', '1.8');
      svg.setAttribute('stroke-linecap', 'round');
      svg.setAttribute('stroke-linejoin', 'round');
      if (state === 'copied') {
        const path = document.createElementNS(ns, 'path');
        path.setAttribute('d', 'm5 12 4 4L19 6');
        svg.append(path);
      } else if (state === 'failed') {
        const path = document.createElementNS(ns, 'path');
        path.setAttribute('d', 'M7 7l10 10M17 7 7 17');
        svg.append(path);
      } else {
        const back = document.createElementNS(ns, 'rect');
        back.setAttribute('x', '8'); back.setAttribute('y', '8'); back.setAttribute('width', '13'); back.setAttribute('height', '13'); back.setAttribute('rx', '2');
        const front = document.createElementNS(ns, 'path');
        front.setAttribute('d', 'M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h3');
        svg.append(back, front);
      }
      return svg;
    }

    function addCodeCopyButtons(container) {
      container.querySelectorAll('pre.code-block').forEach(pre => {
        if (pre.parentElement?.classList.contains('code-block-wrap')) return;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'code-copy-button';
        button.append(codeCopyIcon('copy'));
        button.setAttribute('aria-label', labels().copyCode);
        button.title = labels().copyCode;
        let feedbackTimer = null;
        button.addEventListener('click', async () => {
          const code = pre.querySelector('code');
          if (!code) return;
          clearTimeout(feedbackTimer);
          try {
            await copyCodeText(code.textContent || '');
            button.dataset.state = 'copied';
            button.replaceChildren(codeCopyIcon('copied'));
          } catch {
            button.dataset.state = 'failed';
            button.replaceChildren(codeCopyIcon('failed'));
          }
          const status = button.dataset.state === 'copied' ? labels().codeCopied : labels().codeCopyFailed;
          button.setAttribute('aria-label', status);
          button.title = status;
          feedbackTimer = setTimeout(() => {
            button.replaceChildren(codeCopyIcon('copy'));
            button.setAttribute('aria-label', labels().copyCode);
            button.title = labels().copyCode;
            delete button.dataset.state;
          }, 1600);
        });
        const wrapper = document.createElement('div');
        wrapper.className = 'code-block-wrap';
        pre.parentNode.insertBefore(wrapper, pre);
        wrapper.append(button, pre);
      });
    }

    function formatTime(value) {
      try { return new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)); }
      catch { return value; }
    }

    function pinButtonIcon(active) {
      const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      icon.setAttribute('class', 'pin-symbol'); icon.setAttribute('width', '18'); icon.setAttribute('height', '18'); icon.setAttribute('viewBox', '0 0 24 24'); icon.setAttribute('fill', active ? 'currentColor' : 'none'); icon.setAttribute('stroke', 'currentColor'); icon.setAttribute('stroke-width', '1.8'); icon.setAttribute('stroke-linecap', 'round'); icon.setAttribute('stroke-linejoin', 'round'); icon.setAttribute('aria-hidden', 'true');
      const pathNode = document.createElementNS('http://www.w3.org/2000/svg', 'path'); pathNode.setAttribute('d', 'M16 3 21 8 17 9 14 12 14 16 8 10 12 10 15 7 Z M11 13 4 20'); icon.append(pathNode);
      return icon;
    }

    function pinToggleButton(entryId, active) {
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'pin-toggle'; button.dataset.active = String(active);
      const label = active ? labels().unpin : labels().pin;
      button.setAttribute('aria-label', label); button.setAttribute('title', label); button.setAttribute('aria-pressed', String(active));
      button.append(pinButtonIcon(active));
      button.addEventListener('click', () => setPin(active ? null : entryId));
      return button;
    }

    function sideChatButton(entryId) {
      const state = getState();
      const count = Number(state.threadCounts?.[entryId]) || 0;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'side-chat-toggle';
      button.dataset.entryId = entryId;
      button.dataset.count = String(count);
      const baseLabel = labels().sideChat || 'Side chat';
      const label = count > 0 ? `${baseLabel} (${count})` : baseLabel;
      const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      icon.setAttribute('viewBox', '0 0 24 24');
      icon.setAttribute('width', '16');
      icon.setAttribute('height', '16');
      icon.setAttribute('fill', 'none');
      icon.setAttribute('stroke', 'currentColor');
      icon.setAttribute('stroke-width', '1.7');
      icon.setAttribute('stroke-linecap', 'round');
      icon.setAttribute('stroke-linejoin', 'round');
      icon.setAttribute('aria-hidden', 'true');
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', 'M6 4v10a4 4 0 0 0 4 4h8m-4-4 4 4-4 4M6 9h8l4-4m-4 0h4v4');
      icon.append(path);
      button.append(icon);
      if (count) {
        const badge = document.createElement('span');
        badge.textContent = String(count);
        button.append(badge);
      }
      button.setAttribute('aria-label', label);
      button.setAttribute('title', label);
      button.addEventListener('click', () => openSideChat?.(entryId));
      return button;
    }

    // A padlock drawn open (one-shot Add reply: a double-click locks it) or
    // closed (locked). The shackle is its own path so it can drop into place.
    function lockIcon(closed) {
      const ns = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(ns, 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('aria-hidden', 'true');
      svg.setAttribute('fill', 'none');
      svg.setAttribute('stroke', 'currentColor');
      svg.setAttribute('stroke-width', '2');
      svg.setAttribute('stroke-linecap', 'round');
      svg.setAttribute('stroke-linejoin', 'round');
      svg.classList.add('reply-lock-icon', closed ? 'is-closed' : 'is-open');
      const shackle = document.createElementNS(ns, 'path');
      shackle.setAttribute('class', 'lock-shackle');
      shackle.setAttribute('d', closed ? 'M8 11V8a4 4 0 0 1 8 0v3' : 'M8 11V7a4 4 0 0 1 7.6-1.7');
      const body = document.createElementNS(ns, 'rect');
      body.setAttribute('class', 'lock-body');
      body.setAttribute('x', '5'); body.setAttribute('y', '11'); body.setAttribute('width', '14'); body.setAttribute('height', '10'); body.setAttribute('rx', '2');
      if (closed) body.setAttribute('fill', 'currentColor');
      svg.append(shackle, body);
      return svg;
    }

    function addReplyButton(targetId) {
      const state = getState();
      const active = Boolean(state.pin && state.pin.target === targetId && state.pin.replyActive);
      const persistent = active && state.pin.replyPersistent === true;
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'reply-toggle';
      // Draws a state on this button. A click draws its result at once, before the
      // server confirms it, so the button answers the hand without waiting.
      function paint(active, persistent) {
        const label = persistent ? labels().addReplyPersistent : active ? labels().addReplyActive : labels().addReply;
        button.dataset.active = String(active); button.dataset.persistent = String(persistent);
        button.replaceChildren(labels().addReply, ...(active ? [lockIcon(persistent)] : []));
        button.setAttribute('aria-label', label);
        button.setAttribute('title', label + '. ' + (active ? labels().addReplyUnlock + ' ' : '') + labels().addReplyHint);
        button.setAttribute('aria-pressed', String(active));
      }
      function playLock(elapsed) {
        button.classList.remove('is-locking');
        void button.offsetWidth;
        button.style?.setProperty('--lock-elapsed', `-${elapsed}ms`);
        button.classList.add('is-locking');
      }
      paint(active, persistent);
      const lockedAt = replyLocked.get(targetId);
      if (!persistent) replyLocked.set(targetId, 0);
      else if (lockedAt === 0) replyLocked.set(targetId, Date.now());
      else if (lockedAt === undefined) replyLocked.set(targetId, -Infinity);
      const elapsed = persistent ? Date.now() - replyLocked.get(targetId) : Infinity;
      if (elapsed < LOCK_ANIMATION_MS) playLock(elapsed);
      let clickTimer = null;
      function update(active, persistent = false) {
        if (!button.isConnected || getState().pin?.target !== targetId) return;
        setPinReply(active, persistent);
      }
      button.addEventListener('click', event => {
        clearTimeout(clickTimer);
        if (event.detail > 1) return;
        paint(!active, false);
        if (event.detail === 0) { update(!active); return; }
        // The request waits for a possible second click, so the redraw it causes
        // cannot replace the button before dblclick reaches it.
        clickTimer = setTimeout(() => update(!active), 400);
      });
      button.addEventListener('dblclick', event => {
        event.preventDefault();
        clearTimeout(clickTimer);
        paint(true, true);
        if (!persistent) { replyLocked.set(targetId, Date.now()); playLock(0); }
        update(true, true);
      });
      return button;
    }

    function makeChange(entry) {
      const change = document.createElement('div'); change.className = 'doc-change';
      const changes = Array.isArray(entry.patches) ? entry.patches : [entry.patch];
      changes.forEach(patch => [['removed', patch.old], ['added', patch.new]].forEach(([kind, text]) => {
        if (!text) return;
        const block = document.createElement('div'); block.className = 'doc-change-' + kind; block.innerHTML = renderMarkdown(text); change.append(block);
      }));
      return change;
    }

    function makeEntry(entry, isPinned, entryOptions = {}) {
      const state = getState();
      const article = document.createElement('article');
      article.className = 'entry'; article.dataset.kind = entry.kind; article.dataset.entryId = entry.id;
      article.setAttribute('aria-label', labels().kind[entry.kind] || entry.kind);
      if (entryOptions.reply) article.classList.add('reply-entry');
      if (entry.replyTo) article.dataset.replyTo = entry.replyTo;
      if (entry.outlineNo) article.dataset.outlineNo = entry.outlineNo;
      const meta = document.createElement('div'); meta.className = 'entry-meta';
      const time = document.createElement('time'); time.dateTime = entry.time; time.textContent = formatTime(entry.time); meta.append(time);
      if (entry.agent && entryOptions.showAgent) {
        const who = document.createElement('span');
        who.className = 'agent-label'; who.textContent = entry.agent;
        who.style.color = agentColor(entry.agent);
        who.style.borderColor = agentColor(entry.agent);
        who.title = labels().writtenBy + ' ' + entry.agent;
        meta.append(who);
      }
      if (entry.followUp) {
        const origin = document.createElement('button');
        origin.type = 'button'; origin.className = 'follow-up-label';
        origin.textContent = labels().followUp + ' · ' + entry.followUp;
        origin.title = labels().followUpHint;
        origin.addEventListener('click', () => rendered.get(entry.followUp)?.node.scrollIntoView({ block: 'center' }));
        meta.append(origin);
      }
      if (entry.outlineNo) {
        const item = (state.outline || []).find(row => row.no === entry.outlineNo);
        const step = document.createElement('span'); step.className = 'step-label';
        step.textContent = entry.outlineNo + (item ? ' ' + item.title : '');
        step.title = labels().outlineStep; meta.append(step);
      }
      const isResponse = entry.kind !== 'question';
      const showPinAction = isPinned || (entryOptions.showPin !== false && isResponse);
      if (showPinAction) {
        const actions = document.createElement('div'); actions.className = 'entry-actions';
        if (isPinned) actions.append(addReplyButton(entry.id));
        if (isResponse && entry.agent !== 'user' && openSideChat) actions.append(sideChatButton(entry.id));
        actions.append(pinToggleButton(entry.id, isPinned || Boolean(state.pin && state.pin.target === entry.id)));
        meta.append(actions);
      }
      article.append(meta);
      // A question the user cancelled: the transcript says it was never
      // answered rather than letting the conversation look finished.
      if (entry.cancelled) {
        const note = document.createElement('p');
        note.className = 'answer-cancelled';
        note.textContent = labels().answerCancelled;
        article.append(note);
      }
      if (entry.heading) { const heading = document.createElement('h3'); heading.innerHTML = inlineMarkdown(entry.heading); article.append(heading); }
      if ((entry.patch || entry.patches) && !isPinned) article.append(makeChange(entry));
      else { const body = document.createElement('div'); body.innerHTML = bodyHtml(entry); article.append(body); }
      decorateEntry?.(article, entry);
      addCodeCopyButtons(article);
      return article;
    }

    function makePinnedEntry(entry, replies) {
      const article = makeEntry(entry, true);
      if (replies.length) {
        const list = document.createElement('div'); list.className = 'reply-list'; list.setAttribute('aria-label', labels().replies);
        replies.forEach(reply => list.append(makeEntry(reply, false, { reply: true, showPin: false })));
        article.append(list);
      }
      return article;
    }

    function readAgents() {
      const writers = new Set();
      for (const entry of getEntries()) if (entry.agent) writers.add(entry.agent);
      agentView = { show: writers.size > 1 };
    }

    function entryVersion(entry) {
      const state = getState();
      const who = agentView.show && entry.agent ? entry.agent : '';
      const step = entry.outlineNo ? entry.outlineNo + ' ' + ((state.outline || []).find(row => row.no === entry.outlineNo)?.title || '') : '';
      const threadCount = Number(state.threadCounts?.[entry.id]) || 0;
      return JSON.stringify([questionText(entry), entry.heading, state.questionMode, entry.notes?.length || 0, entry.revisions?.length || 0, Boolean(state.pin && state.pin.target === entry.id), step, who, Boolean(entry.cancelled), threadCount, root.dataset.theme]);
    }

    function render(pinnedId) {
      readAgents();
      const entries = getEntries();
      const general = pinnedId ? entries.filter(entry => entry.replyTo !== pinnedId) : entries;
      const wanted = new Set(general.map(entry => entry.id));
      for (const [id, record] of rendered) {
        if (!wanted.has(id)) { record.node.remove(); rendered.delete(id); }
      }
      let cursor = entriesList.firstChild;
      for (const entry of general) {
        const version = entryVersion(entry);
        let record = rendered.get(entry.id);
        if (!record || record.version !== version) {
          const node = makeEntry(entry, false, { showAgent: agentView.show });
          if (record) {
            if (cursor === record.node) cursor = node;
            record.node.replaceWith(node);
          }
          record = { node, version };
          rendered.set(entry.id, record);
        }
        if (record.node !== cursor) entriesList.insertBefore(record.node, cursor);
        cursor = record.node.nextSibling;
      }
    }

    function clear() {
      for (const record of rendered.values()) record.node.remove();
      rendered.clear();
    }

    return { clear, makePinnedEntry, render };
  }

  return { create };
})();
