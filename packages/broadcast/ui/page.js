globalThis.ineedbetteruiFeature = {
  create({ document, read, write, storage, pageKey, labels }) {
    // A page opened from the QR code carries ?t=<token>. It is kept for this
    // browser and sent with every request; the address bar is cleaned so the
    // token is not shown or copied by accident.
    const tokenKey = 'agent-token:' + pageKey;
    let accessToken = read(storage, tokenKey) || '';
    try {
      const fromUrl = new URL(location.href).searchParams.get('t');
      if (fromUrl) {
        accessToken = fromUrl;
        write(storage, tokenKey, fromUrl);
        history.replaceState(null, '', location.pathname);
      }
    } catch {}
    const withToken = url => accessToken ? url + (url.includes('?') ? '&' : '?') + 't=' + encodeURIComponent(accessToken) : url;
    function copyWithCommand(text) {
      const field = document.createElement('textarea');
      field.value = text; field.setAttribute('readonly', ''); field.style.position = 'fixed'; field.style.left = '-9999px';
      document.body.append(field);
      try { field.select(); return typeof document.execCommand === 'function' && document.execCommand('copy'); } catch { return false; } finally { field.remove(); }
    }
    function selectAddress() {
      const link = document.querySelector('#broadcast-qr .qr-card a');
      const selection = window.getSelection && window.getSelection();
      if (!link || !selection) return;
      const range = document.createRange(); range.selectNodeContents(link);
      selection.removeAllRanges(); selection.addRange(range);
    }
    function makeQrFigure(qr, address) {
      const size = Number(qr?.size);
      const modules = typeof qr?.modules === 'string' ? qr.modules : '';
      if (!Number.isInteger(size) || size < 21 || size > 177 || modules.length !== size * size || /[^01]/.test(modules)) return null;
      let url;
      try {
        url = new URL(address);
        if (!['http:', 'https:'].includes(url.protocol)) return null;
      } catch { return null; }
      const quiet = 4;
      const figure = document.createElement('figure'); figure.className = 'qr-card';
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 ' + (size + quiet * 2) + ' ' + (size + quiet * 2));
      svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', labels().scanBroadcast); svg.setAttribute('focusable', 'false');
      const background = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      background.setAttribute('width', String(size + quiet * 2)); background.setAttribute('height', String(size + quiet * 2)); background.setAttribute('fill', '#fff'); svg.append(background);
      for (let row = 0; row < size; row += 1) {
        for (let column = 0; column < size; column += 1) {
          if (modules[row * size + column] !== '1') continue;
          const module = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
          module.setAttribute('x', String(column + quiet)); module.setAttribute('y', String(row + quiet)); module.setAttribute('width', '1'); module.setAttribute('height', '1'); module.setAttribute('fill', '#000'); svg.append(module);
        }
      }
      const caption = document.createElement('figcaption'); caption.textContent = labels().scanBroadcast;
      const link = document.createElement('a'); link.href = url.href; link.target = '_blank'; link.rel = 'noreferrer'; link.textContent = url.href;
      figure.append(svg, caption, link);
      return figure;
    }
    return {
      labels: { broadcastToggle: 'Broadcast access', broadcastHintOff: 'Off: only this computer can open this page.', broadcastHintOn: 'On: anyone on your network can read and change this transcript. Turns off when the server restarts.', copyUrl: 'Copy address', copied: 'Copied.', copyFailed: 'Copy failed. The address under the QR code is selected: copy it from there.', firewallHint: 'Another device cannot open it? Allow Node.js on private networks in Windows Defender Firewall.', broadcast: 'Broadcast access', scanBroadcast: 'Scan this QR code to open the broadcast', needToken: 'Open this page from the QR code in the settings on the computer that runs the server.',  },
      withToken,
      hasAccessToken: () => Boolean(accessToken),
      decorateEntry(article, entry) {
        const figure = makeQrFigure(entry.qr, entry.broadcastUrl);
        if (figure) { article.classList.add('broadcast-entry'); article.append(figure); }
      },
      render(state, busy) {
        document.getElementById('broadcast-toggle-label').textContent = labels().broadcastToggle;
              document.getElementById('copy-url').textContent = labels().copyUrl;
              const broadcastOn = Boolean(state.broadcast && state.broadcast.enabled);
              document.getElementById('broadcast-row').classList.toggle('is-busy', busy);
              const broadcastBox = document.getElementById('broadcast-box'); broadcastBox.hidden = !broadcastOn || busy;
              const qrHolder = document.getElementById('broadcast-qr'); qrHolder.replaceChildren();
              if (broadcastOn) {
                const figure = makeQrFigure(state.broadcast.qr, state.broadcast.url); if (figure) qrHolder.append(figure);
                // Windows asks once whether Node.js may use the network; a "no" there
                // looks from the phone like a dead link, so the page says where to fix it.
                if (state.broadcast.windows === true) { const hint = document.createElement('p'); hint.className = 'hint firewall-hint'; hint.textContent = labels().firewallHint; qrHolder.append(hint); }
              }
            },
            syncForm(state, set) { set('broadcast', () => { document.getElementById('broadcast-toggle').checked = Boolean(state.broadcast?.enabled); }); },
            updateDraftUi(busy) { document.getElementById('broadcast-hint').textContent = busy ? labels().applying : (document.getElementById('broadcast-toggle').checked ? labels().broadcastHintOn : labels().broadcastHintOff); },
            patch(dirty, patch) { if (dirty.has('broadcast')) patch.broadcast = document.getElementById('broadcast-toggle').checked; },
            bind({ getState, settings }) {
              document.getElementById('broadcast-toggle').addEventListener('change', () => settings.markDirty('broadcast'));
        document.getElementById('copy-url').addEventListener('click', async () => {
          const address = getState().broadcast && getState().broadcast.url ? getState().broadcast.url : '';
          if (!address) return;
          const status = document.getElementById('copy-status');
          let copied = false;
          // navigator.clipboard is unavailable over plain http on other devices,
          // so an older copy command is tried next, and failing that the address
          // under the QR code is selected for the user to copy by hand.
          try { if (isSecureContext && navigator.clipboard) { await navigator.clipboard.writeText(address); copied = true; } } catch {}
          if (!copied) copied = copyWithCommand(address);
          if (!copied) selectAddress();
          status.hidden = false; status.textContent = copied ? labels().copied : labels().copyFailed;
        });
      }
    };
  }
};
