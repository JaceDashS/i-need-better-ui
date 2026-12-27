import fs from 'node:fs';
import path from 'node:path';
import { readTranscriptCacheTtl } from './cache-ttl.mjs';
import { denyToolUse, HOOK_SUBAGENT_DENIAL, hookCommandText, isRecordingWrite, subagentOf } from './hook-subagents.mjs';
import { APP_NAME, recordsDirFor } from './paths.mjs';

// What the installed hooks do when a tool runs them. Installing them, and
// checking that they are installed, is in hooks.mjs.

const HOOK_SESSIONS_FILE = 'hook-sessions.json';

export const HOOK_REMINDER_MESSAGE =
  'ineedbetterui is active: record the user message as a question first (`ineedbetterui record question ...`) unless the inbox already recorded it. Record your reply before finishing. A background or subagent result is not a user message: record what you tell the user about it with `--followUp <question id>` when that question already has its reply.';
export const HOOK_BACKGROUND_MESSAGE =
  'ineedbetterui is active: this is a background result, not a user message, so do not record it as a question. If your answer is still open, it belongs in that reply. If the question already has its reply, record what you now tell the user with `ineedbetterui record <kind> --followUp <question id>`.';
// Claude Code hands a finished background task to the session as a prompt.
const BACKGROUND_PROMPT = /^\s*<task-notification>/;
export const HOOK_STOP_REASON =
  'You have an open ineedbetterui answer. Record your reply with `ineedbetterui record ...` before stopping.';

