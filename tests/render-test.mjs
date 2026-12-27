import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApiClient } from './helpers/api-client.mjs';
import { createResults } from './helpers/results.mjs';
import { startServer, stopServer } from './helpers/server.mjs';
import { removeTemp } from './helpers/temp.mjs';

const { check, finish } = createResults();

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'inbu-verify-'));
const projectDir = path.join(tmp, 'project');
fs.mkdirSync(projectDir);
const server = startServer(projectDir);
await server.ready;
const base = server.url();
const apiClient = createApiClient();
const call = (method, route, body, headers) => apiClient.request(base, method, route, body, headers);

try {
  const html = await (await fetch(base + '/')).text();
  const clientSource = html.slice(html.lastIndexOf('<script>') + '<script>'.length, html.lastIndexOf('</script>'));
  try { new Function(clientSource); check('client script compiles', true); }
  catch (error) { check('client script compiles', false, error.message); }
  check('code block background rule wins over .entry pre', html.includes('.entry pre.code-block{background:var(--code-bg)'));
  check('page offers the cancel button and names an unanswered question', html.includes('id="answer-cancel"') && html.includes('.answer-cancel{') && html.includes('has said nothing for more than 10 minutes') && html.includes('answerCancelled'));
  check('collapsed sidebar controls are hidden, not only transparent', html.includes('.sidebar:not(.open) .outline-clear,.sidebar:not(.open) #settings-button{opacity:0;visibility:hidden}'));

  const markdownStart = clientSource.indexOf('const ineedbetteruiMarkdown =');
  const entriesStart = clientSource.indexOf('\nconst ineedbetteruiEntries =', markdownStart);
  const settingsStart = clientSource.indexOf('\nconst ineedbetteruiSettings =', entriesStart);
  const layoutStart = clientSource.indexOf('\nconst ineedbetteruiLayout =', settingsStart);
  const transcriptStart = clientSource.indexOf('\nconst ineedbetteruiTranscript =', layoutStart);
  const pageStart = clientSource.indexOf('\n(() => {', transcriptStart);
  const markdownSource = clientSource.slice(markdownStart, entriesStart);
  const transcriptSource = clientSource.slice(transcriptStart, pageStart);
  check('client controllers are assembled before the page', entriesStart > markdownStart && settingsStart > entriesStart && layoutStart > settingsStart && transcriptStart > layoutStart && pageStart > transcriptStart);
  const buttonSource = clientSource.slice(entriesStart, settingsStart).replace('return { clear, makePinnedEntry, render };', 'return { addReplyButton, makeEntry };');
  const buttonCalls = [];
  const buttonState = { pin: { target: 'doc', replyActive: false, replyPersistent: false } };
  const makeButtonNode = () => ({ dataset: {}, isConnected: true, handlers: {}, children: [], classList: { list: [], add(...names) { this.list.push(...names); }, remove(...names) { this.list = this.list.filter(name => !names.includes(name)); }, contains(name) { return this.list.includes(name); } }, setAttribute() {}, append(node) { this.children.push(node); }, replaceChildren(...nodes) { this.textContent = nodes.filter(node => typeof node === 'string').join(''); this.children = nodes.filter(node => typeof node !== 'string'); }, addEventListener(name, fn) { this.handlers[name] = fn; } });
  const buttonDocument = {
    createElement: () => ({ ...makeButtonNode(), querySelectorAll: () => [] }),
    createElementNS: makeButtonNode
  };
  const openedSideChats = [];
  const buttons = new Function(`${buttonSource}; return ineedbetteruiEntries;`)().create({
    document: buttonDocument, language: 'en',
    markdown: { renderMarkdown: text => text, splitMemoryCitation: () => null },
    labels: () => ({
      kind: { question: 'Question', report: 'Report' }, pin: 'Pin', sideChat: 'Side chat', followUp: 'Follow-up',
      addReply: 'Add reply', addReplyActive: 'On', addReplyPersistent: 'Locked',
      addReplyHint: 'Double-click to keep on.', addReplyUnlock: 'Click to turn off.'
    }),
    getState: () => buttonState, setPinReply: (...args) => buttonCalls.push(args),
    openSideChat: id => openedSideChats.push(id)
  });
  const prompt = { id: 'question', kind: 'question', time: '2026-01-01T00:00:00Z', body: 'Question' };
  const response = { ...prompt, id: 'response', kind: 'report', body: 'Answer', agent: 'agent-example' };
  const promptMeta = buttons.makeEntry(prompt, false).children[0];
  const responseActions = buttons.makeEntry(response, false).children[0].children.find(node => node.className === 'entry-actions');
  const userActions = buttons.makeEntry({ ...response, agent: 'user' }, false).children[0].children.find(node => node.className === 'entry-actions');
  responseActions?.children[0]?.handlers.click();
  check('only responses have a side chat button, directly before Pin',
    promptMeta.children.every(node => node.className !== 'entry-actions') &&
      responseActions?.children.map(node => node.className).join(',') === 'side-chat-toggle,pin-toggle' &&
      userActions?.children.map(node => node.className).join(',') === 'pin-toggle' &&
      openedSideChats[0] === 'response');
  const followUpMeta = buttons.makeEntry({ ...response, id: 'later', followUp: 'a-7' }, false).children[0];
  check('a follow-up names the question it belongs to, and other replies carry no such label',
    followUpMeta.children.find(node => node.className === 'follow-up-label')?.textContent === 'Follow-up · a-7' &&
      promptMeta.children.every(node => node.className !== 'follow-up-label'));
  const doubleButton = buttons.addReplyButton('doc');
  doubleButton.handlers.click({ detail: 1 });
  doubleButton.handlers.click({ detail: 2 });
  doubleButton.handlers.dblclick({ preventDefault() {} });
  check('double-click draws the lock and starts its animation at once', doubleButton.dataset.persistent === 'true' && doubleButton.classList.contains('is-locking') && doubleButton.children[0]?.classList.contains('is-closed'), doubleButton.dataset);
  await new Promise(resolve => setTimeout(resolve, 450));
  check('Add reply double-click enables persistence without sending the single-click toggle', JSON.stringify(buttonCalls) === '[[true,true]]', buttonCalls);
  buttonCalls.length = 0;
  const singleButton = buttons.addReplyButton('doc');
  check('Add reply that is off shows no lock', singleButton.children.length === 0, singleButton.children);
  singleButton.handlers.click({ detail: 1 });
  check('the first click shows its result at once, before the request is sent', singleButton.dataset.active === 'true' && singleButton.children[0]?.classList.contains('is-open') && buttonCalls.length === 0, singleButton.dataset);
  await new Promise(resolve => setTimeout(resolve, 450));
  check('Add reply single-click enables only one reply', JSON.stringify(buttonCalls) === '[[true,false]]', buttonCalls);
  buttonCalls.length = 0;
  buttonState.pin.replyActive = true;
  const oneShotButton = buttons.addReplyButton('doc');
  check('one-shot Add reply shows an open lock', oneShotButton.children[0]?.classList.contains('is-open') && !oneShotButton.classList.contains('is-locking'), oneShotButton.children);
  buttonState.pin.replyPersistent = true;
  const lockedButton = buttons.addReplyButton('doc');
  check('Add reply plays the lock animation when it becomes locked', lockedButton.classList.contains('is-locking') && lockedButton.children[0]?.classList.contains('is-closed') && lockedButton.textContent === 'Add reply', lockedButton.classList.list);
  lockedButton.handlers.click({ detail: 0 });
  check('keyboard activation immediately turns persistent Add reply off', lockedButton.dataset.persistent === 'false' && lockedButton.dataset.active === 'false' && lockedButton.children.length === 0 && JSON.stringify(buttonCalls) === '[[false,false]]', buttonCalls);
  buttonCalls.length = 0;
  const resumedButton = buttons.addReplyButton('doc');
  check('a redraw during the lock animation resumes it', resumedButton.classList.contains('is-locking'), resumedButton.classList.list);
  await new Promise(resolve => setTimeout(resolve, 750));
  const staleButton = buttons.addReplyButton('doc');
  check('a later redraw of a locked Add reply does not replay the animation', !staleButton.classList.contains('is-locking'), staleButton.classList.list);
  staleButton.handlers.click({ detail: 1 });
  buttonState.pin.target = 'other';
  await new Promise(resolve => setTimeout(resolve, 450));
  check('a pending click cannot change Add reply after its pin changes', buttonCalls.length === 0, buttonCalls);
  const { highlightCode, inlineMarkdown, renderMarkdown, splitMemoryCitation } = new Function(`${markdownSource}; return ineedbetteruiMarkdown;`)();
  const { fetchEntries, signature } = new Function(`${transcriptSource}; return ineedbetteruiTranscript;`)();
  const tok = (kind, text) => `<span class="tok-${kind}">${text}</span>`;
  const calm = { answering: { open: true, progress: 'reading', quiet: false, subagents: 0 } };
  check('overdue progress and a change in working subagents redraw the page',
    signature(calm) === signature({ answering: { ...calm.answering } }) &&
      signature(calm) !== signature({ answering: { ...calm.answering, quiet: true } }) &&
      signature(calm) !== signature({ answering: { ...calm.answering, subagents: 1 } }));
  const estimateSource = clientSource.slice(clientSource.indexOf('  const CACHE_REFERENCE_WINDOW_MS'), clientSource.indexOf('  const CHAT_TOOL_ORDER'))
    + clientSource.slice(clientSource.indexOf('  function formatCacheDuration'), clientSource.indexOf('  function defaultToolOptionFallback'))
    + clientSource.slice(clientSource.indexOf('  function cacheEstimate'), clientSource.indexOf('  function updateChatCacheBadge'));
  const cacheEstimate = new Function(`${estimateSource}; return cacheEstimate;`)();
  const minute = 60 * 1000;
  check('a known cache lifetime counts down, an unknown one stays a guess',
    cacheEstimate(8 * minute, 3600).text === 'Cache warm for about 52m' && cacheEstimate(61 * minute, 3600).text === 'Cache likely expired' &&
      cacheEstimate(2 * minute, null).text === 'Cache may be warm' && cacheEstimate(8 * minute, null).text === 'Cache may be cold',
    JSON.stringify([cacheEstimate(8 * minute, 3600), cacheEstimate(8 * minute, null)]));
  check('markdown: inline renderer is public for entry headings', inlineMarkdown('**Title**') === '<strong>Title</strong>');
  const cases = [
    ['js line comment', 'js', 'const a = 1; // note', [tok('keyword', 'const'), tok('comment', '// note'), tok('number', '1')]],
    ['js hash is not a comment', 'js', 'this.#priv', [], ['tok-comment']],
    ['ts alias', 'ts', 'let a', [tok('keyword', 'let')]],
    ['json key', 'json', '{"key": 12}', [tok('function', '&quot;key&quot;'), tok('number', '12')]],
    ['bash hash rules', 'bash', 'echo "a # b" ${#arr} # real', [tok('string', '&quot;a # b&quot;'), tok('comment', '# real')], ['tok-comment">#arr']],
    ['html', 'svg', '<div class="x"><!-- c --></div>', ['&lt;' + tok('keyword', 'div'), tok('function', 'class'), tok('comment', '&lt;!-- c --&gt;')]],
    ['css', 'css', '.a { color: red !important; }', [tok('function', 'color'), tok('keyword', '!important')]],
    ['unknown language plain', 'foo', '<script>alert(1)</script>', ['&lt;script&gt;alert(1)&lt;/script&gt;'], ['<span']],
  ];
  for (const [name, lang, code, includes, excludes = []] of cases) {
    const result = highlightCode(code, lang);
    check(`highlight: ${name}`, includes.every(part => result.includes(part)) && !excludes.some(part => result.includes(part)), result);
  }
  const xss = renderMarkdown('\u0060\u0060\u0060html\n<img src=x onerror=alert(1)>\n**bold**\n\u0060\u0060\u0060');
  check('markdown: html block stays inert', !xss.includes('<img') && !xss.includes('<strong>'), xss);

  const md = renderMarkdown('# Title\n## Sub\n\n> quoted line\n> second\n\nplain *italic* and _also_ with line<br>break');
  check('markdown: headings render below the entry heading level', md.includes('<h4 class="md-heading">Title</h4>') && md.includes('<h5 class="md-heading">Sub</h5>'), md);
  check('markdown: blockquote joins its lines', md.includes('<blockquote>quoted line<br>second</blockquote>'), md);
  const rules = renderMarkdown('above\n---\n- - -\n***\nbelow\n\n- item');
  check('markdown: ---, - - - and *** become rules, and a list still renders', rules === '<p>above</p><hr><hr><hr><p>below</p><ul><li>item</li></ul>', rules);
  check('markdown: a table separator is not a rule', renderMarkdown('| a | b |\n|---|---|\n| c | d |').includes('<table>'));
  const remarked = renderMarkdown('| a | b |\n|---|---|\n| 1 | 2 |\n> note on 2\n<!-- hidden remark -->\n| 3 | 4 |');
  check('markdown: remarks between table rows become full-width note rows and the table goes on', remarked.split('<table>').length === 2 && remarked.includes('<tr class="table-note"><td colspan="2">note on 2</td></tr>') && remarked.includes('<td colspan="2">hidden remark</td>') && remarked.includes('<td>3</td><td>4</td>') && !remarked.includes('| 3 |'), remarked);
  const separate = renderMarkdown('| a | b |\n|---|---|\n| 1 | 2 |\ntext\n| c | d |\n|---|---|\n| 5 | 6 |');
  check('markdown: a line before a new table header still starts a new table', separate.split('<table>').length === 3 && separate.includes('<p>text</p>'), separate);
  const blankGap = renderMarkdown('| a | b |\n|---|---|\n| 1 | 2 |\n\n> after\n| 3 | 4 |');
  check('markdown: a blank line still ends a table', blankGap.split('<table>').length === 2 && !blankGap.includes('table-note'), blankGap);
  const otherWidth = renderMarkdown('| a | b |\n|---|---|\n| 1 | 2 |\nmemo\n| x | y | z |');
  check('markdown: a row of another width after a remark is not pulled into the table', !otherWidth.includes('table-note') && otherWidth.includes('memo'), otherWidth);
  const explainedSteps = renderMarkdown('1. **First**\n\nFirst explanation.\n\n1. **Second**\n\nSecond explanation.\n\n1. **Third**\n\nThird explanation.\n\n1. **Fourth**');
  check('markdown: ordered steps continue across blank lines and explanation paragraphs', explainedSteps === '<ol><li><strong>First</strong></li></ol><p>First explanation.</p><ol start="2"><li><strong>Second</strong></li></ol><p>Second explanation.</p><ol start="3"><li><strong>Third</strong></li></ol><p>Third explanation.</p><ol start="4"><li><strong>Fourth</strong></li></ol>', explainedSteps);
  check('markdown: ordered lists honor the first number and increment repeated markers', renderMarkdown('5. First\n1. Second\n\n1. Third') === '<ol start="5"><li>First</li><li>Second</li></ol><ol start="7"><li>Third</li></ol>');
  for (const boundary of ['# New section', '---', '> Quote', '- Bullet', '| a | b |\n|---|---|\n| c | d |', '~~~\ncode\n~~~']) {
    const separated = renderMarkdown('1. First\n\n' + boundary + '\n\n1. New list');
    check('markdown: ordered numbering resets after ' + boundary.split('\n')[0], separated.endsWith('<ol><li>New list</li></ol>'), separated);
  }
  check('markdown: ordered numbering is local to each message', renderMarkdown('1. Independent') === '<ol><li>Independent</li></ol>');
  const fileLink = renderMarkdown('[report.pdf](/api/files/0123456789ab/report.pdf) and [docs](/guide)');
  check('markdown: an attached-file link downloads; other links open as before', fileLink.includes('<a class="file-link" href="/api/files/0123456789ab/report.pdf" download>report.pdf</a>') && fileLink.includes('<a href="/guide" target="_blank" rel="noreferrer">docs</a>'), fileLink);
  const localLink = renderMarkdown('[app.js:42](file:src/app.js#L42) and [readme](file:README.md)');
  check('markdown: a file: link becomes a local-file link with its path and line', localLink.includes('<a class="local-link" href="#" data-path="src/app.js" data-line="42">app.js:42</a>') && localLink.includes('<a class="local-link" href="#" data-path="README.md">readme</a>'), localLink);
  check('markdown: a file: link cannot break out of its attribute', !renderMarkdown('[x](file:a"onclick=alert(1))').includes('"onclick'));
  const bare = renderMarkdown('Open http://127.0.0.1:5000/api/files/0123456789ab/a.md, or see **https://example.com/a_b?x=1&y=2**. Not `https://in.code` and "https://quoted.example".');
  check('markdown: a bare web address becomes a clickable link, without trailing punctuation', bare.includes('<a href="http://127.0.0.1:5000/api/files/0123456789ab/a.md" target="_blank" rel="noreferrer">http://127.0.0.1:5000/api/files/0123456789ab/a.md</a>,'), bare);
  check('markdown: a bare address inside bold or with a query keeps its whole address', bare.includes('<strong><a href="https://example.com/a_b?x=1&amp;y=2" target="_blank" rel="noreferrer">https://example.com/a_b?x=1&amp;y=2</a></strong>'), bare);
  check('markdown: inline code is not linked, and a quote does not end up in the address', bare.includes('<code>https://in.code</code>') && bare.includes('href="https://quoted.example"'), bare);
  const labelled = renderMarkdown('[https://example.com](https://example.com) and [**docs**](https://example.com/docs)');
  check('markdown: an explicit link is not linked twice, and its label still takes bold', labelled.split('<a ').length === 3 && labelled.includes('<strong>docs</strong></a>'), labelled);
  const diagram = renderMarkdown('```mermaid\nflowchart LR\n  A["<b>x</b>"] --> B\n```');
  check('markdown: a mermaid block keeps its source, escaped, for the page to draw', diagram === '<div class="mermaid-block"><pre class="code-block" data-lang="mermaid"><code>flowchart LR\n  A[&quot;&lt;b&gt;x&lt;/b&gt;&quot;] --&gt; B</code></pre></div>', diagram);
  check('page loads Mermaid only on demand, from a pinned version checked by its hash', html.includes('mermaid@12.1.0/dist/mermaid.min.js') && /sha384-[A-Za-z0-9+/=]{64}/.test(html) && html.includes("securityLevel: 'strict'") && !/<script[^>]+mermaid/.test(html));
  check('markdown: explicit br tag becomes a line break', /line<br>break/.test(md), md);
  check('markdown: italic with * and _', md.includes('<em>italic</em>') && md.includes('<em>also</em>'), md);
  const inertTags = renderMarkdown('<b>x</b> and <img src=x onerror=alert(1)>');
  check('markdown: other html stays escaped', !inertTags.includes('<b>') && !inertTags.includes('<img'), inertTags);
  const citationBlock = '<oai-mem-citation>\n\n<citation_entries>\n\nMEMORY.md:154-156|note=[glossary and decision log]\nrollout_summaries/a.md:18-23\n\n</citation_entries>\n\n<rollout_ids>\n\n01a0f74e\n\n</rollout_ids>\n\n</oai-mem-citation>\n';
  const citation = splitMemoryCitation('Done.\n\n' + citationBlock);
  check('memory citation: a trailing block is split off with its sources and rollout ids', citation?.body === 'Done.' && citation.sources.length === 2 && citation.sources[0].source === 'MEMORY.md:154-156' && citation.sources[0].note === 'glossary and decision log' && citation.sources[1].note === '' && citation.rolloutIds.join() === '01a0f74e', citation);
  check('memory citation: a block followed by more text stays as text', splitMemoryCitation('Done.\n\n' + citationBlock + '\nMore.') === null);
  check('memory citation: a block inside an open code fence stays as text', splitMemoryCitation('~~~\n' + citationBlock) === null);
  check('memory citation: a block without citation entries stays as text', splitMemoryCitation('Done.\n<oai-mem-citation>\n<rollout_ids>\nx\n</rollout_ids>\n</oai-mem-citation>') === null);
  check('page folds a reply memory citation and leaves questions as written', html.includes("entry.kind === 'question' ? null : splitMemoryCitation(text)") && html.includes('.memory-citation{') && html.includes("memorySources: 'Memory sources'"));

  // A question opens an answer and the reply to it closes it.
  const exchange = async body => { await call('POST', '/api/entries', { kind: 'question', rawBody: body, cleanedBody: body }); return call('POST', '/api/entries', { kind: 'report', body }); };
  const report = await exchange('노이즈의 추정값을 계산합니다.');
  await call('POST', '/api/pin', { target: report.data.entry.id });
  check('notes: refused even on the pinned reply (replies are not edited in place)', (await call('POST', `/api/entries/${report.data.entry.id}/notes`, { anchor: '추정값', text: '설명' })).status === 400);


  await call('PATCH', '/api/outline', { items: [{ no: '1', title: 'Development check', type: 'report' }] });
  const beforeClear = (await call('GET', '/api/state')).data;
  const clearStart = clientSource.indexOf("  document.getElementById('outline-clear').addEventListener('click', async () => {");
  const clearEnd = clientSource.indexOf('  applyTheme();', clearStart);
  let clearClick;
  let clearedState;
  let clearRendered = false;
  const clearAlerts = [];
  const clearDocument = { getElementById: () => ({ addEventListener: (event, handler) => { clearClick = handler; } }) };
  const clearWindow = { confirm: () => true, alert: message => clearAlerts.push(message) };
  const clearFetch = async (route, options) => {
    const response = await fetch(base + route, options);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    return data;
  };
  new Function('document', 'window', 'L', 'fetchJson', 'transcript', 'render', clientSource.slice(clearStart, clearEnd))(
    clearDocument, clearWindow, () => ({ clearOutlineConfirm: 'Clear outline?' }), clearFetch,
    { setState: value => { clearedState = value; } }, () => { clearRendered = true; }
  );
  await clearClick();
  const afterClear = (await call('GET', '/api/state')).data;
  check('outline: page clear handler succeeds and redraws an empty outline', clearAlerts.length === 0 && clearRendered && clearedState?.outline.length === 0 && afterClear.outline.length === 0, clearAlerts);
  check('outline: clearing keeps the conversation and pinned reply', afterClear.entryCount === beforeClear.entryCount && afterClear.head === beforeClear.head && afterClear.pin?.target === beforeClear.pin?.target);

  for (let index = 0; index < 620; index += 1) await exchange(`bulk ${index}`);
  const state = (await call('GET', '/api/state')).data;
  const fetchJson = async (url, options) => { const response = await fetch(base + url, options); const data = await response.json(); if (!response.ok || data.ok === false) throw new Error(data.error); return data; };
  const all = await fetchEntries(fetchJson, null);
  check('paging: full fetch returns every entry past 1000', all.length === state.entryCount && all.at(-1).id === state.lastEntry.id, `${all.length} / ${state.entryCount}`);
  check('paging: delta fetch returns every later entry', (await fetchEntries(fetchJson, all[4].id)).length === state.entryCount - 5);
} finally {
  await stopServer(server, 400);
}
await removeTemp(tmp);

finish();
