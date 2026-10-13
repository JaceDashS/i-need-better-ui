import { randomBytes } from 'node:crypto';
import os from 'node:os';
import { makeQrCode } from './qr.mjs';

export function createBroadcastFeature(createServerRuntime, { enabled = false, ui = {} } = {}) {
  return {
    ui,
    mode: 'broadcast',
    createRuntime(options) {
      let broadcastMode = enabled;
      let broadcastInfo = null;
      const accessToken = randomBytes(12).toString('base64url');
      function broadcastHostAddress() {
        const addresses = Object.values(os.networkInterfaces()).flatMap(list => list || []);
        return addresses.find(info => (info.family === 4 || info.family === 'IPv4') && !info.internal && !info.address.startsWith('169.254.'))?.address || '127.0.0.1';
      }
      const runtime = createServerRuntime({
        ...options,
        mode: 'broadcast',
        network: {
          bindHost: () => broadcastMode ? '0.0.0.0' : '127.0.0.1',
          restartNeeded: health => enabled && !health.broadcast,
          onStarted() {
            updateBroadcastInfo();
            if (broadcastInfo) console.log(`broadcast access on ${broadcastInfo.url}`);
          }
        }
      });
      function updateBroadcastInfo() {
        const { serverPort } = runtime.state();
        if (!broadcastMode || !serverPort) return (broadcastInfo = null);
        const url = `http://${broadcastHostAddress()}:${serverPort}/?t=${accessToken}`;
        return (broadcastInfo = { enabled: true, url, port: serverPort, qr: makeQrCode(url) });
      }
      async function applyBroadcast(on) {
        try {
          await runtime.rebindServer(on ? '0.0.0.0' : '127.0.0.1');
        } catch (error) {
          broadcastMode = !on;
          updateBroadcastInfo();
          options.appendEvent({ t: 'broadcast', time: options.nowIso(), enabled: broadcastMode, url: broadcastInfo?.url || null, port: runtime.state().serverPort, error: error.message });
          try { await runtime.rebindServer(broadcastMode ? '0.0.0.0' : '127.0.0.1'); } catch {}
        }
      }
      return {
        ...runtime,
        state: () => ({ ...runtime.state(), broadcastMode, broadcastInfo, accessToken }),
        broadcastHostAddress,
        setBroadcastMode: value => { broadcastMode = value; },
        updateBroadcastInfo,
        applyBroadcast
      };
    },
    allowedHosts(runtime) {
      return runtime.state().broadcastMode ? [runtime.broadcastHostAddress()] : [];
    },
    authorize(req, url, runtime) {
      const { accessToken } = runtime.state();
      if (url.pathname.startsWith('/api/') && !runtime.isLoopbackRequest(req) && url.searchParams.get('t') !== accessToken && req.headers['x-ineedbetterui-token'] !== accessToken) {
        return 'This device needs the access token: open the address from the QR code in the page settings.';
      }
      return null;
    },
    settings: {
      fields: ['broadcast'],
      validate(body, req, context) {
        if (!Object.hasOwn(body, 'broadcast')) return null;
        if (typeof body.broadcast !== 'boolean') throw new Error('broadcast must be true or false.');
        if (!context.isLoopbackRequest(req)) throw new Error('Broadcast can only be switched from the page on this computer.');
        return { on: body.broadcast };
      },
      commit(plan, res, context) {
        const runtime = context.serverRuntime;
        if (runtime.state().broadcastMode === plan.on) return false;
        runtime.setBroadcastMode(plan.on);
        runtime.updateBroadcastInfo();
        const { broadcastInfo, serverPort } = runtime.state();
        context.appendEvent({ t: 'broadcast', time: context.nowIso(), enabled: plan.on, url: broadcastInfo?.url || null, port: serverPort, source: res.fromPage ? 'user' : 'agent' });
        res.on('finish', () => setTimeout(() => { void runtime.applyBroadcast(plan.on); }, 50));
        return true;
      }
    }
  };
}
