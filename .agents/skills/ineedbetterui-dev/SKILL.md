---
name: ineedbetterui-dev
description: Develop this repository from its current local source and record the work. Use when the user calls ineedbetterui-dev for local development or transcript testing.
---

# I Need Better UI Development

Use the product skill exactly as written, run from this checkout's source, and apply every change you make to the local workflow. Work from the repository root, which contains `bin/ineedbetterui.mjs` and `plugins/ineedbetterui/skills/ineedbetterui/SKILL.md`.

## Use the product skill from source

1. Read `plugins/ineedbetterui/skills/ineedbetterui/SKILL.md` and follow all of its rules. Resolve the documents it links under `plugins/ineedbetterui/skills/ineedbetterui/`.
2. Replace `ineedbetterui <arguments>` with `node bin/ineedbetterui.mjs <arguments>` everywhere. Never use the globally installed command or skill.
3. Start `node bin/ineedbetterui.mjs` in the background from the repository root, sending its output to `server.private.log` and `server-error.private.log`. If a server is already running, keep it. Tell the user the URL.

Records belong to `node_modules/.ineedbetterui/` in the repository root; `tester/node_modules/.ineedbetterui/` belongs to a separate sample project.

## Apply changes

When the user asks to change, fix or investigate this repository, read [references/development.md](references/development.md) and carry out the change. Apply each change to the local workflow and verify it before reporting it as done.

## Maintaining this skill

The canonical source is `.agents/skills/ineedbetterui-dev/`, which Codex discovers and `package.json` excludes from the npm package. Claude Code reads a copy at `.claude/skills/ineedbetterui-dev/`. Edit only the canonical source, then run `node scripts/install-ineedbetterui-dev.mjs` to refresh the copy; edits made to the copy are overwritten.
