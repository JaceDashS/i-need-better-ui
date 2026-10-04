export function createApiClient({ model = 'test-model' } = {}) {
  const tokenFor = new Map();

  async function agentToken(base) {
    if (!tokenFor.has(base)) {
      const response = await fetch(base + '/api/agents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model })
      });
      tokenFor.set(base, (await response.json()).token);
    }
    return tokenFor.get(base);
  }

  async function request(base, method, route, body, headers = {}) {
    const token = headers['X-Ineedbetterui-Agent'] || (route === '/api/agents' ? '' : await agentToken(base));
    const identity = token ? { 'X-Ineedbetterui-Agent': token } : {};
    const response = await fetch(base + route, {
      method,
      headers: { 'Content-Type': 'application/json', ...identity, ...headers },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const data = await response.json();
    return { status: response.status, data };
  }

  return { request };
}
