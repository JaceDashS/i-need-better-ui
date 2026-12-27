(() => {
  'use strict';
  const root = document.documentElement;
  const diagrams = ineedbetteruiDiagrams.createDiagrams({ window, document, root });
  const sidebar = document.getElementById('sidebar');
  const outlineSection = document.getElementById('outline-section');
  const outlineScroll = document.getElementById('outline-scroll');
  const pinned = document.getElementById('pinned');
  const pinnedScroll = document.getElementById('pinned-scroll');
  const pinnedResize = document.getElementById('pinned-resize');
  const entriesList = document.getElementById('entries-list');
  const empty = document.getElementById('empty');
  const scrollBottomButton = document.getElementById('scroll-bottom');
  const pageKey = location.pathname;
  const viewKey = 'agent-view:' + pageKey;
  const themeKey = 'agent-theme:' + pageKey;
  const visKey = 'agent-vis:' + pageKey;
  const sidebarKey = 'agent-sidebar:v3:' + pageKey;
  const sidebarWidthKey = 'agent-sidebar-width:' + pageKey;
  const outlineHKey = 'agent-outline-h:' + pageKey;
  const pinnedHKey = 'agent-pinned-h:' + pageKey;
  const outlineColumnsKey = 'agent-outline-columns:' + pageKey;
  const fontSizeKey = 'agent-font-size:' + pageKey;
  const hooksSetup = document.getElementById('hooks-setup');
  const appShell = document.querySelector('.app-shell');
  const hooksSetupInstall = document.getElementById('hooks-setup-install');
  const hooksSetupCheck = document.getElementById('hooks-setup-check');
  const hooksSetupStatus = document.getElementById('hooks-setup-status');
  const hooksSetupManual = document.getElementById('hooks-setup-manual');
  let hooksSetupBusy = false;
  let hooksSetupReview = false;
  // Text size of the conversation: a viewing preference kept in this browser,
  // like the theme, not a setting shared through the server.
  const FONT_SIZES = { 13: 'Small', 15: 'Medium', 17: 'Large', 19: 'Extra large' };
  function applyFontSize(value) {
    const size = FONT_SIZES[value] ? Number(value) : 15;
    root.style.setProperty('--content-font-size', size + 'px');
    const select = document.getElementById('font-size'); if (select) select.value = String(size);
    return size;
  }
  const defaults = { pin: true };
  const read = (storage, key) => { try { return storage.getItem(key); } catch { return null; } };
  const write = (storage, key, value) => { try { storage.setItem(key, value); } catch {} };
  const feature = globalThis.ineedbetteruiFeature?.create({ document, read, write, storage: localStorage, pageKey, labels: L }) || {};
  const withToken = feature.withToken || (url => url);
  const systemTheme = matchMedia('(prefers-color-scheme: dark)');
  // The page UI is English only; recorded content keeps the conversation's language.
  const language = 'en';
  const strings = { en: { title: 'I Need Better UI', themeLight: 'Switch to light theme', themeDark: 'Switch to dark theme', lightMode: 'Light Mode', darkMode: 'Dark Mode', collapse: 'Collapse sidebar', expand: 'Expand sidebar', outline: 'Outline', showPinned: 'Show pinned', hidePinned: 'Hide pinned', pin: 'Pin', unpin: 'Unpin', addReply: 'Add reply', addReplyActive: 'Add reply (on)', addReplyPersistent: 'Add reply (locked)', addReplyHint: 'Click for one reply; double-click to keep on.', addReplyUnlock: 'Click to turn off.', replies: 'Replies', note: 'Note', memorySources: 'Memory sources', empty: 'No entries yet.', questionMode: 'Use AI-cleaned questions', questionHintCleaned: 'Checked shows and sends the AI-cleaned wording on every read.', questionHintRaw: "Unchecked shows and sends the original wording on every read.", resizeColumns: 'Resize outline columns', stepColumn: 'Step', settings: 'Settings', cancel: 'Cancel', apply: 'Apply', save: 'Save', applying: 'Applying…', maxResponseChars: 'Max response chars', maxResponseHint: '0 = unlimited · applies from the next response', messagesPerBatch: 'Messages per batch', messagesPerBatchHint: 'Messages included per batch · request older batches when more context is needed · 0 = unlimited', copyCode: 'Copy code', codeCopied: 'Copied', codeCopyFailed: 'Copy failed', legend: 'Entry colors', resizeSidebar: 'Resize sidebar', resizeOutline: 'Resize outline', resizePinned: 'Resize pinned response', clearOutline: 'Clear outline', clearOutlineConfirm: 'Clear the outline? The agent cannot make it again by itself.', linkOutlinePort: 'Link port', unlinkOutlinePort: 'Unlink', outlineLinkPrompt: 'Enter the local ineedbetterui port to share the outline from:', outlineUnlinkConfirm: 'Unlink from the shared outline hub?', releaseClaim: 'Release', staleClaim: 'stale', requestFailed: 'Request failed.', resetting: 'Resetting…', textSize: 'Text size', textSizeHint: 'Conversation text on this browser only', resetButton: 'Reset conversation', resetHint: 'Starts an empty conversation. The transcript file keeps every line.', resetLocalOnly: 'Only the page on this computer can reset.', resetConfirm: 'Reset the conversation? The page starts empty; the transcript file keeps every line.', working: 'The agent is still working on this answer…', cancelAnswer: 'Cancel answer', cancelAnswerConfirm: 'Cancel this answer? The question stays in the transcript, marked as cancelled, and the agent is told not to answer it.', cancelAnswerLocalOnly: 'Only the page on this computer can cancel an answer.', answerQuiet: 'The agent has said nothing for more than 10 minutes.', answerNoProgress: 'No progress from the agent for 5 minutes. It may still be working; if it has stopped, cancel the answer.', answerCancelled: 'The user stopped this answer before it was completed.', outlineStep: 'Outline step', followUp: 'Follow-up', followUpHint: 'Later result of background work. Show its question.', goToStep: 'Go to this step', writtenBy: 'Written by', lockedWhileAnswering: 'Unavailable while the agent is answering', kind: { question: 'Question', report: 'Progress or explanation', decision: 'Awaiting your choice', error: 'Failure or blocked step', done: 'Completed work', other: 'Other' }, kindHint: { question: 'User message', report: 'Progress or explanation', decision: 'Awaiting your choice', error: 'Failure or blocked step', done: 'Completed work', other: 'Other response' } } };
  let view = { ...defaults };
  try {
    const savedView = JSON.parse(read(localStorage, visKey) || 'null');
    if (savedView && typeof savedView.pin === 'boolean') view.pin = savedView.pin;
  } catch {}
  // Entry cards keep their own keyed render cache. The transcript controller
  // clears it when a reset replaces the loaded window.
  let transcript;
  const entryRenderer = ineedbetteruiEntries.create({
    document,
    root,
    entriesList,
    markdown: ineedbetteruiMarkdown,
    labels: L,
    language,
    getState: () => transcript.state,
    getEntries: () => transcript.entries,
    setPin,
    setPinReply,
    openSideChat,
    decorateEntry: feature.decorateEntry
  });
  transcript = ineedbetteruiTranscript.create({
    window,
    document,
    fetchJson,
    withToken,
    render,
    captureView,
    restoreView,
    clearRendered: entryRenderer.clear,
    hasAccessToken: () => feature.hasAccessToken?.() || false,
    isThisComputer,
    initialState: { head: null, outline: [], pin: null, questionMode: 'cleaned', broadcast: null, maxResponseChars: 3000, messageBatchSize: 20, entryCount: 0 }
  });

  function L() { return { ...strings[language], ...(feature?.labels || {}) }; }
  // The sidebar pin lights up like the one on a pinned entry when it is showing.
  function updatePinVisButton() {
    const button = document.getElementById('vis-pin');
    const label = view.pin ? L().hidePinned : L().showPinned;
    document.getElementById('vis-pin-label').textContent = label;
    button.dataset.active = String(view.pin);
    button.setAttribute('aria-pressed', String(view.pin));
    button.setAttribute('aria-label', label);
    button.setAttribute('title', label);
  }
  function updateThemeButton() { const button = document.getElementById('theme'); const dark = root.dataset.theme === 'dark'; const label = dark ? L().themeLight : L().themeDark; button.setAttribute('aria-label', label); button.setAttribute('title', label); document.getElementById('theme-label').textContent = dark ? L().lightMode : L().darkMode; }
  function statusLabel(status) { return { pending: 'Pending', active: 'Active', done: 'Done' }[status] || status || ''; }
  // Cell text folds away like a legend word does; a table cell's own width
  // cannot be animated, so the text inside it carries the transition.
  function cellText(value) {
    const span = document.createElement('span');
    span.className = 'cell-text';
    span.textContent = value;
    return span;
  }
  // Rebuilding the table on every render replaced the cells mid-transition, so
  // they started at their new state and never faded. It is rebuilt only when
  // something in it actually differs.
  let outlineDrawn = null;
  let chatTools = { antigravity: true, claude: true, codex: true };
  let chatToolOptions = {};
  let selectedChatModelByTool = {};
  let selectedChatEffortByTool = {};
  let chatAgents = [];
  let chatBusy = false;
  let chatToolsLoaded = false;
  let selectedChatAgent = '';
  let chatAgentUserChosen = false;
  let chatSpawnMode = false;
  let selectedChatTool = '';
  let connectedAgentNames = null;
  let presenceToastTimer = 0;
  const CACHE_REFERENCE_WINDOW_MS = 5 * 60 * 1000;
  const CHAT_TOOL_ORDER = ['antigravity', 'claude', 'codex'];
  const CHAT_TOOL_LABELS = {
    antigravity: 'Antigravity',
    claude: 'Claude Code',
    codex: 'Codex'
  };
  function formatCacheDuration(ms) {
    const totalSec = Math.max(0, Math.round(ms / 1000));
    if (totalSec < 60) return `${totalSec}s`;
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    if (mins < 60) return secs > 0 && mins < 5 ? `${mins}m ${secs}s` : `${mins}m`;
    const hours = Math.floor(mins / 60);
    const remMins = mins % 60;
    return remMins > 0 ? `${hours}h ${remMins}m` : `${hours}h`;
  }
  function defaultToolOptionFallback(tool) {
    const efforts = tool === 'codex'
      ? ['low', 'medium', 'high', 'xhigh']
      : ['low', 'medium', 'high', 'xhigh', 'max'];
    return {
      models: [{ id: '', label: 'Default (latest)', efforts, defaultEffort: 'medium' }],
      defaultModel: '',
      defaultEffort: 'medium'
    };
  }
  function getToolOptionConfig(tool) {
    const cfg = chatToolOptions && chatToolOptions[tool];
    if (cfg && Array.isArray(cfg.models) && cfg.models.length > 0) return cfg;
    return defaultToolOptionFallback(tool);
  }
  function getLoggedInChatTools() {
    const hasToolOptions = Boolean(chatToolOptions && Object.keys(chatToolOptions).length > 0);
    return CHAT_TOOL_ORDER.filter(tool => {
      const cfg = chatToolOptions && chatToolOptions[tool];
      if (cfg && typeof cfg.loggedIn === 'boolean') return cfg.loggedIn;
      if (!hasToolOptions) return Boolean(chatTools && chatTools[tool]);
      return false;
    });
  }
  function showPresenceToast(text) {
    const toast = document.getElementById('presence-toast');
    if (!toast || !text) return;
    toast.textContent = text;
    toast.hidden = false;
    clearTimeout(presenceToastTimer);
    presenceToastTimer = setTimeout(() => { toast.hidden = true; }, 3500);
  }
  function trackAgentPresence(agents) {
    if (!isThisComputer() || !Array.isArray(agents)) return;
    const next = new Set(agents.filter(agent => agent.liveBridge || agent.canChat).map(agent => agent.name));
    if (connectedAgentNames !== null) {
      const notices = [];
      for (const name of connectedAgentNames) {
        if (!next.has(name) && transcript.state.answering?.agent !== name) notices.push(`${name} disconnected`);
      }
      for (const agent of agents) {
        const name = agent.name;
        if (next.has(name) && !connectedAgentNames.has(name)) {
          const label = `${name}${agent.model ? ' (' + agent.model + ')' : ''}`;
          notices.push(`${label} connected`);
        }
      }
      if (notices.length) showPresenceToast(notices[notices.length - 1]);
    }
    connectedAgentNames = next;
  }
  function subagentText(count) {
    return count > 0 ? `${count} ${count === 1 ? 'subagent' : 'subagents'} working` : '';
  }
  function updateChatSubagents(agent) {
    const badge = document.getElementById('chat-subagents');
    badge.textContent = subagentText(agent?.subagents);
    badge.hidden = !badge.textContent;
  }
  // Only Claude Code says how long its cache lives. For the others the window is
  // a reference, so the wording stays a guess.
  function cacheEstimate(elapsed, ttlSeconds) {
    const known = Number.isFinite(ttlSeconds) && ttlSeconds > 0;
    const windowMs = known ? ttlSeconds * 1000 : CACHE_REFERENCE_WINDOW_MS;
    const warm = elapsed < windowMs;
    if (known) return {
      warm,
      text: warm ? `Cache warm for about ${formatCacheDuration(windowMs - elapsed)}` : 'Cache likely expired',
      basis: `The agent's last request kept its cache for ${formatCacheDuration(windowMs)}. The next message renews it.`
    };
    return {
      warm,
      text: warm ? 'Cache may be warm' : 'Cache may be cold',
      basis: 'Estimate uses a 5-minute reference window. Cache retention depends on the provider and model.'
    };
  }
  function updateChatCacheBadge() {
    const cacheBadge = document.getElementById('chat-cache-badge');
    if (!cacheBadge) return;
    if (chatSpawnMode || !selectedChatAgent.startsWith('agent:')) {
      cacheBadge.hidden = true;
      return;
    }
    const agentName = selectedChatAgent.slice('agent:'.length);
    const agent = chatAgents.find(item => item.name === agentName);
    if (!agent) {
      cacheBadge.hidden = true;
      return;
    }
    const lastUsedMs = agent.lastUsedAt ? Date.parse(agent.lastUsedAt) : NaN;
    if (!Number.isFinite(lastUsedMs)) {
      cacheBadge.hidden = true;
      return;
    }
    const elapsed = Math.max(0, Date.now() - lastUsedMs);
    const estimate = cacheEstimate(elapsed, agent.cacheTtlSeconds);
    cacheBadge.hidden = false;
    cacheBadge.dataset.cache = estimate.warm ? 'warm' : 'expired';
    cacheBadge.textContent = `Last used ${formatCacheDuration(elapsed)} ago · ${estimate.text}`;
    cacheBadge.title = `Last use: ${new Date(lastUsedMs).toLocaleString()}. ${estimate.basis}`;
  }
  function getAgentLastMessageMs(agent) {
    if (!agent?.name) return 0;
    let latest = Number.isFinite(Date.parse(agent.lastUsedAt || '')) ? Date.parse(agent.lastUsedAt) : 0;
    const entries = Array.isArray(transcript.entries) ? transcript.entries : [];
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      const entry = entries[i];
      if (entry?.agent !== agent.name) continue;
      const ts = Date.parse(entry.time || '');
      if (Number.isFinite(ts) && ts > latest) latest = ts;
      break;
    }
    return latest;
  }
  function formatRelativeAgo(timestampMs) {
    if (!timestampMs) return '';
    const elapsed = Math.max(0, Date.now() - timestampMs);
    if (elapsed < 10000) return 'just now';
    if (elapsed < 60000) return `${Math.floor(elapsed / 1000)}s ago`;
    if (elapsed < 3600000) return `${Math.floor(elapsed / 60000)}m ago`;
    if (elapsed < 86400000) return `${Math.floor(elapsed / 3600000)}h ago`;
    return `${Math.floor(elapsed / 86400000)}d ago`;
  }
  function formatAgentOptionLabel(agent, lastMsgMs) {
    const ago = formatRelativeAgo(lastMsgMs);
    const metaParts = [agent.tool, agent.model && agent.model !== agent.tool ? agent.model : '', agent.effort].filter(Boolean);
    return `${agent.name}${ago ? ' · ' + ago : ''}${metaParts.length ? ' (' + metaParts.join(' · ') + ')' : ''}`;
  }
  function refreshAgentOptionLabels() {
    const select = document.getElementById('chat-agent-select');
    if (!select || document.activeElement === select) return;
    for (const opt of select.options) {
      if (!opt.value || !opt.value.startsWith('agent:')) continue;
      const agentName = opt.value.slice('agent:'.length);
      const agent = chatAgents.find(item => item.name === agentName);
      if (!agent) continue;
      opt.textContent = formatAgentOptionLabel(agent, getAgentLastMessageMs(agent));
    }
  }
  function renderChatComposer() {
    const nativeChat = document.getElementById('native-chat');
    if (!nativeChat) return;
    const local = isThisComputer();
    nativeChat.hidden = !local;
    if (!local) return;
    if (Array.isArray(transcript.state.agents)) {
      chatAgents = transcript.state.agents;
      trackAgentPresence(chatAgents);
    }
    const select = document.getElementById('chat-agent-select');
    const spawnOverlay = document.getElementById('chat-spawn-overlay');
    const spawnPill = document.getElementById('chat-spawn-pill');
    const spawnPillText = document.getElementById('chat-spawn-pill-text');
    const toolSelect = document.getElementById('chat-tool-select');
    const modelSelect = document.getElementById('chat-model-select');
    const effortSelect = document.getElementById('chat-effort-select');
    const spawnConfirm = document.getElementById('chat-spawn-confirm');
    const newBtn = document.getElementById('chat-new-btn');
    const input = document.getElementById('chat-input');
    const sendBtn = document.getElementById('chat-send');
    if (!select || !input || !sendBtn) return;

    const sortedAgents = chatAgents
      .filter(agent => agent.liveBridge || agent.canChat)
      .map(agent => ({ agent, lastMsgMs: getAgentLastMessageMs(agent) }))
      .sort((a, b) => {
        if (b.lastMsgMs !== a.lastMsgMs) return b.lastMsgMs - a.lastMsgMs;
        const bCreated = Date.parse(b.agent.createdAt || '') || 0;
        const aCreated = Date.parse(a.agent.createdAt || '') || 0;
        return bCreated - aCreated;
      });
    const options = [];
    for (const { agent, lastMsgMs } of sortedAgents) {
      const opt = document.createElement('option');
      opt.value = 'agent:' + agent.name;
      opt.textContent = formatAgentOptionLabel(agent, lastMsgMs);
      options.push(opt);
    }
    const validValues = new Set(options.map(opt => opt.value));
    if (selectedChatAgent && !validValues.has(selectedChatAgent)) {
      selectedChatAgent = '';
      chatAgentUserChosen = true;
    }
    if (!selectedChatAgent && options.length && (!chatAgentUserChosen || options.length === 1)) {
      const answeringValue = 'agent:' + transcript.state.answering?.agent;
      selectedChatAgent = validValues.has(answeringValue) ? answeringValue : options[0].value;
    }
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = options.length ? 'Select an agent' : 'No agents connected';
    placeholder.disabled = true;
    select.replaceChildren(placeholder, ...options);
    select.value = selectedChatAgent;
    select.disabled = chatBusy || options.length === 0;
    const selectedAgent = sortedAgents.find(({ agent }) => 'agent:' + agent.name === selectedChatAgent)?.agent;
    updateChatSubagents(chatSpawnMode ? null : selectedAgent);
    const hookIssue = chatSpawnMode ? null : selectedAgent?.hookIssue;
    const connectionNote = document.getElementById('chat-connection-note');
    if (connectionNote) {
      const tool = CHAT_TOOL_LABELS[selectedAgent?.tool] || 'the agent CLI';
      const restart = `Restart ${tool}${selectedAgent?.tool === 'codex' ? ' and approve the recording hooks when prompted' : ''}, then invoke ineedbetterui again.`;
      const missingHooks = hookIssue?.code === 'hooks_not_installed';
      connectionNote.textContent = hookIssue
        ? `${selectedAgent.name}: ${missingHooks ? 'Install recording hooks first. ' : ''}${restart}`
        : '';
      connectionNote.hidden = !hookIssue;
    }

    if (newBtn) {
      newBtn.dataset.active = String(chatSpawnMode);
      newBtn.setAttribute('aria-pressed', String(chatSpawnMode));
      newBtn.disabled = chatBusy;
    }
    if (spawnOverlay && !spawnOverlay.hidden) {
      renderSpawnPicker(toolSelect, modelSelect, effortSelect, spawnConfirm);
    }
    if (spawnPill && spawnPillText) {
      if (chatSpawnMode && selectedChatTool) {
        const cfg = getToolOptionConfig(selectedChatTool);
        const modelId = selectedChatModelByTool[selectedChatTool] ?? cfg.defaultModel ?? cfg.models[0]?.id ?? '';
        const modelEntry = cfg.models.find(m => m.id === modelId) || cfg.models[0];
        const effortVal = selectedChatEffortByTool[selectedChatTool] || modelEntry?.defaultEffort || cfg.defaultEffort || '';
        const parts = [CHAT_TOOL_LABELS[selectedChatTool] || selectedChatTool, modelEntry?.label || modelId || 'Default', effortVal].filter(Boolean);
        spawnPillText.textContent = `New: ${parts.join(' · ')}`;
        spawnPill.hidden = false;
      } else {
        spawnPill.hidden = true;
      }
    }

    if (chatSpawnMode) {
      updateChatCacheBadge();
      const loggedInTools = getLoggedInChatTools();
      if (loggedInTools.length > 0 && selectedChatTool && loggedInTools.includes(selectedChatTool)) {
        input.placeholder = `Send first message to spawn ${CHAT_TOOL_LABELS[selectedChatTool] || selectedChatTool}…`;
        sendBtn.disabled = chatBusy || answerOpen();
      } else {
        input.placeholder = 'No logged-in CLI tools available to spawn…';
        sendBtn.disabled = true;
      }
    } else if (selectedChatAgent.startsWith('agent:')) {
      updateChatCacheBadge();
      input.placeholder = 'Send a message to the selected agent…';
      sendBtn.disabled = chatBusy || answerOpen() || !selectedAgent?.canChat;
    } else {
      updateChatCacheBadge();
      input.placeholder = 'Send a message to the selected agent…';
      sendBtn.disabled = true;
    }
    input.disabled = chatBusy || Boolean(hookIssue);
    renderHooksSetup();
  }
  async function loadChatTools() {
    if (!isThisComputer()) return;
    try {
      const data = await fetchJson('/api/chat/tools', { cache: 'no-store' });
      if (data.tools && typeof data.tools === 'object') chatTools = data.tools;
      if (data.toolOptions && typeof data.toolOptions === 'object') chatToolOptions = data.toolOptions;
      if (Array.isArray(data.agents)) chatAgents = data.agents;
      chatToolsLoaded = true;
      renderChatComposer();
    } catch {}
  }
  function renderOutline() {
    const hasItems = Array.isArray(transcript.state.outline) && transcript.state.outline.length > 0;
    const isLinked = Boolean(transcript.state.outlineLink && transcript.state.outlineLink.port);
    const hasContent = hasItems || isLinked || isThisComputer();
    outlineSection.hidden = !hasContent;
    outlineSection.classList.toggle('is-visible', hasContent);
    outlineSection.classList.toggle('is-empty', !hasItems);
    const outlineResizeEl = document.getElementById('outline-resize');
    if (outlineResizeEl) outlineResizeEl.hidden = !hasItems;
    outlineScroll.hidden = !hasItems;
    if (!hasItems) { outlineDrawn = null; outlineScroll.replaceChildren(); return; }
    const drawn = JSON.stringify([transcript.state.outline, transcript.state.outlineLink, language, layout.columns, transcript.entries.length, isThisComputer()]);
    if (drawn === outlineDrawn && outlineScroll.firstElementChild) return;
    outlineDrawn = drawn;
    const table = document.createElement('table');
    const colgroup = document.createElement('colgroup');
    layout.columns.forEach(width => { const column = document.createElement('col'); column.style.width = (width * 100) + '%'; colgroup.append(column); });
    table.append(colgroup);
    const head = document.createElement('thead'); const headerRow = document.createElement('tr');
    ['#', L().stepColumn, 'Type', 'Status'].forEach((value, index) => { const cell = document.createElement('th'); cell.append(cellText(value)); if (index > 0 && index < layout.columns.length - 1) layout.addOutlineColumnHandle(cell, table, colgroup, index); headerRow.append(cell); }); head.append(headerRow); table.append(head);
    const body = document.createElement('tbody');
    const isParent = item => transcript.state.outline.some(other => String(other.no || '').startsWith(item.no + '-'));
    transcript.state.outline.forEach(item => {
      const row = document.createElement('tr');
      if (String(item.no || '').includes('-')) row.dataset.sub = '1';
      row.dataset.status = item.status || 'pending';
      if (item.status === 'active' && !isParent(item)) row.setAttribute('aria-current', 'step');
      [item.no || '', item.title || '', L().kind[item.type] || item.type || '', statusLabel(item.status)].forEach((value, cellIndex) => {
        const cell = document.createElement('td');
        cell.append(cellText(value));
        if (cellIndex === 3 && item.claim && (item.claim.ownerAgent || item.claim.ownerLabel)) {
          const badge = document.createElement('span');
          badge.className = 'outline-claim-badge' + (item.claim.stale ? ' is-stale' : '');
          const ownerText = [item.claim.ownerLabel, item.claim.ownerAgent].filter(Boolean).join(' · ');
          badge.textContent = ownerText;
          badge.title = item.claim.stale ? `${ownerText} (${L().staleClaim})` : ownerText;
          cell.append(badge);
          if (isThisComputer()) {
            const releaseBtn = document.createElement('button');
            releaseBtn.type = 'button';
            releaseBtn.className = 'outline-claim-release';
            releaseBtn.textContent = L().releaseClaim;
            releaseBtn.title = `${L().releaseClaim} (${ownerText})`;
            releaseBtn.addEventListener('click', async event => {
              event.stopPropagation();
              try {
                const result = await fetchJson('/api/outline/release', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json', 'X-Ineedbetterui-Agent': 'user' },
                  body: JSON.stringify({ no: item.no, force: true })
                });
                if (result.state) transcript.setState(result.state);
                render();
              } catch (error) {
                window.alert(error.message);
              }
            });
            cell.append(releaseBtn);
          }
        }
        row.append(cell);
      });
      const first = transcript.state.outline.indexOf(item) >= 0 ? firstEntryOfStep(item.no) : null;
      if (first) {
        row.classList.add('is-linked');
        row.tabIndex = 0; row.setAttribute('role', 'link'); row.title = L().goToStep;
        const go = () => goToEntry(first);
        row.addEventListener('click', go);
        row.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); go(); } });
      }
      body.append(row);
    });
    table.append(body); outlineScroll.replaceChildren(table);
  }
  // The first reply recorded while that step was the one being worked on.
  function firstEntryOfStep(no) {
    return document.querySelector('.entries-list .entry[data-outline-no="' + CSS.escape(no) + '"]');
  }
  function goToEntry(article) {
    article.scrollIntoView({ block: 'center', behavior: 'smooth' });
    article.classList.remove('is-found');
    void article.offsetWidth;
    article.classList.add('is-found');
  }
  const layout = ineedbetteruiLayout.create({
    document,
    window,
    storage: localStorage,
    keys: {
      sidebar: sidebarKey,
      sidebarWidth: sidebarWidthKey,
      outlineHeight: outlineHKey,
      pinnedHeight: pinnedHKey,
      outlineColumns: outlineColumnsKey
    },
    labels: L,
    read,
    write,
    render
  });
  const settings = ineedbetteruiSettings.create({
    document,
    storage: localStorage,
    fontSizeKey,
    fontSizes: FONT_SIZES,
    labels: L,
    read,
    write,
    applyFontSize,
    fetchJson,
    getState: () => transcript.state,
    setState: transcript.setState,
    render,
    captureView,
    restoreView,
    showError: message => window.alert(message), feature
  });
  function render() {
    root.dataset.broadcast = transcript.state.broadcast?.enabled === true ? 'on' : 'off';
    document.title = L().title; document.documentElement.lang = language;
    document.getElementById('app-title').textContent = L().title;
    const expanded = sidebar.classList.contains('open'); const sidebarToggle = document.getElementById('sidebar-toggle'); sidebarToggle.setAttribute('aria-label', expanded ? L().collapse : L().expand); sidebarToggle.setAttribute('title', expanded ? L().collapse : L().expand); sidebarToggle.setAttribute('aria-expanded', String(expanded)); sidebarToggle.querySelector('.menu-icon').classList.toggle('is-open', expanded);
    updateThemeButton(); updatePinVisButton(); document.getElementById('question-mode-label').textContent = L().questionMode;
    document.getElementById('settings-cancel').textContent = L().cancel;
    document.getElementById('settings-apply').textContent = L().apply;
    document.getElementById('settings-save').textContent = L().save;
    document.getElementById('legend-heading').textContent = L().legend;
    document.getElementById('sidebar-resize').setAttribute('aria-label', L().resizeSidebar); document.getElementById('outline-resize').setAttribute('aria-label', L().resizeOutline); pinnedResize.setAttribute('aria-label', L().resizePinned);
    document.querySelectorAll('.legend-item[data-kind]').forEach(item => { const kind = item.dataset.kind; item.title = L().kind[kind] + ' — ' + L().kindHint[kind]; const word = L().kind[kind]; item.querySelector('.label-head').textContent = word.slice(0, 1); item.querySelector('.label-rest').textContent = word.slice(1); item.querySelector('.legend-description').textContent = ' — ' + L().kindHint[kind]; });
    document.getElementById('outline-heading').textContent = L().outline;
    const linkBtn = document.getElementById('outline-link-btn');
    const linkInfo = transcript.state.outlineLink;
    if (linkBtn) {
      const linked = Boolean(linkInfo && linkInfo.port);
      linkBtn.hidden = !isThisComputer();
      linkBtn.dataset.linked = String(linked);
      const hubText = linked ? `${linkInfo.label || 'Hub'} :${linkInfo.port}` : L().linkOutlinePort;
      linkBtn.textContent = hubText;
      linkBtn.title = linked ? `${L().unlinkOutlinePort} (${hubText})` : L().linkOutlinePort;
      linkBtn.setAttribute('aria-label', linkBtn.title);
    }
    const clear = document.getElementById('outline-clear');
    const hasOutlineItems = Array.isArray(transcript.state.outline) && transcript.state.outline.length > 0;
    clear.title = L().clearOutline; clear.setAttribute('aria-label', L().clearOutline); clear.hidden = !isThisComputer() || !hasOutlineItems || Boolean(linkInfo && linkInfo.port); empty.textContent = L().empty;
    settings.syncForm(false);
    document.getElementById('settings-heading').textContent = L().settings;
    const settingsButton = document.getElementById('settings-button');
    settingsButton.setAttribute('aria-label', L().settings); settingsButton.setAttribute('title', L().settings);
    document.getElementById('max-response-title').textContent = L().maxResponseChars;
    document.getElementById('max-response-hint').textContent = L().maxResponseHint;
    document.getElementById('message-count-title').textContent = L().messagesPerBatch;
    document.getElementById('message-count-hint').textContent = L().messagesPerBatchHint;
    document.getElementById('font-size-title').textContent = L().textSize;
    document.getElementById('font-size-hint').textContent = L().textSizeHint;
    // Reset is the user's: only the page on this computer offers it, and not
    // while the agent is answering.
    const resetButton = document.getElementById('reset-button');
    resetButton.textContent = resetBusy ? L().resetting : L().resetButton;
    resetButton.disabled = settings.busy || resetBusy || !isThisComputer() || answerOpen();
    resetButton.title = answerOpen() ? L().lockedWhileAnswering : '';
    document.getElementById('reset-hint').textContent = isThisComputer() ? L().resetHint : L().resetLocalOnly;
    feature.render?.(transcript.state, settings.busy);
    // The gear is hidden while the sidebar is collapsed, so close the panel with it.
    if (!sidebar.classList.contains('open')) settings.setOpen(false);
    updatePinVisButton();
    renderOutline();
    const target = transcript.pinnedData && transcript.state.pin && transcript.pinnedData.id === transcript.state.pin.target ? transcript.pinnedData.entry : null;
    pinned.hidden = !target || !view.pin;
    pinnedResize.hidden = pinned.hidden;
    pinnedScroll.replaceChildren();
    if (target && view.pin) pinnedScroll.append(entryRenderer.makePinnedEntry(target, transcript.pinnedData.replies));
    const shown = target && view.pin ? target.id + ':' + (transcript.pinnedData.replies.length) + ':' + (transcript.state.pin.revisionCount || 0) : null;
    layout.syncPinned(shown);
    entryRenderer.render(target ? target.id : null);
    void diagrams.renderAll();
    empty.textContent = transcript.needsToken ? L().needToken : L().empty;
    empty.hidden = !(transcript.needsToken || transcript.loaded) || transcript.entries.length > 0;
    // An answer stays open until the agent's reply; show that it is not over.
    document.querySelectorAll('.pin-toggle, .reply-toggle').forEach(button => { button.disabled = answerOpen(); if (answerOpen()) button.title = L().lockedWhileAnswering; });
    // A question left without a reply - cancelled, or left behind by an agent
    // that stopped recording - says so where the spinner was, so it cannot be
    // mistaken for a finished conversation.
    const spinner = document.getElementById('answer-spinner');
    const answering = answerOpen();
    const lastEntry = transcript.entries.findLast(entry => !entry.followUp);
    const quiet = !answering && transcript.loaded && lastEntry && lastEntry.kind === 'question' && !lastEntry.cancelled;
    spinner.hidden = !(answering || quiet);
    // Red while progress is overdue; the next progress line takes it back.
    const overdue = answering && transcript.state.answering.quiet === true;
    spinner.dataset.state = overdue ? 'overdue' : (answering ? 'working' : 'quiet');
    document.getElementById('answer-spinner-dot').hidden = !answering;
    spinner.querySelector('.answer-spinner-text').textContent = answering
      ? (overdue ? L().answerNoProgress : [transcript.state.answering.progress || L().working, subagentText(transcript.state.answering.subagents)].filter(Boolean).join(' · '))
      : L().answerQuiet;
    const cancelButton = document.getElementById('answer-cancel');
    cancelButton.hidden = !cancelTarget();
    cancelButton.textContent = L().cancelAnswer;
    cancelButton.disabled = cancelBusy || !isThisComputer();
    cancelButton.title = isThisComputer() ? '' : L().cancelAnswerLocalOnly;
    renderChatComposer();
    renderSideChatDrawer();
    if (isThisComputer() && !chatToolsLoaded) {
      chatToolsLoaded = true;
      void loadChatTools();
    }
    updateScrollBottomButton();
  }
  // The turn is what gets the transition, so it is switched on for the length of
  // one and then off again.
  let themeTurn = 0;
  function turnTheme(change) {
    root.classList.add('theme-turning');
    change();
    clearTimeout(themeTurn);
    themeTurn = setTimeout(() => root.classList.remove('theme-turning'), 260);
  }
  function applyTheme() {
    const saved = read(localStorage, themeKey); root.dataset.theme = saved || (systemTheme.matches ? 'dark' : 'light');
    updateThemeButton();
  }
  function saveView() { write(localStorage, visKey, JSON.stringify(view)); }
  function isAtBottom() {
    const maxScroll = Math.max(0, document.documentElement.scrollHeight - innerHeight);
    return scrollY >= maxScroll - 24;
  }
  function scrollToBottom() {
    const maxScroll = Math.max(0, document.documentElement.scrollHeight - innerHeight);
    scrollTo(0, maxScroll);
    updateScrollBottomButton();
  }
  function scrollToLatest() {
    const maxScroll = Math.max(0, document.documentElement.scrollHeight - innerHeight);
    const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
    window.scrollTo({ top: maxScroll, behavior });
  }
  function updateScrollBottomButton() {
    scrollBottomButton.hidden = isAtBottom();
  }
  function isElementAtBottom(element) {
    return element.scrollTop + element.clientHeight >= element.scrollHeight - 24;
  }
  function scrollElementToBottom(element) {
    element.scrollTop = Math.max(0, element.scrollHeight - element.clientHeight);
  }
  function captureView() {
    const visible = Array.from(entriesList.querySelectorAll('[data-entry-id]')).find(node => { const rect = node.getBoundingClientRect(); return rect.bottom > 0 && rect.top < innerHeight; });
    return { atBottom: isAtBottom(), pinnedAtBottom: !pinned.hidden && isElementAtBottom(pinnedScroll), pinnedScrollTop: pinnedScroll.scrollTop, atTop: scrollY < 80, id: visible?.dataset.entryId, top: visible?.getBoundingClientRect().top, y: scrollY };
  }
  function restoreView(saved) {
    const restorePinned = () => {
      if (!pinned.hidden && saved?.pinnedAtBottom) scrollElementToBottom(pinnedScroll);
      else if (!pinned.hidden && Number.isFinite(saved?.pinnedScrollTop)) pinnedScroll.scrollTop = saved.pinnedScrollTop;
      updateScrollBottomButton();
    };
    if (!saved) { scrollToBottom(); scrollElementToBottom(pinnedScroll); return; }
    if (saved.atBottom) { scrollToBottom(); restorePinned(); return; }
    if (saved.atTop) { scrollTo(0, 0); restorePinned(); return; }
    const node = Array.from(entriesList.querySelectorAll('[data-entry-id]')).find(item => item.dataset.entryId === saved.id);
    if (node && Number.isFinite(saved.top)) scrollBy(0, node.getBoundingClientRect().top - saved.top);
    else scrollTo(0, saved.y || 0);
    restorePinned();
  }
  async function fetchJson(url, options = {}) { const response = await fetch(withToken(url), { ...options, headers: { 'X-Ineedbetterui-Agent': 'user', ...options.headers } }); const data = await response.json(); if (!response.ok || data.ok === false) throw new Error(L().requestFailed + (data.error ? ' ' + data.error : '')); return data; }
  // While the agent is answering, the pinned document and Add reply must not
  // change under it, so the pin controls are locked until the reply.
  function answerOpen() { return Boolean(transcript.state.answering && transcript.state.answering.open); }
  function isThisComputer() { return ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname); }
  let cancelBusy = false;
  // The question the Cancel button ends: the open answer's, or after the
  // 10-minute lock the question left waiting.
  function cancelTarget() {
    if (answerOpen()) return transcript.state.answering.question;
    const lastEntry = transcript.entries.findLast(entry => !entry.followUp);
    return transcript.loaded && lastEntry && lastEntry.kind === 'question' && !lastEntry.cancelled ? lastEntry.id : null;
  }
  // The user's way out of an answer the agent stopped giving.
  async function cancelAnswer() {
    const question = cancelTarget();
    if (cancelBusy || !question || !isThisComputer() || !window.confirm(L().cancelAnswerConfirm)) return;
    cancelBusy = true; render();
    try {
      const result = await fetchJson('/api/answer/cancel', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Ineedbetterui-Agent': 'user' }, body: JSON.stringify({ question }) });
      transcript.setState(result.state); transcript.scheduleRefresh();
    } catch (error) {
      window.alert(error.message);
    } finally {
      cancelBusy = false; render();
    }
  }

  let resetBusy = false;
  async function resetConversation() {
    if (resetBusy || answerOpen() || !isThisComputer() || !window.confirm(L().resetConfirm)) return;
    resetBusy = true; render();
    try {
      const result = await fetchJson('/api/reset', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Ineedbetterui-Agent': 'user' }, body: JSON.stringify({ confirm: true }) });
      transcript.setState(result.state); settings.setOpen(false); transcript.scheduleRefresh();
    } catch (error) {
      window.alert(error.message);
    } finally {
      resetBusy = false; render();
    }
  }
  async function setPin(target) {
    if (answerOpen()) return;
    try { const result = await fetchJson('/api/pin', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Ineedbetterui-Agent': 'user' }, body: JSON.stringify({ target }) }); transcript.setState(result.state); await transcript.syncPinned(); render(); }
    catch (error) { window.alert(error.message); }
  }
  async function setPinReply(active, persistent = false) {
    if (answerOpen()) return;
    try { const result = await fetchJson('/api/pin/reply', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Ineedbetterui-Agent': 'user' }, body: JSON.stringify({ active, persistent }) }); transcript.setState(result.state); render(); }
    catch (error) { window.alert(error.message); }
  }
  document.getElementById('theme').addEventListener('click', () => turnTheme(() => { root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark'; write(localStorage, themeKey, root.dataset.theme); updateThemeButton(); }));
  systemTheme.addEventListener('change', () => { if (!read(localStorage, themeKey)) turnTheme(applyTheme); });
  document.getElementById('question-mode').addEventListener('change', () => settings.markDirty('questionMode'));
  document.getElementById('reset-button').addEventListener('click', resetConversation);
  document.getElementById('answer-cancel').addEventListener('click', cancelAnswer);
  // An attached file is fetched like the API: another device adds the access
  // token it kept, which a plain link in a message cannot carry.
  document.addEventListener('click', event => {
    const link = event.target.closest && event.target.closest('a.file-link');
    if (link) link.href = withToken(link.getAttribute('href').replace(/[?&]t=[^&]*/, ''));
  });
  applyFontSize(read(localStorage, fontSizeKey));
  document.getElementById('font-size').addEventListener('change', () => settings.markDirty('fontSize'));
  document.getElementById('max-response-chars').addEventListener('input', event => { event.target.setCustomValidity(''); settings.markDirty('maxResponseChars'); });
  document.getElementById('message-count').addEventListener('input', event => { event.target.setCustomValidity(''); settings.markDirty('messageBatchSize'); });
  document.getElementById('settings-cancel').addEventListener('click', settings.cancel);
  document.getElementById('settings-apply').addEventListener('click', () => { void settings.apply(false); });
  document.getElementById('settings-panel').addEventListener('submit', event => { event.preventDefault(); void settings.apply(true); });
  document.getElementById('vis-pin').addEventListener('click', () => { view.pin = !view.pin; saveView(); render(); });
  scrollBottomButton.addEventListener('click', scrollToLatest);
  addEventListener('scroll', updateScrollBottomButton, { passive: true });
  addEventListener('resize', updateScrollBottomButton);
  const recheckScrollBottom = () => window.requestAnimationFrame(updateScrollBottomButton);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') recheckScrollBottom();
  });
  addEventListener('pageshow', recheckScrollBottom);
  addEventListener('focus', recheckScrollBottom);
  const scrollBoundsObserver = new ResizeObserver(updateScrollBottomButton);
  scrollBoundsObserver.observe(document.body);
  document.getElementById('settings-button').addEventListener('click', () => { if (document.getElementById('settings-overlay').hidden) settings.setOpen(true); else settings.cancel(); });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !document.getElementById('viewer-overlay').hidden) { closeViewer(); return; }
    if (event.key !== 'Escape' || document.getElementById('settings-overlay').hidden) return;
    settings.cancel();
  });
  // A link to a project file opens it in the editor on this computer; when no
  // editor can (another device, no editor found, an error) the page shows it.
  const viewerOverlay = document.getElementById('viewer-overlay');
  function closeViewer() { viewerOverlay.hidden = true; }
  async function showLocalFile(filePath, line, note) {
    try {
      const data = await fetchJson('/api/local?path=' + encodeURIComponent(filePath));
      const { highlightCode } = ineedbetteruiMarkdown;
      const extension = (data.path.split('.').pop() || '').toLowerCase();
      // Line by line, so every line is whole markup: a comment spanning lines
      // loses its colour after the first, which is the price of the numbers.
      const lines = data.content.replace(/\n$/, '').split('\n').map(text => highlightCode(text, extension));
      document.getElementById('viewer-path').textContent = data.path + (line ? ':' + line : '');
      document.getElementById('viewer-note').textContent = note || '';
      document.getElementById('viewer-code').innerHTML = lines.map((html, index) => '<span class="viewer-line' + (index + 1 === line ? ' viewer-target' : '') + '" data-no="' + (index + 1) + '">' + (html || ' ') + '</span>').join('\n');
      viewerOverlay.hidden = false;
      const target = viewerOverlay.querySelector('.viewer-target');
      if (target) target.scrollIntoView({ block: 'center' });
      else document.getElementById('viewer-code').scrollTop = 0;
    } catch (error) {
      window.alert(error.message);
    }
  }
  document.addEventListener('click', async event => {
    const link = event.target.closest && event.target.closest('a.local-link');
    if (!link) return;
    event.preventDefault();
    let filePath = link.dataset.path || '';
    try { filePath = decodeURIComponent(filePath); } catch {}
    const line = Number(link.dataset.line) || null;
    let note = '';
    if (isThisComputer()) {
      try {
        const result = await fetchJson('/api/local/open', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Ineedbetterui-Agent': 'user' }, body: JSON.stringify({ path: filePath, line }) });
        if (result.opened) return;
        note = result.reason || '';
      } catch (error) {
        note = error.message;
      }
    }
    await showLocalFile(filePath, line, note);
  });
  document.getElementById('viewer-close').addEventListener('click', closeViewer);
  viewerOverlay.addEventListener('pointerdown', event => { if (event.target === viewerOverlay) closeViewer(); });
  document.addEventListener('pointerdown', event => {
    // A click outside the panel (on the dimmed background) closes it.
    const overlay = document.getElementById('settings-overlay');
    if (overlay.hidden) return;
    if (document.getElementById('settings-panel').contains(event.target) || document.getElementById('settings-button').contains(event.target)) return;
    settings.cancel();
  });
  feature.bind?.({ getState: () => transcript.state, settings });
  const outlineLinkButton = document.getElementById('outline-link-btn');
  if (outlineLinkButton) {
    outlineLinkButton.addEventListener('click', async () => {
      if (!isThisComputer()) return;
      const linkInfo = transcript.state.outlineLink;
      if (linkInfo && linkInfo.port) {
        if (!window.confirm(L().outlineUnlinkConfirm)) return;
        try {
          const result = await fetchJson('/api/outline/link', { method: 'DELETE', headers: { 'Content-Type': 'application/json', 'X-Ineedbetterui-Agent': 'user' }, body: '{}' });
          if (result.state) transcript.setState(result.state);
          render();
        } catch (error) { window.alert(error.message); }
        return;
      }
      const raw = window.prompt(L().outlineLinkPrompt, '');
      if (!raw || !String(raw).trim()) return;
      const port = Number(String(raw).trim());
      try {
        const result = await fetchJson('/api/outline/link', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Ineedbetterui-Agent': 'user' }, body: JSON.stringify({ port }) });
        if (result.state) transcript.setState(result.state);
        render();
      } catch (error) { window.alert(error.message); }
    });
  }
  function selectedHookAgent() {
    const agents = transcript.state.agents || [];
    if (selectedChatAgent) return agents.find(agent => 'agent:' + agent.name === selectedChatAgent);
    if (!agents.some(agent => agent.canChat)) {
      return agents.find(agent => agent.liveBridge && agent.hookIssue) || transcript.state.terminalSetup;
    }
  }

  function renderHooksSetup() {
    if (!hooksSetup) return;
    const { hooksInstalled, hooksSetupRequired } = transcript.state;
    const agent = selectedHookAgent();
    const missingAgent = agent?.hookIssue?.code === 'hooks_not_installed';
    const needsSetup = hooksInstalled === false || missingAgent;
    if (agent?.canChat) hooksSetupReview = false;
    const needsRestart = !needsSetup && (agent?.hookIssue?.code === 'hooks_not_active' || hooksSetupReview);
    const open = isThisComputer() && hooksSetupRequired && (needsSetup || needsRestart);
    const heading = document.getElementById('hooks-setup-heading');
    heading.textContent = needsRestart ? 'Restart your agent' : 'Install recording hooks';
    const description = document.getElementById('hooks-setup-description');
    if (needsRestart) {
      const tool = CHAT_TOOL_LABELS[agent?.tool] || 'Codex CLI';
      const trust = !agent || agent.tool === 'codex'
        ? ' When prompted, review and approve the I Need Better UI hooks in Codex.'
        : '';
      description.textContent = `${agent ? agent.name + ': ' : ''}Recording hooks are installed and have not run in this session. Restart ${tool} to load them.${trust} Then invoke ineedbetterui again.`;
    } else {
      description.textContent = missingAgent
        ? `${agent.name}: Recording hooks are missing. Install them to continue.`
        : 'Install the hooks for your agent tools to continue. They remind agents to record each turn and catch unanswered messages before a session stops.';
    }
    if (appShell) appShell.inert = open;
    hooksSetupInstall.disabled = hooksSetupBusy;
    hooksSetupInstall.hidden = Boolean(needsRestart);
    hooksSetupCheck.disabled = hooksSetupBusy;
    hooksSetupCheck.textContent = needsRestart ? 'Check connection' : 'Check again';
    hooksSetupCheck.classList.toggle('primary-button', Boolean(needsRestart));
    hooksSetupManual.hidden = Boolean(needsRestart);
    if (open && !hooksSetup.open) hooksSetup.showModal();
    if (!open && hooksSetup.open) hooksSetup.close();
  }

  function showHooksSetupStatus(text) {
    hooksSetupStatus.textContent = text;
    hooksSetupStatus.hidden = !text;
  }

  async function refreshHooksSetup(install = false) {
    if (hooksSetupBusy) return;
    hooksSetupBusy = true;
    const agent = selectedHookAgent();
    const requiredTool = agent?.tool;
    showHooksSetupStatus(install ? 'Installing hooks…' : 'Checking hooks and connection…');
    renderHooksSetup();
    try {
      const data = await fetchJson('/api/hooks', install ? {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tool: requiredTool })
      } : { cache: 'no-store' });
      const installed = requiredTool ? data.tools?.[requiredTool] === true : data.installed === true;
      if (install && installed && data.results?.some(result => result.needsTrustApproval)) {
        hooksSetupReview = true;
      }
      transcript.setState({ ...transcript.state, hooksInstalled: data.installed });
      await transcript.scheduleRefresh();
      showHooksSetupStatus(!installed ? (install
        ? 'The required recording hooks were not installed. Use the terminal command below and check again.'
        : 'Recording hooks are still missing.') : '');
    } catch (error) {
      showHooksSetupStatus(error.message);
    } finally {
      hooksSetupBusy = false;
      renderHooksSetup();
    }
  }

  hooksSetup?.addEventListener('cancel', event => event.preventDefault());
  hooksSetup?.addEventListener('close', renderHooksSetup);
  hooksSetupInstall?.addEventListener('click', () => { void refreshHooksSetup(true); });
  hooksSetupCheck?.addEventListener('click', () => { void refreshHooksSetup(); });
  window.addEventListener('focus', () => { void transcript.scheduleRefresh(); });
  document.getElementById('hooks-setup-copy')?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText('ineedbetterui hooks install');
      showHooksSetupStatus('Command copied.');
    } catch {
      showHooksSetupStatus('Select the command below to copy it manually.');
    }
  });
  const chatAgentSelect = document.getElementById('chat-agent-select');
  const chatSpawnOverlay = document.getElementById('chat-spawn-overlay');
  const chatSpawnPanel = document.getElementById('chat-spawn-panel');
  const chatToolSelect = document.getElementById('chat-tool-select');
  const chatModelSelect = document.getElementById('chat-model-select');
  const chatEffortSelect = document.getElementById('chat-effort-select');
  const chatSpawnCancel = document.getElementById('chat-spawn-cancel');
  const chatSpawnConfirm = document.getElementById('chat-spawn-confirm');
  const chatNewBtn = document.getElementById('chat-new-btn');
  const chatSpawnPillClear = document.getElementById('chat-spawn-pill-clear');
  const chatInput = document.getElementById('chat-input');
  const chatSend = document.getElementById('chat-send');
  function renderSpawnPicker(toolSelect, modelSelect, effortSelect, confirmBtn) {
    const loggedInTools = getLoggedInChatTools();
    if (loggedInTools.length > 0) {
      if (!selectedChatTool || !loggedInTools.includes(selectedChatTool)) {
        selectedChatTool = loggedInTools.includes('claude') ? 'claude' : loggedInTools[0];
      }
      if (toolSelect) {
        const toolOpts = loggedInTools.map(tool => {
          const opt = document.createElement('option');
          opt.value = tool;
          opt.textContent = CHAT_TOOL_LABELS[tool] || tool;
          return opt;
        });
        toolSelect.replaceChildren(...toolOpts);
        toolSelect.value = selectedChatTool;
        toolSelect.disabled = chatBusy;
      }
      const cfg = getToolOptionConfig(selectedChatTool);
      const models = cfg.models;
      let chosenModelId = selectedChatModelByTool[selectedChatTool];
      if (chosenModelId === undefined || !models.some(m => m.id === chosenModelId)) {
        chosenModelId = cfg.defaultModel !== undefined && models.some(m => m.id === cfg.defaultModel)
          ? cfg.defaultModel
          : models[0].id;
        selectedChatModelByTool[selectedChatTool] = chosenModelId;
      }
      const modelEntry = models.find(m => m.id === chosenModelId) || models[0];
      if (modelSelect) {
        const modelOpts = models.map(m => {
          const opt = document.createElement('option');
          opt.value = m.id;
          opt.textContent = m.label || m.id || 'Default (latest)';
          return opt;
        });
        modelSelect.replaceChildren(...modelOpts);
        modelSelect.value = modelEntry.id;
        modelSelect.disabled = chatBusy;
      }
      const efforts = Array.isArray(modelEntry.efforts) && modelEntry.efforts.length > 0
        ? modelEntry.efforts
        : ['low', 'medium', 'high', 'xhigh'];
      let chosenEffort = selectedChatEffortByTool[selectedChatTool];
      if (!chosenEffort || !efforts.includes(chosenEffort)) {
        chosenEffort = modelEntry.defaultEffort && efforts.includes(modelEntry.defaultEffort)
          ? modelEntry.defaultEffort
          : (cfg.defaultEffort && efforts.includes(cfg.defaultEffort) ? cfg.defaultEffort : efforts[0]);
        selectedChatEffortByTool[selectedChatTool] = chosenEffort;
      }
      if (effortSelect) {
        const effortOpts = efforts.map(level => {
          const opt = document.createElement('option');
          opt.value = level;
          opt.textContent = level;
          return opt;
        });
        effortSelect.replaceChildren(...effortOpts);
        effortSelect.value = chosenEffort;
        effortSelect.disabled = chatBusy;
      }
      if (confirmBtn) confirmBtn.disabled = chatBusy;
    } else {
      selectedChatTool = '';
      if (toolSelect) {
        const opt = document.createElement('option');
        opt.value = '';
        opt.textContent = 'No logged-in tools detected';
        opt.disabled = true;
        toolSelect.replaceChildren(opt);
        toolSelect.value = '';
        toolSelect.disabled = true;
      }
      if (modelSelect) {
        modelSelect.replaceChildren();
        modelSelect.disabled = true;
      }
      if (effortSelect) {
        effortSelect.replaceChildren();
        effortSelect.disabled = true;
      }
      if (confirmBtn) confirmBtn.disabled = true;
    }
  }
  function openSpawnModal() {
    if (!chatSpawnOverlay || chatBusy) return;
    void loadChatTools();
    renderSpawnPicker(chatToolSelect, chatModelSelect, chatEffortSelect, chatSpawnConfirm);
    chatSpawnOverlay.hidden = false;
    if (chatToolSelect && !chatToolSelect.disabled) chatToolSelect.focus();
  }
  function closeSpawnModal() {
    if (!chatSpawnOverlay) return;
    chatSpawnOverlay.hidden = true;
  }
  function autoSizeTextarea(el, maxHeight = 140) {
    if (!el) return;
    el.style.height = 'auto';
    const next = Math.min(el.scrollHeight, maxHeight);
    el.style.height = next + 'px';
    el.style.overflowY = el.scrollHeight > maxHeight ? 'auto' : 'hidden';
  }
  if (chatAgentSelect) {
    chatAgentSelect.addEventListener('change', () => {
      selectedChatAgent = chatAgentSelect.value;
      chatAgentUserChosen = true;
      chatSpawnMode = false;
      renderChatComposer();
    });
  }
  if (chatNewBtn) {
    chatNewBtn.addEventListener('click', () => {
      openSpawnModal();
    });
  }
  if (chatSpawnCancel) {
    chatSpawnCancel.addEventListener('click', () => {
      closeSpawnModal();
    });
  }
  if (chatSpawnOverlay) {
    chatSpawnOverlay.addEventListener('click', event => {
      if (event.target === chatSpawnOverlay) closeSpawnModal();
    });
    chatSpawnOverlay.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeSpawnModal();
      }
    });
  }
  if (chatSpawnPanel) {
    chatSpawnPanel.addEventListener('submit', event => {
      event.preventDefault();
      if (!selectedChatTool) return;
      chatSpawnMode = true;
      closeSpawnModal();
      renderChatComposer();
      if (chatInput) chatInput.focus();
    });
  }
  if (chatSpawnPillClear) {
    chatSpawnPillClear.addEventListener('click', () => {
      if (chatBusy) return;
      chatSpawnMode = false;
      renderChatComposer();
    });
  }
  if (chatToolSelect) {
    chatToolSelect.addEventListener('change', () => {
      selectedChatTool = chatToolSelect.value;
      renderSpawnPicker(chatToolSelect, chatModelSelect, chatEffortSelect, chatSpawnConfirm);
    });
  }
  if (chatModelSelect) {
    chatModelSelect.addEventListener('change', () => {
      if (!selectedChatTool) return;
      const tool = selectedChatTool;
      selectedChatModelByTool[tool] = chatModelSelect.value;
      const cfg = getToolOptionConfig(tool);
      const modelEntry = cfg.models.find(m => m.id === chatModelSelect.value);
      if (modelEntry && Array.isArray(modelEntry.efforts) && !modelEntry.efforts.includes(selectedChatEffortByTool[tool])) {
        selectedChatEffortByTool[tool] = modelEntry.defaultEffort || modelEntry.efforts[0] || 'medium';
      }
      renderSpawnPicker(chatToolSelect, chatModelSelect, chatEffortSelect, chatSpawnConfirm);
    });
  }
  if (chatEffortSelect) {
    chatEffortSelect.addEventListener('change', () => {
      if (!selectedChatTool) return;
      selectedChatEffortByTool[selectedChatTool] = chatEffortSelect.value;
    });
  }
  setInterval(() => {
    if (!isThisComputer()) return;
    if (!chatSpawnMode && selectedChatAgent.startsWith('agent:')) {
      updateChatCacheBadge();
    }
    refreshAgentOptionLabels();
  }, 15000);
  async function submitNativeChat() {
    if (!isThisComputer() || chatBusy || answerOpen() || !chatInput) return;
    if (!chatSpawnMode && !chatAgents.some(agent => agent.canChat && selectedChatAgent === 'agent:' + agent.name)) return;
    const text = (chatInput.value || '').trim();
    if (!text) return;
    chatBusy = true;
    renderChatComposer();
    try {
      if (chatSpawnMode) {
        const loggedInTools = getLoggedInChatTools();
        const tool = selectedChatTool && loggedInTools.includes(selectedChatTool) ? selectedChatTool : '';
        if (!tool) {
          throw new Error('Select a logged-in CLI tool to spawn a new agent.');
        }
        const model = chatModelSelect && !chatModelSelect.hidden ? chatModelSelect.value : (selectedChatModelByTool[tool] || '');
        const effort = chatEffortSelect && !chatEffortSelect.hidden ? chatEffortSelect.value : (selectedChatEffortByTool[tool] || '');
        const result = await fetchJson('/api/chat/spawn', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Ineedbetterui-Agent': 'user' },
          body: JSON.stringify({
            tool,
            text,
            ...(model ? { model } : {}),
            ...(effort ? { effort } : {})
          })
        });
        chatInput.value = '';
        autoSizeTextarea(chatInput);
        chatSpawnMode = false;
        if (result.agent) { selectedChatAgent = 'agent:' + result.agent; chatAgentUserChosen = true; }
        if (result.state) transcript.setState(result.state);
      } else if (selectedChatAgent.startsWith('agent:')) {
        const agent = selectedChatAgent.slice('agent:'.length);
        const result = await fetchJson('/api/chat/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Ineedbetterui-Agent': 'user' },
          body: JSON.stringify({ agent, text })
        });
        chatInput.value = '';
        autoSizeTextarea(chatInput);
        if (result.state) transcript.setState(result.state);
      }
      await loadChatTools();
      transcript.scheduleRefresh();
    } catch (error) {
      await loadChatTools();
      window.alert(error.message);
    } finally {
      chatBusy = false;
      renderChatComposer();
    }
  }
  if (chatSend) {
    chatSend.addEventListener('click', () => { void submitNativeChat(); });
  }
  if (chatInput) {
    chatInput.addEventListener('input', () => autoSizeTextarea(chatInput));
    chatInput.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        void submitNativeChat();
      }
    });
  }
  const sideChatDrawer = document.getElementById('side-chat-drawer');
  const sideChatAnchorEl = document.getElementById('side-chat-anchor');
  const sideChatThreadSelect = document.getElementById('side-chat-thread-select');
  const sideChatNewBtn = document.getElementById('side-chat-new');
  const sideChatToolSelect = document.getElementById('side-chat-tool');
  const sideChatModelSelect = document.getElementById('side-chat-model');
  const sideChatEffortSelect = document.getElementById('side-chat-effort');
  const sideChatDetails = document.getElementById('side-chat-details');
  const sideChatCloseBtn = document.getElementById('side-chat-close');
  const sideChatMessagesEl = document.getElementById('side-chat-messages');
  const sideChatForm = document.getElementById('side-chat-form');
  const sideChatInput = document.getElementById('side-chat-input');
  const sideChatSendBtn = document.getElementById('side-chat-send');
  let sideChatOpen = false;
  let sideChatAnchorId = null;
  let sideChatThreads = [];
  let sideChatCurrentThreadId = null;
  let sideChatEntries = [];
  let sideChatBusy = false;
  let sideChatDefaults = null;
  let sideChatConfig = {};

  function sideChatOptions(select, choices, value) {
    const options = choices.map(([id, label]) => {
      const option = document.createElement('option');
      option.value = id;
      option.textContent = label;
      return option;
    });
    select.replaceChildren(...options);
    select.value = value;
  }

  function renderSideChatConfig(thread) {
    const locked = Boolean(thread?.entryCount);
    const config = locked ? thread : sideChatConfig;
    const tools = getLoggedInChatTools();
    if (config.tool && !tools.includes(config.tool)) tools.unshift(config.tool);
    const cfg = config.tool ? getToolOptionConfig(config.tool) : null;
    const models = cfg?.models || [];
    const model = models.find(item => item.id === config.model);
    const modelChoices = models.filter(item => item.id).map(item => [item.id, item.label]);
    if (config.model && !model) modelChoices.unshift([config.model, config.model]);
    const efforts = [...(model?.efforts || models.find(item => !item.id)?.efforts || [])];
    if (config.effort && !efforts.includes(config.effort)) efforts.unshift(config.effort);
    sideChatOptions(sideChatToolSelect, tools.map(tool => [tool, CHAT_TOOL_LABELS[tool]]), config.tool || '');
    sideChatOptions(sideChatModelSelect, [['', 'CLI default'], ...modelChoices], config.model || '');
    sideChatOptions(sideChatEffortSelect, [['', 'Default effort'], ...efforts.map(level => [level, level])], config.effort || '');
    for (const select of [sideChatToolSelect, sideChatModelSelect, sideChatEffortSelect]) {
      select.hidden = !isThisComputer();
      select.disabled = sideChatBusy || !sideChatDefaults || locked;
    }
  }

  function renderSideChatDrawer() {
    if (!sideChatDrawer) return;
    sideChatDrawer.hidden = !sideChatOpen || !sideChatAnchorId;
    if (sideChatDrawer.hidden) return;
    if (sideChatAnchorEl) sideChatAnchorEl.textContent = sideChatAnchorId || '';
    if (sideChatForm) sideChatForm.hidden = !isThisComputer();
    if (sideChatNewBtn) {
      sideChatNewBtn.hidden = !isThisComputer();
      sideChatNewBtn.disabled = sideChatBusy;
    }
    const thread = sideChatThreads.find(item => item.id === sideChatCurrentThreadId);
    renderSideChatConfig(thread);
    if (sideChatDetails) {
      const contextLabel = thread?.contextMode === 'native' ? 'Native fork'
        : thread?.contextMode === 'transcript' ? 'Message context' : '';
      const cacheLabel = Number.isSafeInteger(thread?.cachedInputTokens)
        ? `First turn: ${thread.cachedInputTokens.toLocaleString()} cached input tokens` : '';
      sideChatDetails.textContent = [contextLabel, cacheLabel].filter(Boolean).join(' · ');
      sideChatDetails.hidden = !sideChatDetails.textContent;
    }
    if (sideChatThreadSelect) {
      const opts = [Object.assign(document.createElement('option'), { value: '', textContent: 'New side chat' })];
      for (const thread of sideChatThreads) {
        const opt = document.createElement('option');
        opt.value = thread.id;
        const labelParts = [thread.id];
        if (thread.tool) labelParts.push(thread.tool);
        if (thread.entryCount) labelParts.push(`(${thread.entryCount})`);
        opt.textContent = thread.title ? `${thread.id}: ${thread.title}` : labelParts.join(' · ');
        opts.push(opt);
      }
      sideChatThreadSelect.replaceChildren(...opts);
      sideChatThreadSelect.value = thread?.id || '';
      sideChatThreadSelect.disabled = sideChatBusy;
    }
    if (sideChatInput) sideChatInput.disabled = sideChatBusy;
    if (sideChatSendBtn) {
      sideChatSendBtn.disabled = sideChatBusy || !sideChatDefaults || !(thread?.tool || sideChatConfig.tool);
      sideChatSendBtn.textContent = sideChatBusy ? 'Sending…' : 'Send';
    }
    renderSideChatMessages();
  }

  function renderSideChatMessages() {
    if (!sideChatMessagesEl) return;
    if (!sideChatEntries.length) {
      const emptyNote = document.createElement('p');
      emptyNote.className = 'side-chat-empty muted';
      emptyNote.textContent = `No messages in this side thread yet. Context is scoped up to ${sideChatAnchorId || ''}.`;
      sideChatMessagesEl.replaceChildren(emptyNote);
      return;
    }
    const items = sideChatEntries.map(entry => {
      const card = document.createElement('article');
      card.className = 'side-chat-item';
      card.dataset.kind = entry.kind || 'other';
      const meta = document.createElement('div');
      meta.className = 'side-chat-item-meta';
      const who = document.createElement('span');
      who.className = 'side-chat-item-author';
      who.textContent = entry.kind === 'question' ? 'You' : (entry.agent || 'Agent');
      meta.append(who);
      const body = document.createElement('div');
      body.className = 'side-chat-item-body';
      body.innerHTML = ineedbetteruiMarkdown.renderMarkdown(entry.body || '');
      card.append(meta, body);
      return card;
    });
    sideChatMessagesEl.replaceChildren(...items);
    sideChatMessagesEl.scrollTop = sideChatMessagesEl.scrollHeight;
  }

  async function loadSideThreadContext(threadId) {
    sideChatCurrentThreadId = threadId || null;
    sideChatEntries = [];
    renderSideChatDrawer();
    if (!threadId) {
      return;
    }
    try {
      const data = await fetchJson('/api/threads/' + encodeURIComponent(threadId) + '/context', { cache: 'no-store' });
      if (sideChatCurrentThreadId !== threadId) return;
      sideChatEntries = Array.isArray(data.threadEntries) ? data.threadEntries : (data.thread?.entries || []);
      renderSideChatDrawer();
    } catch {}
  }

  async function refreshSideThreadsForAnchor(anchorEntryId, preferredThreadId = null) {
    if (!anchorEntryId) return;
    try {
      const data = await fetchJson('/api/threads?anchorEntryId=' + encodeURIComponent(anchorEntryId), { cache: 'no-store' });
      if (sideChatAnchorId !== anchorEntryId) return;
      if (!sideChatDefaults) {
        sideChatDefaults = data.defaults || {};
        sideChatConfig = { ...sideChatDefaults, tool: sideChatDefaults.tool || getLoggedInChatTools()[0] || '' };
      }
      sideChatThreads = Array.isArray(data.threads) ? data.threads : [];
      if (preferredThreadId && sideChatThreads.some(item => item.id === preferredThreadId)) {
        sideChatCurrentThreadId = preferredThreadId;
      } else if (!sideChatThreads.some(item => item.id === sideChatCurrentThreadId)) {
        sideChatCurrentThreadId = null;
      }
      if (sideChatCurrentThreadId) {
        await loadSideThreadContext(sideChatCurrentThreadId);
      } else {
        sideChatEntries = [];
        renderSideChatDrawer();
      }
    } catch {
      renderSideChatDrawer();
    }
  }

  function openSideChat(anchorEntryId) {
    if (!anchorEntryId || sideChatBusy) return;
    if (sideChatAnchorId === anchorEntryId) {
      sideChatOpen = true;
      renderSideChatDrawer();
      sideChatInput?.focus();
      return;
    }
    sideChatAnchorId = anchorEntryId;
    sideChatOpen = true;
    sideChatThreads = [];
    sideChatCurrentThreadId = null;
    sideChatEntries = [];
    sideChatDefaults = null;
    sideChatConfig = {};
    renderSideChatDrawer();
    sideChatInput?.focus();
    void loadChatTools().then(() => refreshSideThreadsForAnchor(anchorEntryId));
  }

  function closeSideChat() {
    sideChatOpen = false;
    renderSideChatDrawer();
  }

  async function submitSideChatMessage(event) {
    if (event) event.preventDefault();
    if (!isThisComputer() || sideChatBusy || !sideChatAnchorId || !sideChatInput || sideChatSendBtn.disabled) return;
    const text = (sideChatInput.value || '').trim();
    if (!text) return;
    sideChatBusy = true;
    renderSideChatDrawer();
    try {
      let threadId = sideChatCurrentThreadId;
      const existing = sideChatThreads.find(item => item.id === threadId);
      const config = existing?.entryCount ? {} : sideChatConfig;
      if (!threadId) {
        const created = await fetchJson('/api/threads', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Ineedbetterui-Agent': 'user' },
          body: JSON.stringify({ anchorEntryId: sideChatAnchorId, ...config })
        });
        threadId = created.thread?.id;
        sideChatCurrentThreadId = threadId;
      }
      const result = await fetchJson('/api/threads/' + encodeURIComponent(threadId) + '/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Ineedbetterui-Agent': 'user' },
        body: JSON.stringify({ text, ...config })
      });
      sideChatInput.value = '';
      autoSizeTextarea(sideChatInput);
      if (result.state) transcript.setState(result.state);
      sideChatEntries = Array.isArray(result.entries) ? result.entries : (result.thread?.entries || []);
      await refreshSideThreadsForAnchor(sideChatAnchorId, threadId);
      render();
    } catch (error) {
      window.alert(error.message);
    } finally {
      sideChatBusy = false;
      renderSideChatDrawer();
    }
  }

  if (sideChatCloseBtn) {
    sideChatCloseBtn.addEventListener('click', closeSideChat);
  }
  if (sideChatThreadSelect) {
    sideChatThreadSelect.addEventListener('change', () => {
      const nextId = sideChatThreadSelect.value;
      void loadSideThreadContext(nextId);
    });
  }
  if (sideChatNewBtn) {
    sideChatNewBtn.addEventListener('click', () => {
      if (sideChatBusy) return;
      void loadSideThreadContext(null);
      sideChatInput?.focus();
    });
  }
  sideChatToolSelect?.addEventListener('change', () => {
    const tool = sideChatToolSelect.value;
    sideChatConfig = { tool, model: getToolOptionConfig(tool).defaultModel || '', effort: '' };
    renderSideChatDrawer();
  });
  sideChatModelSelect?.addEventListener('change', () => {
    sideChatConfig.model = sideChatModelSelect.value;
    sideChatConfig.effort = '';
    renderSideChatDrawer();
  });
  sideChatEffortSelect?.addEventListener('change', () => {
    sideChatConfig.effort = sideChatEffortSelect.value;
  });
  if (sideChatForm) {
    sideChatForm.addEventListener('submit', submitSideChatMessage);
  }
  if (sideChatInput) {
    sideChatInput.addEventListener('input', () => autoSizeTextarea(sideChatInput));
    sideChatInput.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        void submitSideChatMessage();
      }
    });
  }
  // Clearing the outline is the user's call; the agent only moves items to done.
  document.getElementById('outline-clear').addEventListener('click', async () => {
    if (!window.confirm(L().clearOutlineConfirm)) return;
    try {
      const result = await fetchJson('/api/outline', { method: 'DELETE', headers: { 'Content-Type': 'application/json', 'X-Ineedbetterui-Agent': 'user' } });
      transcript.setState(result.state); render();
    } catch (error) { window.alert(error.message); }
  });
  applyTheme();
  render();
  // The first refresh loads the state and the latest page (the page has no
  // head yet, so it reloads), then the reading position is restored.
  let savedView = null;
  try { savedView = JSON.parse(sessionStorage.getItem(viewKey) || 'null'); sessionStorage.removeItem(viewKey); } catch {}
  transcript.start(savedView);
  addEventListener('pagehide', () => write(sessionStorage, viewKey, JSON.stringify(captureView())));
})();
