import { randomBytes } from 'node:crypto';
import { pickName } from './names.mjs';

const AGENT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const USER_NAME = 'user';

export function createAgentRegistry({ readProjectInfo, writeProjectInfo, nowIso }) {
  let lastSweepDay = null;

  function readAgents() {
    const agents = readProjectInfo()?.agents;
    return agents && typeof agents === 'object' ? agents : {};
  }

  function writeAgents(agents) {
    writeProjectInfo(undefined, agents);
  }

  function sweepAgents() {
    const today = new Date().toISOString().slice(0, 10);
    if (lastSweepDay === today) return;
    lastSweepDay = today;
    const agents = readAgents();
    const cutoff = Date.now() - AGENT_TTL_MS;
    const kept = Object.fromEntries(Object.entries(agents).filter(([, agent]) => Date.parse(agent?.lastSeenAt || '') >= cutoff));
    if (Object.keys(kept).length !== Object.keys(agents).length) writeAgents(kept);
  }

  function registerAgent(model, meta = {}) {
    sweepAgents();
    const agents = readAgents();
    const taken = new Set(Object.values(agents).map(agent => agent?.name));
    const tool = typeof meta?.tool === 'string' && meta.tool.trim() ? meta.tool.trim().slice(0, 40) : '';
    const effectiveModel = String(model || tool || '').slice(0, 80);
    const name = pickName(effectiveModel, taken);
    const token = randomBytes(18).toString('base64url');
    const time = nowIso();
    const entry = {
      name,
      model: String(model || '').slice(0, 80),
      createdAt: time,
      lastSeenAt: time
    };
    if (tool) entry.tool = tool;
    if (meta.terminalTool) entry.terminalTool = meta.terminalTool;
    if (meta.managed === true) entry.managed = true;
    if (typeof meta?.nativeSessionId === 'string' && meta.nativeSessionId.trim()) {
      entry.nativeSessionId = meta.nativeSessionId.trim().slice(0, 120);
    }
    if (typeof meta?.status === 'string' && meta.status.trim()) {
      entry.status = meta.status.trim().slice(0, 20);
    }
    if (typeof meta?.effort === 'string' && meta.effort.trim()) {
      entry.effort = meta.effort.trim().slice(0, 20);
    }
    agents[token] = entry;
    writeAgents(agents);
    return { agent: name, token };
  }

  function identify(req) {
    const sent = req.headers['x-ineedbetterui-agent'];
    if (typeof sent !== 'string' || !sent) return null;
    if (sent === USER_NAME) return USER_NAME;
    sweepAgents();
    const agents = readAgents();
    const agent = agents[sent];
    if (!agent?.name) return null;
    agent.lastSeenAt = nowIso();
    writeAgents(agents);
    return agent.name;
  }

  function getAgentByName(name) {
    if (typeof name !== 'string' || !name) return null;
    sweepAgents();
    const agents = readAgents();
    const found = Object.entries(agents).find(([, agent]) => agent?.name === name);
    if (!found) return null;
    const [token, agent] = found;
    return { token, ...agent };
  }

  function updateAgentSession(identifier, patch = {}) {
    if (typeof identifier !== 'string' || !identifier) return null;
    sweepAgents();
    const agents = readAgents();
    let token = null;
    let target = null;
    if (agents[identifier]?.name) {
      token = identifier;
      target = agents[identifier];
    } else {
      const found = Object.entries(agents).find(([, agent]) => agent?.name === identifier);
      if (found) [token, target] = found;
    }
    if (!target) return null;
    if (patch.tool !== undefined) {
      if (typeof patch.tool === 'string' && patch.tool.trim()) target.tool = patch.tool.trim().slice(0, 40);
      else delete target.tool;
    }
    if (patch.terminalTool) target.terminalTool = patch.terminalTool;
    if (patch.nativeSessionId !== undefined) {
      if (typeof patch.nativeSessionId === 'string' && patch.nativeSessionId.trim()) {
        target.nativeSessionId = patch.nativeSessionId.trim().slice(0, 120);
      } else {
        delete target.nativeSessionId;
      }
    }
    if (patch.status !== undefined) {
      if (typeof patch.status === 'string' && patch.status.trim()) target.status = patch.status.trim().slice(0, 20);
      else delete target.status;
    }
    if (patch.lastError !== undefined) {
      if (typeof patch.lastError === 'string' && patch.lastError.trim()) target.lastError = patch.lastError.trim().slice(0, 500);
      else delete target.lastError;
    }
    if (patch.model !== undefined && typeof patch.model === 'string') {
      target.model = patch.model.slice(0, 80);
    }
    if (patch.effort !== undefined) {
      if (typeof patch.effort === 'string' && patch.effort.trim()) target.effort = patch.effort.trim().slice(0, 20);
      else delete target.effort;
    }
    if (patch.lastUsedAt !== undefined) {
      if (typeof patch.lastUsedAt === 'string' && patch.lastUsedAt.trim()) target.lastUsedAt = patch.lastUsedAt.trim();
      else if (patch.lastUsedAt === null) delete target.lastUsedAt;
    }
    if (Number.isSafeInteger(patch.cacheTtlSeconds) && patch.cacheTtlSeconds > 0) target.cacheTtlSeconds = patch.cacheTtlSeconds;
    if (patch.lastSyncedHead !== undefined) {
      if (typeof patch.lastSyncedHead === 'string' && patch.lastSyncedHead.trim()) {
        target.lastSyncedHead = patch.lastSyncedHead.trim().slice(0, 80);
      } else {
        delete target.lastSyncedHead;
      }
    }
    target.lastSeenAt = typeof patch.lastSeenAt === 'string' && patch.lastSeenAt ? patch.lastSeenAt : nowIso();
    writeAgents(agents);
    return { token, ...target };
  }

  // Who is registered, without tokens or raw nativeSessionIds: an agent that
  // lost its place reads this to find its name again, and the page can say who
  // is connected and whether an offline agent can be resumed.
  function listAgents() {
    sweepAgents();
    return Object.values(readAgents())
      .filter(agent => agent?.name)
      .map(agent => ({
        name: agent.name,
        model: agent.model || '',
        tool: agent.tool || '',
        effort: agent.effort || '',
        canResume: Boolean(agent.nativeSessionId),
        managed: agent.managed === true,
        status: agent.status || 'online',
        lastError: agent.lastError || null,
        createdAt: agent.createdAt,
        lastSeenAt: agent.lastSeenAt,
        lastUsedAt: agent.lastUsedAt || null,
        cacheTtlSeconds: agent.cacheTtlSeconds || null
      }));
  }

  function bindAgentSession({ agentName, token, tool, nativeSessionId } = {}) {
    sweepAgents();
    const agents = readAgents();
    let identifier = null;
    if (typeof token === 'string' && token && agents[token]?.name) {
      identifier = token;
    } else if (typeof agentName === 'string' && agentName) {
      identifier = agentName;
    } else {
      const sorted = Object.values(agents)
        .filter(agent => agent?.name)
        .sort((a, b) => String(b.lastSeenAt || b.createdAt || '').localeCompare(String(a.lastSeenAt || a.createdAt || '')));
      identifier = sorted[0]?.name || null;
    }
    const updated = identifier
      ? updateAgentSession(identifier, {
        ...(typeof tool === 'string' && tool.trim() ? { tool } : {}),
        ...(typeof nativeSessionId === 'string' && nativeSessionId.trim() ? { nativeSessionId } : {}),
        status: 'online',
        lastError: null
      })
      : null;
    if (!updated) {
      return {
        bound: false,
        agent: agentName || null,
        tool: tool ? String(tool).slice(0, 40) : null,
        nativeSessionId: nativeSessionId ? String(nativeSessionId).slice(0, 120) : null
      };
    }
    return {
      bound: true,
      agent: updated.name,
      tool: updated.tool || null,
      nativeSessionId: updated.nativeSessionId || null
    };
  }

  return { bindAgentSession, getAgentByName, identify, listAgents, registerAgent, updateAgentSession };
}
