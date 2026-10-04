---
name: ineedbetterui-dev
description: Develop this repository from its current local source and record the work. Use when the user calls ineedbetterui-dev for local development or transcript testing.
---

# I Need Better UI Development

This is the canonical repository-local development skill. It works against the current checkout so requested changes can be applied and loaded locally as development proceeds. Keep its source under `.agents/skills/ineedbetterui-dev/`; that directory is excluded from the npm package.

Codex discovers this skill from `.agents/skills/ineedbetterui-dev/`. To make it available to Claude Code in this repository, run `node scripts/install-ineedbetterui-dev.mjs`. The script copies this folder to `.claude/skills/ineedbetterui-dev/`; rerun it after changing these instructions or their references.

Use this skill from the repository root containing `bin/ineedbetterui.mjs` and `plugins/ineedbetterui/skills/ineedbetterui/SKILL.md`.

1. Read `plugins/ineedbetterui/skills/ineedbetterui/SKILL.md` and follow its recording, turn, sync, outline, and pinned-document rules.
2. Use the repository CLI for every command. Replace `ineedbetterui <arguments>` in those instructions with `node bin/ineedbetterui.mjs <arguments>`. Never resolve the globally installed command for this workflow.

3. Start `node bin/ineedbetterui.mjs` in the background with the repository root as its working directory. Tell the user the printed URL. Calling this skill alone starts the server without recording that invocation; a request included with the invocation starts recording from that request.
4. Resolve referenced documentation under `plugins/ineedbetterui/skills/ineedbetterui/`, including `references/reference.md` for HTTP fallback and API details.
5. When the user asks to change or fix this repository, read [references/development.md](references/development.md) and carry out the requested source change.

The development skill name is `ineedbetterui-dev`; the application name, CLI arguments, API headers, and data format remain `ineedbetterui`. Records belong to `node_modules/.ineedbetterui/` in the repository root. The sample records under `tester/node_modules/.ineedbetterui/` belong to a separate project.

## Agent identities in development

- Each independent agent that writes transcript entries must register its own identity once before its first write with `node bin/ineedbetterui.mjs register --model <model>` and keep the returned token for that session.
- Pass that token with every `record` and `progress` command. Do not share a token or `INEEDBETTERUI_TOKEN` between independent agents; otherwise their entries may be assigned to the same writer.
- When resuming the same agent after compaction, use `node bin/ineedbetterui.mjs status` to recover its identity instead of registering again. A new independent agent registers even if `status` shows one existing agent, because the single-agent fallback assumes that caller is the existing writer.
- The UI displays writer labels only when loaded transcript entries contain at least two distinct agent names.

After each requested change, apply the changed artifact to the local development workflow and verify it is loaded before reporting completion. For server or UI source, stop the server with `node bin/ineedbetterui.mjs stop`, start it again from this repository, and reload the local page; the server assembles UI source at startup. For skill or instruction changes, reread the edited instructions in this session or start a fresh session. For other changes, run the relevant local command or check that consumes them. Preserve transcript data across restarts. Do not install or overwrite the global skill as part of this workflow.
