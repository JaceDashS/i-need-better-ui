// Only the agent the user talks to records. A subagent shares its parent's
// session (Claude Code, Codex) or carries the parent's ID (Antigravity), so
// without this split its commands would rebind the parent's session to another
// name, or close the parent's answer with a partial result.

export const HOOK_SUBAGENT_DENIAL =
  'Only the main agent records with ineedbetterui, so this command was not run. Do not register, record, report progress, attach files, open an inbox or change the outline from a subagent. Return your result to the main agent; it records the reply. Reading with `ineedbetterui status` or `ineedbetterui messages` is fine.';

// Returns {id, parentId} for an event raised inside a subagent, else null.
// Claude Code keeps the parent's session_id and adds agent_id; agent_type alone
// is not enough, because a main session started with --agent has it too.
export function subagentOf(tool, input) {
  const text = value => (typeof value === 'string' ? value.trim() : '');
  if (tool === 'antigravity') {
    const id = text(input?.conversationId);
    const parentId = text(input?.rootConversationId);
    return id && parentId && id !== parentId ? { id, parentId } : null;
  }
  const id = text(input?.agent_id);
  const parentId = text(input?.session_id);
  return id && parentId ? { id, parentId } : null;
}

export function hookCommandText(input) {
  return String(
    input?.toolCall?.args?.CommandLine ||
    input?.tool_input?.command ||
    input?.tool_input?.cmd ||
    ''
  );
}

// The command has to be run, not only mentioned: searching the project for
// "ineedbetterui record" is ordinary work.
const COMMAND_START = String.raw`(?:^|[\n;&|({]|\s-l?c\s+["'])\s*(?:&\s*)?(?:\w+=\S*\s+)*(?:(?:node(?:\.exe)?|npx(?:\s+(?:-y|--yes))?)\s+)?`;
const CLI_NAME = String.raw`(?:"[^"\n]*|'[^'\n]*|[^\s"';&|]*)\bineedbetterui(?:\.(?:mjs|ps1|cmd))?["']?\s+`;
const WRITE_COMMAND = new RegExp(`${COMMAND_START}${CLI_NAME}(?:register|record|progress|inbox|attach|stop|outline\\s+(?:link|unlink))\\b`, 'i');
const HTTP_CLIENT = /\b(?:curl|wget|fetch|iwr|irm|Invoke-WebRequest|Invoke-RestMethod)\b/i;

export function isRecordingWrite(commandText) {
  return WRITE_COMMAND.test(commandText)
    || (/X-Ineedbetterui-Agent/i.test(commandText) && HTTP_CLIENT.test(commandText));
}

export function denyToolUse(tool, reason) {
  if (tool === 'antigravity') return { decision: 'deny', reason };
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: reason
    }
  };
}
