# Broadcast on explicit request

This package contains only local mode. LAN sharing is the separate npm package `ineedbetterui-broadcast`, which the user installs next to this one. It adds the `ineedbetterui-broadcast` command; it has no install scripts and registers no skills.

Follow this procedure only when the user explicitly requests broadcast or LAN sharing. Asking what broadcast does is not a request to enable it.

## Check the installation

1. Keep the project folder as the working directory and this conversation's registered token. Record the request and progress before switching a running server.
2. Read the core version with `ineedbetterui --version`, then run `ineedbetterui-broadcast --version`. The two versions must be equal.
3. If the command is missing or the versions differ, do not install anything yourself unless the user asks you to. Give the user the command and stop:

   ```text
   npm i -g ineedbetterui-broadcast@<core version>
   ```

   The page's settings show the same command in place of the broadcast control. Run broadcast only through the installed `ineedbetterui-broadcast` command.

## Switch and run

```text
ineedbetterui stop
ineedbetterui-broadcast --broadcast
```

Run the second command in the background **from the project folder**, with the normal server logs. It finds the core installed next to it (or takes `--core <ineedbetterui package directory>`), refuses a core of another version, and reuses the same transcript, registrations, attached files and server lock. A server in another mode must be stopped first; a start never silently reuses the wrong mode.

Verify `/api/health` on the printed loopback URL reports `mode: "broadcast"` and `broadcast: true`. Read `/api/state` to get `broadcast.url` and its QR data, then give the user the LAN address. A local `ineedbetterui status` also works. Continue recording through the regular `ineedbetterui` CLI with the same token.

Without `--broadcast` the command starts on loopback with the broadcast control in the settings, so the user can turn sharing on from this computer.

To return to local mode, stop the server and run `ineedbetterui` from the project folder. Broadcast state is not persisted, so a normal start is always local. Do not delete or reset records during a mode switch.

## Repository development

In a source checkout, run `node packages/broadcast/ineedbetterui.mjs --broadcast` from the project folder; it finds the checkout's core two folders up. Use `node bin/ineedbetterui.mjs` for stop/status/recording. Keep the same explicit-request rule for starting broadcast. The normal development server remains local; its page has a development switch on the right edge that restarts it as either version with LAN sharing off.
