const ineedbetteruiDiagrams = (() => {
  'use strict';
  // Mermaid is large, so it is fetched only when a diagram is on the page, at a
  // pinned version checked against its hash. Without it - offline, blocked -
  // the diagram's source stays on the page as a code block.
  const SCRIPT_URL = 'https://cdn.jsdelivr.net/npm/mermaid@12.1.0/dist/mermaid.min.js';
  const SCRIPT_INTEGRITY = 'sha384-EbBpjO7rlR6eqZEcG7GaPpyk9H9WrMyPWX4d3KvPYltgt8Z8l0z6R56B1qP40pR4';

  function createDiagrams({ window, document, root }) {
    let loading = null;
    let running = false;
    let again = false;
    let counter = 0;
    // The pinned area is redrawn on every refresh; drawn diagrams are kept by
    // source and theme so it does not flicker or redo the work.
    const drawn = new Map();

    function load() {
      if (window.mermaid) return Promise.resolve(window.mermaid);
      if (!loading) {
        loading = new Promise((resolve, reject) => {
          const script = document.createElement('script');
          script.src = SCRIPT_URL;
          script.integrity = SCRIPT_INTEGRITY;
          script.crossOrigin = 'anonymous';
          script.onload = () => (window.mermaid ? resolve(window.mermaid) : reject(new Error('Mermaid did not start.')));
          script.onerror = () => { loading = null; script.remove(); reject(new Error('Mermaid could not be loaded, so the diagram is shown as its source.')); };
          document.head.append(script);
        });
      }
      return loading;
    }

    function show(block, svg, theme) {
      let figure = block.querySelector('.mermaid-figure');
      if (!figure) {
        figure = document.createElement('div');
        figure.className = 'mermaid-figure';
        block.prepend(figure);
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'mermaid-toggle';
        toggle.textContent = 'Source';
        toggle.addEventListener('click', () => {
          const open = block.classList.toggle('show-source');
          toggle.textContent = open ? 'Diagram' : 'Source';
        });
        block.append(toggle);
      }
      figure.innerHTML = svg;
      block.querySelector('.mermaid-error')?.remove();
      block.classList.add('rendered');
      block.dataset.theme = theme;
    }

    function fail(block, message, theme) {
      let note = block.querySelector('.mermaid-error');
      if (!note) {
        note = document.createElement('p');
        note.className = 'mermaid-error';
        block.append(note);
      }
      note.textContent = message;
      block.classList.remove('rendered');
      block.dataset.theme = theme;
    }

    async function renderAll() {
      const theme = root.dataset.theme === 'dark' ? 'dark' : 'default';
      const pending = [...document.querySelectorAll('.mermaid-block')].filter(block => block.dataset.theme !== theme);
      if (!pending.length) return;
      for (const block of pending) {
        const cached = drawn.get(theme + '\u0000' + block.querySelector('code').textContent);
        if (cached) show(block, cached, theme);
      }
      const rest = pending.filter(block => block.dataset.theme !== theme);
      if (!rest.length) return;
      if (running) { again = true; return; }
      running = true;
      try {
        let mermaid;
        try {
          mermaid = await load();
        } catch (error) {
          rest.forEach(block => fail(block, error.message, theme));
          return;
        }
        mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme });
        for (const block of rest) {
          if (!block.isConnected) continue;
          const source = block.querySelector('code').textContent;
          const id = 'mermaid-' + (counter += 1);
          try {
            const { svg } = await mermaid.render(id, source);
            drawn.set(theme + '\u0000' + source, svg);
            show(block, svg, theme);
          } catch (error) {
            document.getElementById('d' + id)?.remove();
            // The parser says where and what it expected; keep that, not just its first line.
            fail(block, 'Mermaid could not draw this:\n' + String(error?.message || error).split('\n').slice(0, 6).join('\n'), theme);
          }
        }
      } finally {
        running = false;
        if (again) { again = false; void renderAll(); }
      }
    }

    // A theme switch redraws every diagram in the new colours.
    new window.MutationObserver(() => { void renderAll(); }).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    return { renderAll };
  }

  return { createDiagrams, SCRIPT_URL };
})();
