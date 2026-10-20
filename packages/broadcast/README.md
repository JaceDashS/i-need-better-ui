# @jace-s/ineedbetterui-broadcast

LAN sharing for [@jace-s/ineedbetterui](https://www.npmjs.com/package/@jace-s/ineedbetterui): open the recorded conversation from your phone or another device on your network.

This package adds the network transport, an access token, a QR code and the **Broadcast access** control in Settings. It includes its matching core runtime, so a separate local package is optional.

## Install

```bash
npm i -g @jace-s/ineedbetterui-broadcast
```

Usually you do not install it yourself: with the **I Need Better UI** skill running, ask your AI to turn on broadcast and it installs this package if needed. It is kept out of the default install because some security software flags its network code.

Global installation registers **I Need Better UI Broadcast** for Codex and Claude Code and removes the separate tutorial skill that earlier versions registered. Installation does not start a server or enable sharing. If install scripts are disabled, run `ineedbetterui-broadcast install`.

## Use

Ask your AI to turn on broadcast, or invoke `$ineedbetterui-broadcast` (Codex) or `/ineedbetterui-broadcast` (Claude Code). It starts from the project folder and automatically replaces a local server with a broadcast server on the same port, preserving records and registrations.

Direct CLI startup is `ineedbetterui-broadcast --broadcast`; no separate stop is needed. Without `--broadcast` the command starts with sharing off. Enable it in Settings when ready. The page provides a token address and QR code for the other device.

The command uses its bundled core. Pass `--core <ineedbetterui package directory>` to use an explicit matching core. Recording and management commands are also available through `ineedbetterui-broadcast`, including `stop`, `status`, `register`, `record`, `progress`, `attach`, `messages`, and `tutorial`.

`ineedbetterui-broadcast uninstall` removes this package's skill registration. Remove the command with `npm uninstall -g @jace-s/ineedbetterui-broadcast` afterward.

## Security

- Other devices need the access token in `?t=` or `X-Ineedbetterui-Token` for every API request. The HTML page contains no transcript data and may load without a token.
- The token is random, lasts for the server process, and changes on restart. The browser keeps it locally and removes it from the address bar.
- The shared address is plain HTTP and grants read and write access to anyone who has it. Use it only on a network you trust, and do not expose it in screen shares, screenshots or chats.
- Only this computer may switch sharing, reset the transcript, cancel an answer, or open project files in an editor.
- Sharing is not persisted; a restart without `--broadcast` returns to this computer only.

## How it works

The broadcast package owns LAN binding, LAN address discovery, access-token validation, QR encoding and the broadcast controls. The core supplies the recording APIs, local file restrictions, Host/Origin checks and the server lifecycle. `lib/network.mjs` composes these through the core's `startProjectServer(feature)`; importing it alone starts nothing. Both modes use the same transcript, attached files, agent registry and startup lock.

## Release

This package is developed in the [ineedbetterui repository](https://github.com/JaceDashS/ineedbetterui) and versioned with the core. When releasing, set the same `version` in the root `package.json`, here, and in `ineedbetteruiCoreVersion`, then run `npm run release` at the repository root. It publishes the core and then this package, and each publish runs the full test suite first. Add `-- --dry-run` to check both packages without publishing.

Before packing, `prepack` runs `scripts/prepare-broadcast.mjs` from the source checkout to copy only publishable core files into `core/`. Private files and development tools are excluded.
