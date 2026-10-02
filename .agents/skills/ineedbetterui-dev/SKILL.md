---
name: ineedbetterui-dev
description: Record this repository's conversation using the current local source. Use when the user calls ineedbetterui-dev to test changes to the transcript UI, server, or recording workflow.
---

# I Need Better UI Development

Use this skill from the repository root containing `bin/ineedbetterui.mjs` and `plugins/ineedbetterui/skills/ineedbetterui/SKILL.md`.

1. Read `plugins/ineedbetterui/skills/ineedbetterui/SKILL.md` and follow its recording, turn, sync, outline, and pinned-document rules.
2. Use the repository CLI for every command. Replace `ineedbetterui <arguments>` in those instructions with `node bin/ineedbetterui.mjs <arguments>`. Never resolve the globally installed command for this workflow.
3. Start `node bin/ineedbetterui.mjs` in the background with the repository root as its working directory. Tell the user the printed URL. Calling this skill alone starts the server without recording that invocation; a request included with the invocation starts recording from that request.
4. Resolve referenced documentation under `plugins/ineedbetterui/skills/ineedbetterui/`, including `references/reference.md` for HTTP fallback and API details.

The development skill name is `ineedbetterui-dev`; the application name, CLI arguments, API headers, and data format remain `ineedbetterui`. Records belong to `node_modules/.ineedbetterui/` in the repository root. The sample records under `tester/node_modules/.ineedbetterui/` belong to a separate project.

The server assembles UI source at startup. After changing server or UI source, stop it with `node bin/ineedbetterui.mjs stop`, start it again, and reload the page. Preserve transcript data across restarts. Do not install or overwrite the global skill as part of this workflow.
