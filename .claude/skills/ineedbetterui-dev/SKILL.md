---
name: ineedbetterui-dev
description: Develop this repository from its current local source and record the work. Use when the user calls ineedbetterui-dev for local development or transcript testing.
---

# I Need Better UI Development

Develop I Need Better UI from the current checkout and record the conversation with the repository's own CLI. Work from the repository root, which contains `bin/ineedbetterui.mjs` and `plugins/ineedbetterui/skills/ineedbetterui/SKILL.md`.

The skill name is `ineedbetterui-dev`; the application name, CLI arguments, API headers and data format remain `ineedbetterui`.

## Start

1. Read `plugins/ineedbetterui/skills/ineedbetterui/SKILL.md` and follow its recording, turn, sync, outline and pinned-document rules. Resolve the documents it links, such as `references/reference.md`, under `plugins/ineedbetterui/skills/ineedbetterui/`.
2. Run every command through the repository CLI: replace `ineedbetterui <arguments>` with `node bin/ineedbetterui.mjs <arguments>`. Never use the globally installed command or skill for this workflow.
3. Start `node bin/ineedbetterui.mjs` in the background from the repository root, sending its output to `server.private.log` and `server-error.private.log`. If it reports that a server is already running, keep that server. Tell the user the URL.
4. Calling this skill alone starts the server and records nothing. A request included with the invocation is recorded from that request on.

Records belong to `node_modules/.ineedbetterui/` in the repository root. The sample records under `tester/node_modules/.ineedbetterui/` belong to a separate project; never write to them.

## Identity and turn numbers

- A new session is a new agent. Register once with `node bin/ineedbetterui.mjs register --model <model>` before the first write, even when `status` lists existing agents, and pass the returned token with every `record` and `progress` command, for example through `INEEDBETTERUI_TOKEN`. Never reuse another agent's token or name.
- Only when the same session resumes after compaction, run `node bin/ineedbetterui.mjs status` and recover your own identity from it instead of registering again.
- Turn numbers belong to each agent. Count the user's messages in your own session, starting at 1, even when the transcript already holds turns from other agents.
- Write the files you pass to `--rawFile`, `--cleanedFile` and `--file` in a scratch or temporary directory. If they must be inside the repository, name them `*.private.*`.

## Changing the repository

When the user asks to change, fix or investigate this repository, read [references/development.md](references/development.md) and carry out the change. Apply each change to the local workflow and verify it before reporting it as done.

## Maintaining this skill

The canonical source is `.agents/skills/ineedbetterui-dev/`, which Codex discovers and `package.json` excludes from the npm package. Claude Code reads a copy at `.claude/skills/ineedbetterui-dev/`. Edit only the canonical source, then run `node scripts/install-ineedbetterui-dev.mjs` to refresh the copy; edits made to the copy are overwritten.
