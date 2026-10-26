import { randomBytes } from 'node:crypto';
import os from 'node:os';
import { makeQrCode } from './qr.mjs';

// Adapters another device on the LAN usually cannot reach: WSL, Hyper-V and
// other virtual machines, containers and VPNs. Matched by name, so they are
// only tried last, never left out: a machine with nothing else still gets one.
const VIRTUAL_ADAPTER = /vethernet|wsl|hyper-v|virtualbox|vmware|docker|tailscale|zerotier|vpn|^(veth|br-|virbr|vboxnet|vmnet|utun|tun|tap)/i;

// The address to put in the broadcast link: the first reachable IPv4,
// preferring physical adapters (Wi-Fi, Ethernet) over virtual ones.
export function pickBroadcastAddress(interfaces) {
  const candidates = Object.entries(interfaces).flatMap(([name, list]) => (list || []).map(info => ({ name, info })))
    .filter(({ info }) => (info.family === 4 || info.family === 'IPv4') && !info.internal && !info.address.startsWith('169.254.'));
  const physical = candidates.find(({ name }) => !VIRTUAL_ADAPTER.test(name));
  return (physical || candidates[0])?.info.address || '127.0.0.1';
}

export function createBroadcastFeature(createServerRuntime, { enabled = false, ui = {} } = {}) {
  return {
    ui,
    mode: 'broadcast',
    createRuntime(options) {
      let broadcastMode = enabled;
      let broadcastInfo = null;
      const accessToken = randomBytes(12).toString('base64url');
      function broadcastHostAddress() {
        return pickBroadcastAddress(os.networkInterfaces());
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
        // windows: the page then says where to look when another device cannot connect.
        return (broadcastInfo = { enabled: true, url, port: serverPort, qr: makeQrCode(url), windows: process.platform === 'win32' });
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
