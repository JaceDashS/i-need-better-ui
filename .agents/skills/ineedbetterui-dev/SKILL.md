---
name: ineedbetterui-dev
description: Develop this repository from its current local source and record the work. Use when the user calls ineedbetterui-dev for local development or transcript testing.
---

# I Need Better UI Development

This is the repository-local development skill. It works against the current checkout so requested changes can be applied and loaded locally as development proceeds. It is not part of the npm package; keep it under `.agents/skills/ineedbetterui-dev/`.

Use this skill from the repository root containing `bin/ineedbetterui.mjs` and `plugins/ineedbetterui/skills/ineedbetterui/SKILL.md`.

1. Read `plugins/ineedbetterui/skills/ineedbetterui/SKILL.md` and follow its recording, turn, sync, outline, and pinned-document rules.
2. Use the repository CLI for every command. Replace `ineedbetterui <arguments>` in those instructions with `node bin/ineedbetterui.mjs <arguments>`. Never resolve the globally installed command for this workflow.
3. Start `node bin/ineedbetterui.mjs` in the background with the repository root as its working directory. Tell the user the printed URL. Calling this skill alone starts the server without recording that invocation; a request included with the invocation starts recording from that request.
4. Resolve referenced documentation under `plugins/ineedbetterui/skills/ineedbetterui/`, including `references/reference.md` for HTTP fallback and API details.
5. When the user asks to change or fix this repository, read [references/development.md](references/development.md) and carry out the requested source change.

The development skill name is `ineedbetterui-dev`; the application name, CLI arguments, API headers, and data format remain `ineedbetterui`. Records belong to `node_modules/.ineedbetterui/` in the repository root. The sample records under `tester/node_modules/.ineedbetterui/` belong to a separate project.

After each requested change, apply the changed artifact to the local development workflow and verify it is loaded before reporting completion. For server or UI source, stop the server with `node bin/ineedbetterui.mjs stop`, start it again from this repository, and reload the local page; the server assembles UI source at startup. For skill or instruction changes, reread the edited instructions in this session or start a fresh session. For other changes, run the relevant local command or check that consumes them. Preserve transcript data across restarts. Do not install or overwrite the global skill as part of this workflow.
