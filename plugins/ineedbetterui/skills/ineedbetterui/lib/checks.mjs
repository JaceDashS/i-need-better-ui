export function statusError(status, message) {
  return Object.assign(new Error(message), { status });
}

export function requiredText(value, name) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${name} must not be empty.`);
  return value;
}

// Text re-encoded on its way in, such as a non-ASCII argument a Windows shell
// passed through its ANSI code page, can keep a lone UTF-16 surrogate, which
// real text never has. Returns where the first one is ('' for value itself).
export function brokenTextPath(value, where = '') {
  if (typeof value === 'string') return value.isWellFormed() ? null : where;
  if (!value || typeof value !== 'object') return null;
  for (const [key, item] of Object.entries(value)) {
    const found = brokenTextPath(item, Array.isArray(value) ? `${where}[${key}]` : (where ? `${where}.${key}` : key));
    if (found !== null) return found;
  }
  return null;
}

export const BROKEN_TEXT_HINT = 'Its encoding broke before it was sent, often a shell re-encoding non-ASCII text in an argument. Send the text through a file or standard input instead, for example --file - with a heredoc, and do not judge the encoding by how the terminal shows it.';

export function enforceResponseLimit(value, maxResponseChars) {
  if (maxResponseChars === 0) return;
  const count = Array.from(value).length;
  if (count > maxResponseChars) {
    const error = new Error(`A reply can be at most ${maxResponseChars} characters (this one has ${count}). Split or rewrite it; do not cut it off.`);
    error.maxResponseChars = maxResponseChars;
    error.length = count;
    throw error;
  }
}

export function refuseFinal(body) {
  if (body.final !== undefined) throw new Error('final is no longer used: recording your reply closes the answer. One question takes one reply.');
}

// One change is {old, new}; several are {edits: [{old, new}, ...]}, so changes
// far apart need not be sent as one span covering everything between them.
// Every old is matched against the document as it was, must occur once and
// may not overlap another; the request applies whole or not at all.
export function applyPatch(current, body, where, refetch) {
  const single = body.old !== undefined || body.new !== undefined;
  if (single && body.edits !== undefined) throw new Error('Send either old and new or edits, not both.');
  if (!single && (!Array.isArray(body.edits) || !body.edits.length)) throw new Error('Send old and new, or edits as a non-empty array of {old, new}.');
  const edits = single ? [{ old: body.old, new: body.new }] : body.edits;
  const spans = edits.map((edit, index) => {
    const label = single ? 'old' : `edits[${index}].old`;
    if (!edit || typeof edit.old !== 'string' || !edit.old) throw new Error(`${label} must be a non-empty string copied exactly from ${where}.`);
    if (typeof edit.new !== 'string') throw new Error(`${single ? 'new' : `edits[${index}].new`} must be a string (it may be empty to delete old).`);
    const count = current.split(edit.old).length - 1;
    if (count === 0) throw new Error(`${label} was not found in ${where}; copy it exactly, or ${refetch}.`);
    if (count > 1) throw new Error(`${label} occurs ${count} times in ${where}; include only enough surrounding text that it occurs once.`);
    const start = current.indexOf(edit.old);
    return { start, end: start + edit.old.length, old: edit.old, new: edit.new, index };
  }).sort((a, b) => a.start - b.start);
  for (let i = 1; i < spans.length; i += 1) {
    if (spans[i].start < spans[i - 1].end) throw new Error(`edits[${spans[i - 1].index}] and edits[${spans[i].index}] overlap in ${where}; make each old cover its own text.`);
  }
  let document = current;
  for (const span of [...spans].reverse()) document = document.slice(0, span.start) + span.new + document.slice(span.end);
  return { document, edits: edits.map(edit => ({ old: edit.old, new: edit.new })) };
}

// Older records hold one change as patch; newer ones with several hold patches.
export function entryPatches(entry) {
  if (Array.isArray(entry?.patches)) return entry.patches;
  return entry?.patch ? [entry.patch] : [];
}
