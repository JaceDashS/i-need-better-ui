# Broadcast source package

This source package is developed alongside the npm core and is excluded from the npm package. The product skill downloads a matching GitHub release only after an explicit request for LAN sharing. It is not published as an npm dependency.

From the project whose transcript is being recorded:

```text
node <broadcast directory>/ineedbetterui.mjs --core <ineedbetterui npm directory> --broadcast
```

Stop an existing local server first with `ineedbetterui stop`. Both modes use the same transcript, attached files, agent registry and startup lock. Core and broadcast versions must match exactly. Omit `--broadcast` to start this source package on loopback with its broadcast settings available; that startup does not expose the page on the LAN.

The broadcast package owns LAN binding, LAN address discovery, access-token validation, QR encoding, and broadcast controls. The core supplies recording APIs, local file access restrictions, Host/Origin checks, and a shared server lifecycle. `lib/network.mjs` composes these through `startProjectServer(feature)`; imports alone do not start a server.

Other devices require the access token in `?t=` or `X-Ineedbetterui-Token` for every API request. The HTML page contains no transcript data and may load without a token. The token is random, lasts for the server process, and changes on restart. The browser retains it locally and removes it from the address bar. Only loopback requests may switch broadcast, reset the transcript, cancel an answer, or open project files in an editor.

The settings panel can switch LAN access on and off without changing ports. Settings requests validate every field before applying changes. LAN access is not persisted; an ordinary npm restart always returns to local mode. Shared URLs use plain HTTP and grant read/write access to anyone holding the token.

## Release

Run `npm run build:broadcast` at the repository root to create `dist/ineedbetterui-broadcast-<version>.tar.gz` and `dist/broadcast-release.json` with the archive SHA-256. The builder checks version and URL consistency and excludes private files. The archive contains only this package, not the core or project records.

The `Broadcast source release` workflow validates a version tag, runs all tests, builds the source archive, and publishes both assets to that GitHub release. Publish the matching GitHub release before publishing the npm core version so its skill's download URLs resolve. No release or npm publication happens during ordinary local development.
