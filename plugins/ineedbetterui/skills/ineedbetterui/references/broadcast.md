# Broadcast on explicit request

The npm package contains only local mode. The broadcast implementation is in `packages/broadcast/` in the same GitHub repository and is distributed as a separate source archive. There is no broadcast installer command in the npm CLI.

Follow this procedure only when the user explicitly requests broadcast or LAN sharing. Asking what broadcast does is not authorization to download or start it. An explicit request authorizes the necessary source download and startup; do not ask for the same permission again.

## Locate the matching source

1. Keep the current project folder as the working directory. Record the request and progress before switching a running server. Keep this conversation's registered token.
2. Run `npm root -g` and resolve `ineedbetterui/package.json` under the printed directory. Read the installed version and its `broadcastSource` fields. Use that installed package directory as `<core>`. Never infer the newest version, fetch `main`, or silently upgrade npm.
3. Download the JSON at `broadcastSource.manifest` and the archive at `broadcastSource.archive` over HTTPS. The URLs are pinned to that version's GitHub release. Check the manifest's `version` and `coreVersion` against the installed core, and `archive` against the URL's filename. Verify the downloaded archive's SHA-256 against `sha256` before extraction. This checks archive integrity; the manifest comes from the same trusted release.
4. Extract into a temporary staging directory, then place the `broadcast/` folder under `<project>/node_modules/.ineedbetterui/extensions/<version>/`. The release contains `broadcast/ineedbetterui.mjs`, `package.json`, `lib/`, `ui/` and `README.md`. Do not overwrite the npm package or either installed skill. Never fetch into the tester project while recording another project.

Use the host's shell or available HTTPS/file tools to perform the download. For example, PowerShell can use `Invoke-WebRequest -Uri <url> -OutFile <path>`, `Get-FileHash -Algorithm SHA256 <archive>`, and `tar -xzf <archive> -C <staging>`. On macOS/Linux use `curl -fL <url> -o <path>`, `shasum -a 256 <archive>` (or `sha256sum`) and the same `tar` extraction command. Quote every path and check each command's result. Validate archive entries with `tar -tzf` and `tar -tvzf` before extraction: every entry must be under `broadcast/`, with no absolute or `..` path, and no links. The produced release archive contains only regular source files and directories.

If the release is unavailable, the version does not match, verification fails, or download is blocked, leave the current server and records intact, explain the failure and stop the switch. Do not fall back to another revision or synthesize replacement code. A release URL in package metadata does not imply that the release has already been published.

## Switch and run

After the verified source is in place:

```text
ineedbetterui stop
node <project>/node_modules/.ineedbetterui/extensions/<version>/broadcast/ineedbetterui.mjs --core <core> --broadcast
```

Run the second command in the background **from the project folder**, using quoted absolute paths and the normal private server logs. It reuses the installed core's transcript, registrations, attached files and server lock. The entrypoint refuses a mismatched core version. A server in another mode must be stopped first; a start never silently reuses the wrong mode.

Verify `/api/health` on the printed loopback URL reports `mode: "broadcast"` and `broadcast: true`. Read `/api/state` to get `broadcast.url` and its QR data, then give the user the LAN address. A local `ineedbetterui status` also works. Continue recording through the regular npm CLI with the same token.

To return to local mode, stop the server and run `ineedbetterui` from the project folder. Downloaded files alone never enable broadcast; a normal npm start always uses local mode. Do not delete or reset records during a mode switch.

## Repository development

When using the development skill, use the existing `packages/broadcast/` source with `--core <repository root>` instead of downloading a release that may not exist yet. Use `node bin/ineedbetterui.mjs` for stop/status/recording. Keep the same explicit-request rule for starting broadcast. The normal development server remains local.
