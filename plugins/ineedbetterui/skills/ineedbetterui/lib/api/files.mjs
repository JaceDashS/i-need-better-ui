import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const MAX_FILE_BYTES = 20 * 1024 * 1024;
const ID_PATTERN = /^[0-9a-f]{12}$/;

// A name the browser can save under: no folders, no control characters.
function readFileName(value) {
  if (typeof value !== 'string' || !value.trim()) throw new Error('name must be the file name to download as, such as report.pdf.');
  const name = value.trim();
  if (name.length > 120) throw new Error('name must be 120 characters or fewer.');
  if (/[\\/\u0000-\u001f]/.test(name) || name === '.' || name === '..') throw new Error('name must be a plain file name, without folders.');
  return name;
}

// Parentheses are escaped too, so the link survives inside Markdown's (...).
export function fileUrl(id, name) {
  return `/api/files/${id}/${encodeURIComponent(name).replace(/\(/g, '%28').replace(/\)/g, '%29')}`;
}

function attachedCopy(filesDir, name, bytes) {
  let ids = [];
  try { ids = fs.readdirSync(filesDir); } catch { return null; }
  for (const id of ids) {
    if (!ID_PATTERN.test(id)) continue;
    const file = path.join(filesDir, id, name);
    try {
      if (fs.statSync(file).size === bytes.length && fs.readFileSync(file).equals(bytes)) return id;
    } catch {}
  }
  return null;
}

// Files the agent hands to the user. Each upload is copied under the records
// folder at that moment, so the link keeps working however the original
// changes, and only what an agent chose to attach can ever be downloaded.
export async function handleFileRoutes(req, res, url, context) {
  const filesDir = path.join(context.sessionDir, 'files');

  if (req.method === 'POST' && url.pathname === '/api/files') {
    try {
      const body = await context.readJson(req, Math.ceil(MAX_FILE_BYTES * 4 / 3) + 4096);
      const name = readFileName(body.name);
      if (typeof body.content !== 'string') throw new Error('content must be the file bytes in base64.');
      const bytes = Buffer.from(body.content, 'base64');
      if (bytes.length > MAX_FILE_BYTES) throw new Error(`A file can be at most ${MAX_FILE_BYTES} bytes.`);
      // The same name and bytes again - a retry after a lost response - get the
      // copy already made instead of another one.
      const existing = attachedCopy(filesDir, name, bytes);
      const id = existing || randomBytes(6).toString('hex');
      if (!existing) {
        fs.mkdirSync(path.join(filesDir, id), { recursive: true });
        fs.writeFileSync(path.join(filesDir, id, name), bytes);
      }
      const link = fileUrl(id, name);
      context.jsonResponse(res, existing ? 200 : 201, {
        ok: true,
        written: !existing,
        ...(existing ? { deduplicated: true } : {}),
        file: { id, name, size: bytes.length, url: link, markdown: `[${name.replace(/[[\]]/g, '')}](${link})` },
        next: 'Put file.markdown in your reply, or in a pinned-document edit, where the user should download it. The link works on this page only.'
      });
    } catch (error) {
      context.errorResponse(res, 400, error.message);
    }
    return true;
  }

  if (req.method === 'GET' && url.pathname.startsWith('/api/files/')) {
    const [id, encoded, extra] = url.pathname.slice('/api/files/'.length).split('/');
    let name = null;
    try { name = readFileName(decodeURIComponent(encoded || '')); } catch {}
    const file = name && ID_PATTERN.test(id || '') && extra === undefined ? path.join(filesDir, id, name) : null;
    if (!file || !fs.existsSync(file)) {
      context.errorResponse(res, 404, 'No such file: it was never attached, or its folder was deleted.');
      return true;
    }
    // Always a download, never a page: an attached .html must not run as this
    // page's origin.
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Length': fs.statSync(file).size,
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store'
    });
    fs.createReadStream(file).pipe(res);
    return true;
  }
  return false;
}
