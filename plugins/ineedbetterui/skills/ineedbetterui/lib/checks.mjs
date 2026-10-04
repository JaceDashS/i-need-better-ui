export function statusError(status, message) {
  return Object.assign(new Error(message), { status });
}

export function requiredText(value, name) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${name} must not be empty.`);
  return value;
}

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

export function applyPatch(current, body, where, refetch) {
  if (typeof body.old !== 'string' || !body.old) throw new Error(`old must be a non-empty string copied exactly from ${where}.`);
  if (typeof body.new !== 'string') throw new Error('new must be a string (it may be empty to delete old).');
  const count = current.split(body.old).length - 1;
  if (count === 0) throw new Error(`old was not found in ${where}; copy it exactly, or ${refetch}.`);
  if (count > 1) throw new Error(`old occurs ${count} times in ${where}; include more surrounding text so it occurs once.`);
  return current.replace(body.old, () => body.new);
}
