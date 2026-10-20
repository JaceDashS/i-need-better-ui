# Broadcast on explicit request

Local mode contains no LAN transport. LAN sharing is the separate package `@jace-s/ineedbetterui-broadcast`, kept out of the default install because some security software flags its network code. The user cannot turn it on from the page; they ask you.

A question about sharing does not enable it. Do not fetch or enable sharing during a normal local install.

## Turn on

On a request to turn broadcast on, keep the project folder, transcript, and this conversation's registered token. Record the request and progress before switching when the current server exists.

1. Start `ineedbetterui-broadcast --broadcast` in the background from that project folder, writing to `server.private.log` and `server-error.private.log`. Startup automatically replaces a local server on the same port; it also enables sharing when a broadcast server is running with sharing off. An already sharing server is reused. No manual stop is needed.
2. If the command is missing, the request to turn broadcast on is also the request to install it: run `npm i -g @jace-s/ineedbetterui-broadcast`, then start it again as in step 1. If the installation fails, report the error and leave the local server running.
3. Verify `/api/health` reports `mode: "broadcast"` and `broadcast: true`. Read `/api/state` on the printed loopback address and give the user `broadcast.url` and its QR data.

When you hand over the address, warn in the user's language that its `?t=…` part is the access token: anyone with the address on the same network can read and change the conversation, so they should give it only to the people who will view it and not expose it in screen shares, screenshots or chats.

Keep recording through the same core CLI and token. With broadcast-only installation use the core CLI path in the installed broadcast skill's `references/product.md`, or the broadcast command's recording subcommands.

The package also registers the **I Need Better UI Broadcast** skill, which follows the same steps when the user invokes it directly.

## Turn off

On a request to turn broadcast off, start the core CLI without `--broadcast` in the background from the project folder; startup automatically replaces the broadcast server with a local server on the same port. Records, registrations, and attachments are preserved.

## Repository development

Run `node packages/broadcast/ineedbetterui.mjs --broadcast` from the repository root. It uses the current checkout's core and automatically switches an existing local server. Record through `node bin/ineedbetterui.mjs` with the same token. The DEV switch still compares the two pages with sharing off. `node scripts/install-ineedbetterui-dev.mjs` refreshes the repository's development and broadcast skills.
