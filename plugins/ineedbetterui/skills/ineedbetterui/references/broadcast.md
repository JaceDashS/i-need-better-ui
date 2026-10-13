# Broadcast on explicit request

Local mode contains no LAN transport. Install the separate broadcast skill when requested:

```text
npm i -g @jace-s/ineedbetterui-broadcast
```

Then restart in broadcast mode using **I Need Better UI Broadcast**. The broadcast package includes its matching core runtime and installs broadcast and tutorial skills. The local package installs local and tutorial skills. Installing both leaves three skills, with one shared tutorial.

A question about sharing does not enable it. If the broadcast command is missing, give the installation command and stop unless the user already requested installation. Do not fetch or enable sharing during a normal local install.

## Switch and run

Keep the project folder, transcript, and this conversation's registered token. Record the request and progress before switching when the current server exists.

Start `ineedbetterui-broadcast --broadcast` in the background from that project folder, writing to `server.private.log` and `server-error.private.log`. Startup automatically replaces a local server on the same port; it also enables sharing when a broadcast server is running with sharing off. An already sharing server is reused. No manual stop is needed.

Verify `/api/health` reports `mode: "broadcast"` and `broadcast: true`. Read `/api/state` on the printed loopback address and give the user `broadcast.url` and its QR data. Anyone with the shared address on the network can read and change the conversation. Keep recording through the same core CLI and token. With broadcast-only installation use the core CLI path in the installed broadcast skill's `references/product.md`, or the broadcast command's recording subcommands.

Without `--broadcast`, sharing starts off and can be enabled in Settings. To return to local mode, start the core CLI without that flag; startup automatically replaces the broadcast server. Records, registrations, and attachments are preserved.

## Repository development

Run `node packages/broadcast/ineedbetterui.mjs --broadcast` from the repository root. It uses the current checkout's core and automatically switches an existing local server. Record through `node bin/ineedbetterui.mjs` with the same token. The DEV switch still compares the two pages with sharing off. `node scripts/install-ineedbetterui-dev.mjs` refreshes the repository's development, tutorial, and broadcast skills.
