export function createTerminalInbox({ respond, onDisconnect }) {
  const connections = new Map();

  function get(name) {
    const connection = connections.get(name);
    return connection && !connection.res.destroyed && !connection.res.writableEnded ? connection : null;
  }

  function open(name, res, tool) {
    const previous = get(name);
    const connection = { res, tool };
    connections.set(name, connection);
    res.on('close', () => {
      if (connections.get(name) !== connection) return;
      connections.delete(name);
      onDisconnect(name);
    });
    if (previous) {
      respond(previous.res, 200, {
        ok: true, waited: 'replaced', message: null,
        next: 'A newer inbox --wait took over for this agent.'
      });
    }
  }

  function deliver(name, payload) {
    const connection = get(name);
    if (!connection) return false;
    connections.delete(name);
    try {
      respond(connection.res, 200, payload);
      return true;
    } catch {
      onDisconnect(name);
      return false;
    }
  }

  function close() {
    for (const name of connections.keys()) {
      deliver(name, { ok: true, waited: 'closed', message: null });
    }
    connections.clear();
  }

  return { get, open, deliver, close };
}
