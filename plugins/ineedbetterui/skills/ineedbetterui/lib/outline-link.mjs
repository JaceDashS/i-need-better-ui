import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { APP_NAME, recordsDirFor } from './paths.mjs';

const HEALTH_TIMEOUT_MS = 800;
const REQUEST_TIMEOUT_MS = 3_000;
const RECONNECT_MIN_MS = 150;
const RECONNECT_MAX_MS = 2_000;

export const OUTLINE_OWNER_HEADER = 'X-Ineedbetterui-Outline-Owner';

export function serializeOutlineOwner(owner) {
  return JSON.stringify(owner).replace(/[\u007f-\uffff]/g, ch => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

export function parseOutlineOwnerHeader(rawValue) {
  if (typeof rawValue !== 'string' || !rawValue.trim()) return null;
  try {
    const parsed = JSON.parse(rawValue);
    if (!parsed || typeof parsed !== 'object') return null;
    const ownerAgent = typeof parsed.ownerAgent === 'string' ? parsed.ownerAgent.trim() : '';
    const ownerSessionId = typeof parsed.ownerSessionId === 'string' ? parsed.ownerSessionId.trim() : '';
    const ownerLabel = typeof parsed.ownerLabel === 'string' ? parsed.ownerLabel.trim() : '';
    if (!ownerAgent && !ownerSessionId) return null;
    return {
      ownerAgent,
      ownerSessionId,
      ownerLabel,
      fromPage: parsed.fromPage === true,
      touch: parsed.touch === true
    };
  } catch {
    return null;
  }
}

export function createOutlineLinkStore({
  readProjectInfo,
  writeProjectInfo,
  sessionId,
  projectPath,
  nowIso = () => new Date().toISOString(),
  onRemoteChange = () => {}
}) {
  const selfLabel = projectPath ? path.basename(projectPath) : sessionId;
  let currentLink = readSavedLink();
  let cachedOutline = { version: 0, items: [] };
  let hubReachable = false;
  let sseReq = null;
  let sseRes = null;
  let ssePort = null;
  let reconnectTimer = null;
  let reconnectDelayMs = RECONNECT_MIN_MS;
  let closed = false;

  function normalizeLink(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const port = Number(raw.port);
    if (!Number.isInteger(port) || port < 1 || port > 65_535) return null;
    const hubProjectPath = typeof raw.projectPath === 'string' && raw.projectPath ? raw.projectPath : null;
    const hubSessionId = typeof raw.sessionId === 'string' ? raw.sessionId : '';
    const label = typeof raw.label === 'string' && raw.label
      ? raw.label
      : (hubProjectPath ? path.basename(hubProjectPath) : (hubSessionId || `127.0.0.1:${port}`));
    return {
      port,
      sessionId: hubSessionId,
      projectPath: hubProjectPath,
      label,
      linkedAt: typeof raw.linkedAt === 'string' && raw.linkedAt ? raw.linkedAt : nowIso()
    };
  }

  function readSavedLink() {
    return normalizeLink(readProjectInfo?.()?.outlineLink);
  }

  function saveLink(link) {
    currentLink = link ? normalizeLink(link) : null;
    writeProjectInfo?.(undefined, undefined, currentLink);
  }

  function checkHubHealth(port) {
    return new Promise(resolve => {
      let settled = false;
      const finish = value => { if (!settled) { settled = true; resolve(value); } };
      const req = http.get({ hostname: '127.0.0.1', port, path: '/api/health', timeout: HEALTH_TIMEOUT_MS }, res => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', chunk => { body += chunk; });
        res.on('end', () => {
          try {
            const data = JSON.parse(body);
            finish(res.statusCode === 200 && data?.app === APP_NAME ? data : null);
          } catch {
            finish(null);
          }
        });
      });
      req.on('error', () => finish(null));
      req.on('timeout', () => { req.destroy(); finish(null); });
    });
  }

  function rediscoverPortFromProjectPath(hubProjectPath) {
    if (!hubProjectPath) return null;
    try {
      const candidateFiles = [
        path.join(hubProjectPath, 'node_modules', `.${APP_NAME}`, 'project.json'),
        path.join(recordsDirFor(hubProjectPath), 'project.json')
      ];
      for (const infoFile of candidateFiles) {
        if (!fs.existsSync(infoFile)) continue;
        const info = JSON.parse(fs.readFileSync(infoFile, 'utf8'));
        const port = Number(info?.server?.port);
        if (Number.isInteger(port) && port >= 1 && port <= 65_535) return port;
      }
    } catch {}
    return null;
  }

  async function resolveHubBase() {
    if (!currentLink) currentLink = readSavedLink();
    if (!currentLink) return null;
    let health = await checkHubHealth(currentLink.port);
    if (health && (!currentLink.sessionId || health.sessionId === currentLink.sessionId) && health.sessionId !== sessionId) {
      hubReachable = true;
      const nextLabel = health.projectName || (health.projectPath ? path.basename(health.projectPath) : currentLink.label);
      const nextPath = health.projectPath || currentLink.projectPath;
      if (nextLabel !== currentLink.label || nextPath !== currentLink.projectPath) {
        saveLink({ ...currentLink, label: nextLabel, projectPath: nextPath });
      }
      if (!sseReq && !closed) startSse();
      return `http://127.0.0.1:${currentLink.port}`;
    }
    const candidatePort = rediscoverPortFromProjectPath(currentLink.projectPath);
    if (Number.isInteger(candidatePort) && candidatePort !== currentLink.port) {
      health = await checkHubHealth(candidatePort);
      if (health && (!currentLink.sessionId || health.sessionId === currentLink.sessionId) && health.sessionId !== sessionId) {
        const updated = {
          ...currentLink,
          port: candidatePort,
          projectPath: health.projectPath || currentLink.projectPath,
          label: health.projectName || (health.projectPath ? path.basename(health.projectPath) : currentLink.label)
        };
        saveLink(updated);
        hubReachable = true;
        if (!closed && ssePort !== candidatePort) startSse();
        return `http://127.0.0.1:${candidatePort}`;
      }
    }
    hubReachable = false;
    return null;
  }

  function requestHub(base, method, pathname, body = undefined, headers = {}) {
    const target = new URL(pathname, base);
    const payload = body !== undefined && method !== 'GET' && method !== 'HEAD' ? JSON.stringify(body) : null;
    return new Promise((resolve, reject) => {
      const req = http.request({
        hostname: '127.0.0.1',
        port: Number(target.port),
        path: target.pathname + target.search,
        method,
        timeout: REQUEST_TIMEOUT_MS,
        headers: {
          ...(payload !== null ? {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Length': Buffer.byteLength(payload)
          } : {}),
          ...headers
        }
      }, res => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', chunk => { text += chunk; });
        res.on('end', () => {
          let data = {};
          try {
            data = text ? JSON.parse(text) : {};
          } catch {
            data = { ok: false, error: text || 'Invalid JSON response from outline hub.' };
          }
          resolve({ status: res.statusCode || 500, data });
        });
      });
      req.on('error', reject);
      req.on('timeout', () => { req.destroy(new Error('Outline hub request timed out.')); });
      if (payload !== null) req.write(payload);
      req.end();
    });
  }

  function buildOwnerHeaders(headers = {}) {
    const out = {};
    const existingHeader = headers[OUTLINE_OWNER_HEADER] || headers[OUTLINE_OWNER_HEADER.toLowerCase()];
    let ownerObj = null;
    if (headers.owner && typeof headers.owner === 'object') {
      ownerObj = {
        ownerAgent: headers.owner.ownerAgent || '',
        ownerSessionId: headers.owner.ownerSessionId || sessionId,
        ownerLabel: headers.owner.ownerLabel || selfLabel,
        fromPage: headers.owner.fromPage === true,
        touch: headers.owner.touch === true
      };
    } else if (existingHeader && typeof existingHeader === 'object') {
      ownerObj = existingHeader;
    } else if (typeof existingHeader === 'string') {
      ownerObj = parseOutlineOwnerHeader(existingHeader);
    } else {
      ownerObj = {
        ownerAgent: typeof headers.writer === 'string' && headers.writer ? headers.writer : 'user',
        ownerSessionId: sessionId,
        ownerLabel: selfLabel,
        fromPage: headers.fromPage === true,
        touch: headers.touch === true
      };
    }
    if (ownerObj) {
      out[OUTLINE_OWNER_HEADER] = serializeOutlineOwner(ownerObj);
      if (ownerObj.fromPage) out['X-Ineedbetterui-Agent'] = 'user';
    }
    for (const [key, value] of Object.entries(headers)) {
      if (['owner', 'writer', 'fromPage', 'touch', OUTLINE_OWNER_HEADER, OUTLINE_OWNER_HEADER.toLowerCase()].includes(key)) continue;
      if (typeof value === 'string') out[key] = value;
    }
    return { out, ownerObj };
  }

  async function fetchCachedOutline(headers = {}) {
    if (!currentLink) currentLink = readSavedLink();
    if (!currentLink) return null;
    const base = await resolveHubBase();
    if (!base) return cachedOutline;
    try {
      const { out } = buildOwnerHeaders({ ...headers, fromPage: false });
      const response = await requestHub(base, 'GET', '/api/outline', undefined, out);
      if (response.status === 200 && Array.isArray(response.data?.items)) {
        cachedOutline = {
          version: Number.isInteger(response.data.version) ? response.data.version : cachedOutline.version,
          items: response.data.items
        };
      }
    } catch {
      hubReachable = false;
    }
    return cachedOutline;
  }

  async function proxyOutline(method, pathname, body = undefined, headers = {}) {
    if (!currentLink) currentLink = readSavedLink();
    if (!currentLink) {
      const error = new Error('No outline hub is currently linked.');
      error.status = 400;
      throw error;
    }
    const base = await resolveHubBase();
    if (!base) {
      const error = new Error(`The linked outline hub (${currentLink.label} on port ${currentLink.port}) is unreachable.`);
      error.status = 502;
      throw error;
    }
    const { out, ownerObj } = buildOwnerHeaders(headers);
    const response = await requestHub(base, method, pathname, body, out);
    if (response.status === 200) {
      if (method === 'GET' && pathname === '/api/outline' && !ownerObj?.fromPage && Array.isArray(response.data?.items)) {
        cachedOutline = {
          version: Number.isInteger(response.data.version) ? response.data.version : cachedOutline.version,
          items: response.data.items
        };
      } else if (method !== 'GET') {
        await fetchCachedOutline();
        onRemoteChange?.();
      }
    }
    return response;
  }

  function clearReconnectTimer() {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  }

  function stopSse() {
    clearReconnectTimer();
    const res = sseRes;
    const req = sseReq;
    sseRes = null;
    sseReq = null;
    ssePort = null;
    try { res?.destroy(); } catch {}
    try { req?.destroy(); } catch {}
  }

  function scheduleReconnect() {
    if (closed || !currentLink || reconnectTimer) return;
    const delay = reconnectDelayMs;
    reconnectDelayMs = Math.min(RECONNECT_MAX_MS, reconnectDelayMs * 2);
    reconnectTimer = setTimeout(async () => {
      reconnectTimer = null;
      if (closed || !currentLink) return;
      const base = await resolveHubBase();
      if (base) {
        await fetchCachedOutline();
        onRemoteChange?.();
        if (!sseReq && !closed) startSse();
      } else {
        scheduleReconnect();
      }
    }, delay);
    reconnectTimer.unref?.();
  }

  function startSse() {
    stopSse();
    if (closed || !currentLink) return;
    const port = currentLink.port;
    ssePort = port;
    const req = http.get({ hostname: '127.0.0.1', port, path: '/api/events' }, res => {
      if (sseReq !== req) {
        res.destroy();
        return;
      }
      sseRes = res;
      if (res.statusCode !== 200) {
        res.resume();
        stopSse();
        scheduleReconnect();
        return;
      }
      hubReachable = true;
      reconnectDelayMs = RECONNECT_MIN_MS;
      res.setEncoding('utf8');
      let buffer = '';
      res.on('data', chunk => {
        buffer += chunk;
        if (!buffer.includes('\n\n')) return;
        const frames = buffer.split('\n\n');
        buffer = frames.pop() || '';
        const hasEvent = frames.some(frame => frame.split('\n').some(line => line.startsWith('data:')));
        if (hasEvent) {
          fetchCachedOutline().then(() => onRemoteChange?.()).catch(() => {});
        }
      });
      res.on('close', () => {
        if (sseReq === req) {
          sseReq = null;
          sseRes = null;
          ssePort = null;
          scheduleReconnect();
        }
      });
      res.on('error', () => {
        if (sseReq === req) {
          stopSse();
          scheduleReconnect();
        }
      });
    });
    req.on('socket', socket => socket.unref?.());
    req.on('error', () => {
      if (sseReq === req) {
        stopSse();
        scheduleReconnect();
      }
    });
    sseReq = req;
  }

  async function link({ port } = {}) {
    const parsedPort = Number(port);
    if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65_535) {
      throw new Error('port must be an integer between 1 and 65535.');
    }
    const health = await checkHubHealth(parsedPort);
    if (!health) {
      throw new Error(`No running ${APP_NAME} server answered on http://127.0.0.1:${parsedPort}/.`);
    }
    if (health.sessionId === sessionId) {
      throw new Error('Cannot link a project server to its own outline port.');
    }
    closed = false;
    const nextLink = {
      port: parsedPort,
      sessionId: health.sessionId,
      projectPath: health.projectPath || null,
      label: health.projectName || (health.projectPath ? path.basename(health.projectPath) : health.sessionId),
      linkedAt: nowIso()
    };
    saveLink(nextLink);
    hubReachable = true;
    await fetchCachedOutline();
    startSse();
    onRemoteChange?.();
    return status();
  }

  function unlink() {
    stopSse();
    saveLink(null);
    cachedOutline = { version: 0, items: [] };
    hubReachable = false;
    onRemoteChange?.();
    return null;
  }

  function isLinked() {
    if (!currentLink) currentLink = readSavedLink();
    return Boolean(currentLink);
  }

  function getCachedOutline() {
    return cachedOutline;
  }

  function status() {
    if (!currentLink) currentLink = readSavedLink();
    if (!currentLink) return null;
    return {
      linked: true,
      port: currentLink.port,
      sessionId: currentLink.sessionId,
      projectPath: currentLink.projectPath,
      label: currentLink.label,
      linkedAt: currentLink.linkedAt,
      reachable: hubReachable
    };
  }

  function close() {
    closed = true;
    stopSse();
  }

  if (currentLink) {
    fetchCachedOutline().then(() => {
      if (currentLink && !closed) startSse();
    }).catch(() => {});
  }

  return {
    close,
    fetchCachedOutline,
    getCachedOutline,
    isLinked,
    link,
    proxyOutline,
    resolveHubBase,
    status,
    unlink
  };
}
