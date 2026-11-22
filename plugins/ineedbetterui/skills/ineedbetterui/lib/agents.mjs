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

  function registerAgent(model) {
    sweepAgents();
    const agents = readAgents();
    const taken = new Set(Object.values(agents).map(agent => agent?.name));
    const name = pickName(model, taken);
    const token = randomBytes(18).toString('base64url');
    const time = nowIso();
    agents[token] = { name, model: String(model || '').slice(0, 80), createdAt: time, lastSeenAt: time };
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

  // Who is registered, without the tokens: an agent that lost its place reads
  // this to find its name again, and the page can say who is connected.
  function listAgents() {
    sweepAgents();
    return Object.values(readAgents())
      .filter(agent => agent?.name)
      .map(agent => ({
        name: agent.name,
        model: agent.model || '',
        createdAt: agent.createdAt,
        lastSeenAt: agent.lastSeenAt,
        ...(agent.tool ? { tool: agent.tool } : {}),
        ...(agent.nativeSessionId ? { nativeSessionId: agent.nativeSessionId } : {})
      }));
  }

  function bindAgentSession({ agentName, token, tool, nativeSessionId } = {}) {
    sweepAgents();
    const agents = readAgents();
    let target = null;
    if (typeof token === 'string' && token && agents[token]?.name) {
      target = agents[token];
    } else if (typeof agentName === 'string' && agentName) {
      target = Object.values(agents).find(agent => agent?.name === agentName) || null;
    } else {
      const sorted = Object.values(agents)
        .filter(agent => agent?.name)
        .sort((a, b) => String(b.lastSeenAt || b.createdAt || '').localeCompare(String(a.lastSeenAt || a.createdAt || '')));
      target = sorted[0] || null;
    }
    if (!target) {
      return {
        bound: false,
        agent: agentName || null,
        tool: tool ? String(tool).slice(0, 40) : null,
        nativeSessionId: nativeSessionId ? String(nativeSessionId).slice(0, 120) : null
      };
    }
    if (typeof tool === 'string' && tool.trim()) target.tool = tool.trim().slice(0, 40);
    if (typeof nativeSessionId === 'string' && nativeSessionId.trim()) target.nativeSessionId = nativeSessionId.trim().slice(0, 120);
    target.lastSeenAt = nowIso();
    writeAgents(agents);
    return {
      bound: true,
      agent: target.name,
      tool: target.tool || null,
      nativeSessionId: target.nativeSessionId || null
    };
  }

  return { bindAgentSession, identify, listAgents, registerAgent };
}
