# ineedbetterui-broadcast

LAN sharing for [ineedbetterui](https://www.npmjs.com/package/ineedbetterui): open the recorded conversation from your phone or another device on your network.

`ineedbetterui` itself is local only. This package adds the network transport, an access token, a QR code and the **Broadcast access** control in Settings. It has no dependencies and no install scripts, and it registers no skills.

## Install

Install it next to `ineedbetterui`, with the same version:

```bash
npm i -g ineedbetterui ineedbetterui-broadcast
```

That adds one command, `ineedbetterui-broadcast`. The core's `ineedbetterui` command, skills and transcripts stay as they are.

## Use

From the project folder whose conversation is recorded:

```bash
ineedbetterui stop                    # if a local server is running
ineedbetterui-broadcast --broadcast   # start with network access on
```

Without `--broadcast`, the server starts on this computer only, and you can turn sharing on in Settings. The page shows a QR code and an address with a token; open it on the other device. `ineedbetterui stop` stops this server too, and a normal `ineedbetterui` start is local again.

The command finds the `ineedbetterui` package installed next to it. Pass `--core <ineedbetterui package directory>` to use another one. A core of a different version is refused.

## Security

- Other devices need the access token in `?t=` or `X-Ineedbetterui-Token` for every API request. The HTML page contains no transcript data and may load without a token.
- The token is random, lasts for the server process, and changes on restart. The browser keeps it locally and removes it from the address bar.
- The shared address is plain HTTP and grants read and write access to anyone who has it. Use it only on a network you trust.
- Only this computer may switch sharing, reset the transcript, cancel an answer, or open project files in an editor.
- Sharing is not persisted; a restart without `--broadcast` returns to this computer only.

## How it works

The broadcast package owns LAN binding, LAN address discovery, access-token validation, QR encoding and the broadcast controls. The core supplies the recording APIs, local file restrictions, Host/Origin checks and the server lifecycle. `lib/network.mjs` composes these through the core's `startProjectServer(feature)`; importing it alone starts nothing. Both modes use the same transcript, attached files, agent registry and startup lock.

## Release

This package is developed in the [ineedbetterui repository](https://github.com/JaceDashS/ineedbetterui) and versioned with the core. When releasing, set the same `version` in the root `package.json`, here, and in `ineedbetteruiCoreVersion`, run `npm test` at the repository root, publish the core, then run `npm publish ./packages/broadcast`.
