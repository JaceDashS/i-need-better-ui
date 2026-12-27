import fs from 'node:fs';

// Claude Code reports with each request which prompt-cache lifetime it wrote:
// an hour or five minutes, depending on the plan. Requests that only read the
// cache write nothing, so the last one that did write says which applies.
const HOUR_SECONDS = 60 * 60;
const FIVE_MINUTES_SECONDS = 5 * 60;
const TAIL_BYTES = 512 * 1024;

export function cacheTtlSeconds(usage) {
  const written = usage?.cache_creation;
  if (written?.ephemeral_1h_input_tokens > 0) return HOUR_SECONDS;
  if (written?.ephemeral_5m_input_tokens > 0) return FIVE_MINUTES_SECONDS;
  return null;
}

// Reads the end of a Claude Code session file, newest line first. A subagent's
// lines are skipped: it has a cache of its own.
export function readTranscriptCacheTtl(filePath) {
  if (typeof filePath !== 'string' || !filePath.endsWith('.jsonl')) return null;
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    const { size } = fs.fstatSync(fd);
    const buffer = Buffer.alloc(Math.min(size, TAIL_BYTES));
    fs.readSync(fd, buffer, 0, buffer.length, size - buffer.length);
    for (const line of buffer.toString('utf8').split('\n').reverse()) {
      if (!line.includes('"cache_creation"')) continue;
      try {
        const event = JSON.parse(line);
        const ttl = event.isSidechain === true ? null : cacheTtlSeconds(event.message?.usage);
        if (ttl) return ttl;
      } catch {}
    }
  } catch {} finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
  return null;
}
