---
name: ineedbetterui-broadcast
description: Start I Need Better UI with LAN sharing, switching an existing project server automatically while preserving its conversation. Use when the user invokes this skill or explicitly requests broadcast mode.
metadata:
  internal: true
---

# I Need Better UI Broadcast

Read [the product workflow reference](references/product.md), then the product skill it points to. Follow all of its recording, registration, sync, and reply rules. Replace its `ineedbetterui <arguments>` recording and management commands with the core CLI command given in that reference, so this works without a separately installed local package.

Invoking this skill requests LAN sharing. A question about sharing alone does not enable it.

Start `ineedbetterui-broadcast --broadcast` in the background **from the project folder**, sending output to `server.private.log` and `server-error.private.log`. In repository development use `node packages/broadcast/ineedbetterui.mjs --broadcast` instead. Startup switches a local server to broadcast automatically on the same port. Do not ask the user to run a stop command or reset the conversation.

Keep this conversation's existing registration token when switching. Register once for a new conversation. After startup, verify `/api/health` reports `mode: "broadcast"` and `broadcast: true`; read `/api/state` on the loopback address and give the user `broadcast.url`, which includes the access token. Warn in the user's language that anyone with that address on the network can read and change the conversation, so they should give it only to the people who will view it and not expose it in screen shares, screenshots or chats.

Record the user's request and progress before switching when the current server is already available. If no server exists yet, start it first, then register and record the exact request. Continue recording every later message and reply through the core CLI path from the reference.

For a request to return to local mode, start the core CLI from the reference without `--broadcast`; it automatically replaces the broadcast server with a local server while preserving records. A mode switch never deletes transcripts, attached files, or registrations.
