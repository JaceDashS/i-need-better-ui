export async function handleSettingsRoutes(req, res, url, context) {
  if (req.method !== 'PATCH' || url.pathname !== '/api/settings') return false;

  try {
    const body = await context.readJson(req);
    const has = key => Object.prototype.hasOwnProperty.call(body, key);
    const event = { t: 'settings', time: context.nowIso() };
    if (has('questionMode')) {
      if (!context.questionModes.has(body.questionMode)) throw new Error('questionMode must be cleaned or raw.');
      event.questionMode = body.questionMode;
    }
    if (has('maxResponseChars')) {
      if (!Number.isInteger(body.maxResponseChars) || body.maxResponseChars < 0) throw new Error('maxResponseChars must be an integer of 0 or more.');
      event.maxResponseChars = body.maxResponseChars;
    }
    if (has('messageBatchSize')) {
      if (!Number.isInteger(body.messageBatchSize) || body.messageBatchSize < 0) throw new Error('messageBatchSize must be an integer of 0 or more.');
      event.messageBatchSize = body.messageBatchSize;
    }
    const allowed = new Set(['questionMode', 'maxResponseChars', 'messageBatchSize', 'knownHead', ...(context.settingsFeature?.fields || [])]);
    for (const key of Object.keys(body)) {
      if (!allowed.has(key)) throw new Error(`Setting ${key} is unavailable in this server mode.`);
    }
    const plan = context.settingsFeature?.validate(body, req, context);
    if (Object.keys(event).length === 2 && !plan) throw new Error('No setting was given.');
    let ownHash = null;
    if (Object.keys(event).length > 2) ownHash = context.appendEvent(event);
    const changed = plan ? context.settingsFeature.commit(plan, res, context) : false;
    context.writeResponse(res, 200, { written: Boolean(ownHash) || changed }, body.knownHead, ownHash);
  } catch (error) {
    context.errorResponse(res, 400, error.message);
  }
  return true;
}