export function readHookSessions(recordsDir) {
  try {
    const file = path.join(recordsDir, HOOK_SESSIONS_FILE);
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeHookSessions(recordsDir, sessions) {
  try {
    fs.mkdirSync(recordsDir, { recursive: true });
    const file = path.join(recordsDir, HOOK_SESSIONS_FILE);
    fs.writeFileSync(file, `${JSON.stringify(sessions, null, 2)}\n`, 'utf8');
  } catch {}
}

function resolveCommandAgent(commandText, projectInfo, sessions, nativeSessionId, currentAgentName) {
  const agentsMap = projectInfo?.agents && typeof projectInfo.agents === 'object' ? projectInfo.agents : {};
  const entries = Object.entries(agentsMap)
    .filter(([, agent]) => agent && typeof agent.name === 'string' && agent.name);

  if (!entries.length) return { agentName: currentAgentName || null, token: null };

  const tokenMatch = /--token(?:=|\s+)["']?([A-Za-z0-9_-]+)["']?/.exec(commandText);
  if (tokenMatch && agentsMap[tokenMatch[1]]?.name) {
    return { agentName: agentsMap[tokenMatch[1]].name, token: tokenMatch[1] };
  }

  const agentMatch = /--agent(?:=|\s+)["']?([A-Za-z0-9_-]+)["']?/.exec(commandText);
  if (agentMatch) {
    const found = entries.find(([, agent]) => agent.name === agentMatch[1]);
    if (found) return { agentName: found[1].name, token: found[0] };
  }

  const isRegister = /\bineedbetterui(?:\.mjs)?["']?\s+register\b/i.test(commandText);
  if (!isRegister && currentAgentName) {
    const existing = entries.find(([, agent]) => agent.name === currentAgentName);
    if (existing) return { agentName: existing[1].name, token: existing[0] };
  }

  const boundToOthers = new Set(
    Object.entries(sessions)
      .filter(([id, s]) => id !== nativeSessionId && s?.agentName)
      .map(([, s]) => s.agentName)
  );
  const requestedModel = /--model(?:=|\s+)["']?([\w.:-]+)/.exec(commandText)?.[1];
  const unbound = entries.filter(([, agent]) =>
    !boundToOthers.has(agent.name) && !agent.nativeSessionId && (!requestedModel || agent.model === requestedModel)
  );
  return isRegister && unbound.length === 1
    ? { agentName: unbound[0][1].name, token: unbound[0][0] }
    : { agentName: null, token: null };
}

function tokenOf(projectInfo, agentName) {
  return Object.entries(projectInfo?.agents || {}).find(([, agent]) => agentName && agent?.name === agentName)?.[0] || null;
}

async function reportActivity(fetchImpl, port, token, body) {
  if (!token) return null;
  try {
    const response = await fetchImpl(`http://127.0.0.1:${port}/api/agents/activity`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'X-Ineedbetterui-Agent': token },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(500)
    });
    return response?.status === 200 ? await response.json() : null;
  } catch {
    return null;
  }
}

async function countSubagents(fetchImpl, port, agentName) {
  try {
    const response = await fetchImpl(`http://127.0.0.1:${port}/api/agents`, { signal: AbortSignal.timeout(500) });
    return (await response.json()).agents.find(agent => agent.name === agentName)?.subagents || 0;
  } catch {
    return 0;
  }
}

export async function runHookEvent({ tool, event, input = {}, cwd = process.cwd(), fetchImpl = fetch } = {}) {
  if (process.env.INEEDBETTERUI_MANAGED === '1') return {};
  const normalizedTool = String(tool || '').toLowerCase();
  const normalizedEvent = String(event || '');
  const subagent = subagentOf(normalizedTool, input);
  const nativeSessionId = subagent?.parentId || String(input?.conversationId || input?.session_id || '').trim();
  if (!nativeSessionId) return {};
  // Most tool calls end here: only a subagent's command can be refused. Codex
  // is not documented to name the subagent on tool events, so its writes are
  // looked at below even without one.
  const isWrite = normalizedEvent === 'PreToolUse' && isRecordingWrite(hookCommandText(input));
  if (normalizedEvent === 'PreToolUse' && !subagent && !(normalizedTool === 'codex' && isWrite)) return {};

  let recordsDir;
  let projectInfo;
  try {
    recordsDir = recordsDirFor(cwd);
    projectInfo = JSON.parse(fs.readFileSync(path.join(recordsDir, 'project.json'), 'utf8'));
  } catch {
    return {};
  }

  const port = projectInfo?.server?.port;
  if (!Number.isInteger(port) || port <= 0) return {};

  const sessions = readHookSessions(recordsDir);
  const existingSession = sessions[nativeSessionId] || {
    tool: normalizedTool,
    active: false,
    agentName: null,
    updatedAt: null
  };

  // A subagent never binds, reminds or holds back the session it shares with
  // its parent; it is only kept from writing to the parent's record.
  const token = tokenOf(projectInfo, existingSession.agentName);
  if (subagent) {
    if (!existingSession.active) return {};
    if (normalizedEvent === 'PreToolUse') return isWrite ? denyToolUse(normalizedTool, HOOK_SUBAGENT_DENIAL) : {};
    // Antigravity has no subagent events; the subagent's own Stop ends it, unless
    // subagents it started are still running.
    const finished = normalizedEvent === 'SubagentStop' || (normalizedEvent === 'Stop' && input?.fullyIdle !== false);
    await reportActivity(fetchImpl, port, token, { subagent: subagent.id, state: finished ? 'finished' : 'active' });
    return {};
  }

  // While Codex subagents run, a command that would record under another name
  // cannot be the main agent's.
  if (normalizedEvent === 'PreToolUse') {
    const commandText = hookCommandText(input);
    const usesOtherName = /\bregister\b/i.test(commandText)
      || (/--(?:token|agent)\b/.test(commandText) && !commandText.includes(token) && !commandText.includes(existingSession.agentName));
    return token && usesOtherName && await countSubagents(fetchImpl, port, existingSession.agentName) > 0
      ? denyToolUse(normalizedTool, HOOK_SUBAGENT_DENIAL)
      : {};
  }

  if (normalizedEvent === 'PreInvocation' || normalizedEvent === 'UserPromptSubmit') {
    const promptText = String(input?.lastUserInput || input?.prompt || '');
    const isBackground = BACKGROUND_PROMPT.test(promptText);
    if (!isBackground && promptText.toLowerCase().includes(APP_NAME)) {
      existingSession.tool = normalizedTool;
      existingSession.active = true;
      existingSession.updatedAt = new Date().toISOString();
      sessions[nativeSessionId] = existingSession;
      writeHookSessions(recordsDir, sessions);
    }
    if (!existingSession.active) return {};
    if (normalizedTool === 'antigravity') {
      if (Number(input?.invocationNum) > 1) return {};
      return {
        injectSteps: [
          {
            systemMessage: {
              systemMessage: HOOK_REMINDER_MESSAGE
            }
          }
        ]
      };
    }
    return {
      hookSpecificOutput: {
        hookEventName: 'UserPromptSubmit',
        additionalContext: isBackground ? HOOK_BACKGROUND_MESSAGE : HOOK_REMINDER_MESSAGE
      }
    };
  }

  if (normalizedEvent === 'PostToolUse') {
    const commandText = hookCommandText(input);
    const command = /\bineedbetterui(?:\.(?:mjs|ps1|cmd))?["']?\s+(register|record|inbox)\b/i.exec(commandText);
    const inboxCheck = command?.[1].toLowerCase() === 'inbox';
    if (input?.error || !command ||
        (inboxCheck && (!/\s--check(?:\s|$)/.test(commandText) || !/\s--token(?:\s|=)/.test(commandText)))) {
      return {};
    }
    const { agentName, token: agentToken } = resolveCommandAgent(
      commandText,
      projectInfo,
      sessions,
      nativeSessionId,
      inboxCheck ? null : existingSession.agentName
    );
    existingSession.tool = normalizedTool;
    existingSession.active = true;
    if (!agentName || !agentToken) return {};
    existingSession.agentName = agentName;
    existingSession.updatedAt = new Date().toISOString();
    existingSession.postToolUseAt = existingSession.updatedAt;
    sessions[nativeSessionId] = existingSession;
    writeHookSessions(recordsDir, sessions);

    try {
      await fetchImpl(`http://127.0.0.1:${port}/api/agents/session`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'X-Ineedbetterui-Agent': agentToken
        },
        body: JSON.stringify({
          agent: existingSession.agentName,
          tool: normalizedTool,
          nativeSessionId
        }),
        signal: AbortSignal.timeout(500)
      });
    } catch {}
    return {};
  }

  if (normalizedEvent === 'Stop') {
    if (existingSession.active) {
      const cacheTtlSeconds = normalizedTool === 'claude' ? readTranscriptCacheTtl(input?.transcript_path) : null;
      const running = Array.isArray(input?.background_tasks) && input.background_tasks
        .filter(task => task?.type === 'subagent' && task.status === 'running' && typeof task.id === 'string' && task.id)
        .map(task => task.id);
      await reportActivity(fetchImpl, port, token, { used: true, ...(cacheTtlSeconds ? { cacheTtlSeconds } : {}), ...(running ? { running } : {}) });
    }
    if (!existingSession.active || !existingSession.agentName ||
        input?.continuationActive === true || input?.stop_hook_active === true ||
        input?.terminationReason === 'USER_CANCELED') {
      return {};
    }
    let state = null;
    try {
      const response = await fetchImpl(`http://127.0.0.1:${port}/api/state`, {
        signal: AbortSignal.timeout(600)
      });
      if (!response || response.status !== 200) return {};
      state = await response.json();
    } catch {
      return {};
    }

    if (
      state?.answering?.open === true &&
      !state.answering.cancelled &&
      state.answering.agent === existingSession.agentName
    ) {
      if (normalizedTool === 'antigravity') {
        return {
          decision: 'continue',
          reason: HOOK_STOP_REASON
        };
      }
      return {
        decision: 'block',
        reason: HOOK_STOP_REASON
      };
    }
    return {};
  }

  return {};
}
