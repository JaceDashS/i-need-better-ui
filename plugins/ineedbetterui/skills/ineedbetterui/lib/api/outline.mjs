function sameClaim(a, b) {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return (a.ownerAgent || '') === (b.ownerAgent || '')
    && (a.ownerSessionId || '') === (b.ownerSessionId || '');
}

function sameOutline(a, b) {
  return a.length === b.length && a.every((item, index) => ['no', 'title', 'type', 'status'].every(key => item[key] === b[index][key])
    && (item.description || '') === (b[index].description || '')
    && sameClaim(item.claim, b[index].claim));
}

const OUTLINE_PATHS = new Set([
  '/api/outline',
  '/api/outline/status',
  '/api/outline/link',
  '/api/outline/release'
]);

export async function handleOutlineRoutes(req, res, url, context) {
  if (!OUTLINE_PATHS.has(url.pathname)) return false;
  const runtime = context.runtime();
  const stale = () => context.errorResponse(res, 409, `The outline is at version ${runtime.outlineVersion}. Read it again with GET /api/outline and send that version.`);

  // A request that leaves the outline as it is - a retry after a lost response,
  // whose version has since moved on - writes nothing. Only a request that
  // would change something needs the current version.
  function apply(body, existing, change, responseOptions) {
    const current = body.version === runtime.outlineVersion;
    let items;
    try {
      items = change();
    } catch (error) {
      if (!current && (error.status === undefined || error.status === 400)) { stale(); return null; }
      throw error;
    }
    if (sameOutline(items, existing)) {
      context.writeResponse(res, 200, { written: false, deduplicated: true }, body.knownHead, null, responseOptions);
      return null;
    }
    if (!current) { stale(); return null; }
    return items;
  }

  if (url.pathname === '/api/outline/link') {
    if (req.method === 'GET') {
      if (context.outlineLinkStore.isLinked()) await context.outlineLinkStore.resolveHubBase();
      const link = context.outlineLinkStore.status();
      context.jsonResponse(res, 200, { ok: true, linked: Boolean(link), outlineLink: link, ...(link || {}) });
      return true;
    }
    if (req.method === 'POST') {
      if (!context.isLoopbackRequest(req)) {
        context.errorResponse(res, 403, 'Only this computer can link the outline to another local port.');
        return true;
      }
      try {
        const body = await context.readJson(req);
        const link = await context.outlineLinkStore.link({ port: body.port });
        context.jsonResponse(res, 200, { ok: true, written: true, linked: true, outlineLink: link, ...link, state: context.responseState(res) });
      } catch (error) {
        context.errorResponse(res, error.status || 400, error.message);
      }
      return true;
    }
    if (req.method === 'DELETE') {
      if (!context.isLoopbackRequest(req)) {
        context.errorResponse(res, 403, 'Only this computer can unlink the outline port.');
        return true;
      }
      context.outlineLinkStore.unlink();
      context.jsonResponse(res, 200, { ok: true, written: true, linked: false, outlineLink: null, state: context.responseState(res) });
      return true;
    }
    return false;
  }

  const linked = context.outlineLinkStore?.isLinked();

  if (req.method === 'GET' && url.pathname === '/api/outline') {
    if (linked) {
      try {
        const owner = context.resolveOutlineOwner(req, res);
        const proxied = await context.outlineLinkStore.proxyOutline('GET', '/api/outline', undefined, { owner });
        if (proxied.status >= 400) {
          context.errorResponse(res, proxied.status, proxied.data?.error || 'Could not read the linked outline.');
          return true;
        }
        const rawItems = Array.isArray(proxied.data?.items) ? proxied.data.items : [];
        const items = res.fromPage ? context.pageOutline(rawItems) : context.derivedOutline(rawItems);
        context.jsonResponse(res, 200, { ok: true, version: proxied.data.version ?? 0, items });
      } catch (error) {
        context.errorResponse(res, error.status || 502, error.message);
      }
      return true;
    }
    if (res.outlineOwner?.touch && context.isLoopbackRequest(req)) {
      context.recordOutlineHeartbeat(res.outlineOwner);
    }
    const { outline } = runtime.current;
    const items = res.fromPage ? context.pageOutline(outline.items) : context.derivedOutline(outline.items);
    context.jsonResponse(res, 200, { ok: true, version: runtime.outlineVersion, items });
    return true;
  }

  if (req.method === 'PATCH' && url.pathname === '/api/outline') {
    const responseOptions = { outlineEdit: true };
    try {
      const body = await context.readJson(req);
      if (linked) {
        const owner = context.resolveOutlineOwner(req, res);
        const proxied = await context.outlineLinkStore.proxyOutline('PATCH', '/api/outline', body, { owner });
        if (proxied.status >= 400) {
          context.errorResponse(res, proxied.status, proxied.data?.error || 'Could not update the linked outline.');
          return true;
        }
        context.writeResponse(res, 200, { written: proxied.data.written === true, ...(proxied.data.deduplicated ? { deduplicated: true } : {}) }, body.knownHead, null, responseOptions);
        return true;
      }
      if (body.done !== undefined) throw new Error('Only the user can clear the outline, on the page. Move the remaining items to done instead.');
      if (body.text !== undefined) throw new Error('Send items, an array of {no, title, type}.');
      const existing = runtime.current.outline.items;
      let items = context.readOutlineInput(body.items);
      if (existing.length) {
        const incoming = items;
        items = apply(body, existing, () => context.mergeOutlineEdit(existing, incoming), responseOptions);
        if (!items) return true;
      }
      const ownHash = context.appendEvent({ t: 'outline', time: context.nowIso(), items });
      context.writeResponse(res, 200, { written: true }, body.knownHead, ownHash, responseOptions);
    } catch (error) {
      context.errorResponse(res, error.status || 400, error.message);
    }
    return true;
  }

  if (req.method === 'PATCH' && url.pathname === '/api/outline/status') {
    try {
      const body = await context.readJson(req);
      const loopback = context.isLoopbackRequest(req);
      const owner = context.resolveOutlineOwner(req, res);
      if (linked) {
        const safeOwner = owner ? { ...owner, fromPage: Boolean(owner.fromPage && loopback) } : null;
        const safeBody = loopback ? body : { ...body, force: false };
        const proxied = await context.outlineLinkStore.proxyOutline('PATCH', '/api/outline/status', safeBody, { owner: safeOwner });
        if (proxied.status >= 400) {
          context.errorResponse(res, proxied.status, proxied.data?.error || 'Could not update the linked outline status.');
          return true;
        }
        context.writeResponse(res, 200, { written: proxied.data.written === true, ...(proxied.data.deduplicated ? { deduplicated: true } : {}) }, body.knownHead, null);
        return true;
      }
      const existing = runtime.current.outline.items;
      if (!existing.length) throw new Error('There is no outline. Make one with PATCH /api/outline.');
      const actor = owner ? {
        ...owner,
        force: Boolean(owner.fromPage && loopback && body.force === true),
        now: Date.now(),
        nowIso: context.nowIso()
      } : null;
      const items = apply({ ...body, version: body.version === undefined ? runtime.outlineVersion : body.version }, existing, () => context.stepOutlineStatus(existing, body.items, actor));
      if (!items) return true;
      const ownHash = context.appendEvent({ t: 'outline', time: context.nowIso(), items });
      context.writeResponse(res, 200, { written: true }, body.knownHead, ownHash);
    } catch (error) {
      context.errorResponse(res, error.status || 400, error.message);
    }
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/outline/release') {
    try {
      const body = await context.readJson(req);
      const loopback = context.isLoopbackRequest(req);
      if (res.fromPage && !loopback) {
        context.errorResponse(res, 403, 'Only the user on the computer running the server can release an outline claim from the page.');
        return true;
      }
      const owner = context.resolveOutlineOwner(req, res);
      if (linked) {
        const safeOwner = owner ? { ...owner, fromPage: Boolean(owner.fromPage && loopback) } : null;
        const safeBody = loopback ? body : { ...body, force: false };
        const proxied = await context.outlineLinkStore.proxyOutline('POST', '/api/outline/release', safeBody, { owner: safeOwner });
        if (proxied.status >= 400) {
          context.errorResponse(res, proxied.status, proxied.data?.error || 'Could not release the linked outline claim.');
          return true;
        }
        if (res.fromPage) {
          context.jsonResponse(res, 200, { ok: true, written: proxied.data.written === true, state: context.responseState(res) });
        } else {
          context.writeResponse(res, 200, { written: proxied.data.written === true, ...(proxied.data.deduplicated ? { deduplicated: true } : {}) }, body.knownHead, null);
        }
        return true;
      }
      const existing = runtime.current.outline.items;
      if (!existing.length) throw new Error('There is no outline. Make one with PATCH /api/outline.');
      const pageOnLoopback = Boolean((owner?.fromPage || res.fromPage) && loopback);
      const actor = {
        ownerAgent: owner?.ownerAgent || res.writer || '',
        ownerSessionId: owner?.ownerSessionId || context.sessionId,
        ownerLabel: owner?.ownerLabel || context.projectLabel,
        force: pageOnLoopback ? body.force !== false : false,
        now: Date.now(),
        nowIso: context.nowIso()
      };
      const items = context.releaseOutlineClaim(existing, body.no, actor);
      if (sameOutline(items, existing)) {
        if (res.fromPage) context.jsonResponse(res, 200, { ok: true, written: false, deduplicated: true, state: context.responseState(res) });
        else context.writeResponse(res, 200, { written: false, deduplicated: true }, body.knownHead, null);
        return true;
      }
      const ownHash = context.appendEvent({ t: 'outline', time: context.nowIso(), items });
      if (res.fromPage) {
        context.jsonResponse(res, 200, { ok: true, written: true, state: context.responseState(res) });
      } else {
        context.writeResponse(res, 200, { written: true }, body.knownHead, ownHash);
      }
    } catch (error) {
      context.errorResponse(res, error.status || 400, error.message);
    }
    return true;
  }

  if (req.method !== 'DELETE' || url.pathname !== '/api/outline') return false;
  if (!res.fromPage || !context.isLoopbackRequest(req)) {
    context.errorResponse(res, 403, 'Only the user can clear the outline, from the page on the computer running the server.');
    return true;
  }
  if (linked) {
    context.errorResponse(res, 409, 'This server shares its outline from a linked hub port. Unlink first or clear the outline on the hub.');
    return true;
  }
  context.appendEvent({ t: 'outline', time: context.nowIso(), items: [] });
  context.jsonResponse(res, 200, { ok: true, written: true, state: context.responseState(res) });
  return true;
}
