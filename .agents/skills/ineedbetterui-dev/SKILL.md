---
name: ineedbetterui-dev
description: Develop this repository from its current local source and record the work. Use when the user calls ineedbetterui-dev for local development or transcript testing.
---

# I Need Better UI Development

Use the product skill exactly as written, run from this checkout's source, and apply every change you make to the local workflow. Work from the repository root, which contains `bin/ineedbetterui.mjs` and `plugins/ineedbetterui/skills/ineedbetterui/SKILL.md`.

Invoke `$ineedbetterui-dev` in Codex or `/ineedbetterui-dev` in Claude Code from this repository. Start a new session after installing or refreshing the skill.

## Use the product skill from source

1. Read `plugins/ineedbetterui/skills/ineedbetterui/SKILL.md` and follow all of its rules. Resolve the documents it links under `plugins/ineedbetterui/skills/ineedbetterui/`.
2. Replace `ineedbetterui <arguments>` with `node bin/ineedbetterui.mjs <arguments>` everywhere. Never use the globally installed command or skill.
3. Start `node bin/ineedbetterui.mjs` in the background from the repository root, sending its output to `server.private.log` and `server-error.private.log`. If a server is already running, keep it. Tell the user the URL.
4. The normal development server is local only. For an explicit broadcast request, follow the product's `references/broadcast.md` development section: run `node packages/broadcast/ineedbetterui.mjs --broadcast` in the background from the project folder; it uses the checkout's core and automatically replaces a server in local mode on the same port. Use the checkout's existing source, not a globally installed package. Normal recording commands still use `node bin/ineedbetterui.mjs`. To compare the local and broadcast pages without LAN sharing, the user can use the DEV switch on the right edge of the page; it restarts the server on the same port, so recording continues with the same token.

## Every user message

For every message in this conversation, not only the one that called this skill:

1. **Record it with `node bin/ineedbetterui.mjs record question` as your first action**, before you read a file, run a command or plan the answer. Short questions are no exception.
2. Send `node bin/ineedbetterui.mjs progress` saying what you will do first.
3. Do the work.
4. Record your reply.

The product skill gives the details; this order is the rule most often missed.

Records belong to `node_modules/.ineedbetterui/` in the repository root; `tester/node_modules/.ineedbetterui/` belongs to a separate sample project.

## Apply changes

After each change to this repository, refresh what consumes it and confirm the new version is loaded before reporting it as done:

| Changed | Refresh and verify |
|---|---|
| Server, UI or CLI source | Run `node bin/ineedbetterui.mjs stop` and start it again from the repository root, then reload the page and check the change. Restart before your next recording write when the CLI changed, since an older server may refuse what the new CLI sends. |
| Product skill or references | Reread the edited files in this session. |
| This development skill | Run `node scripts/install-ineedbetterui-dev.mjs --dev-only` and reread it. Claude Code loads the refreshed copy in a new session. |
| Anything else | Run the tests or command that consume it. |

Restarting keeps `node_modules/.ineedbetterui/`.

## Maintaining this skill

The canonical source is `.agents/skills/ineedbetterui-dev/`, which Codex discovers and `package.json` excludes from the npm package. Claude Code reads a copy at `.claude/skills/ineedbetterui-dev/`. Edit only the canonical source, then run `node scripts/install-ineedbetterui-dev.mjs --dev-only` to refresh the copy; edits made to the copy are overwritten.

## Tutorial development

The packaged tutorial lives in `plugins/ineedbetterui/skills/ineedbetterui-tutorial/`. After changing it, run `node scripts/install-ineedbetterui-dev.mjs` to refresh its repository-local copies for Codex and Claude Code, then reread the canonical tutorial. The same script refreshes the development skill. Invoke `$ineedbetterui-tutorial` or `/ineedbetterui-tutorial` in a new session to try the updated lesson. While this development workflow is active, tutorial commands use `node bin/ineedbetterui.mjs` from this checkout.
