# Local Development

Use this guidance when the user asks to change, fix or investigate I Need Better UI in this repository.

## Scope

- Treat a reported failure or requested behavior change as implementation work: inspect the relevant source, make the change and report the result. Give only an explanation or plan when the user asks for one.
- Run `git status --short` before editing and preserve unrelated changes.
- Product code lives under `bin/` and `plugins/ineedbetterui/skills/ineedbetterui/`. The product skill, its references and the README ship in the npm package, so change their instructions only when the user asks for a product change.
- Development guidance lives under `.agents/skills/ineedbetterui-dev/`. It stays out of the npm package and the global skill folders.

## Apply and verify

After each change, refresh what consumes it and confirm the new version is loaded:

| Changed | Refresh and verify |
|---|---|
| Server or UI source | `node bin/ineedbetterui.mjs stop`, start it again from the repository root, reload the printed URL and check the change on the page. The server assembles UI source at startup. |
| Product skill or references | Reread the edited files in this session. |
| This development skill | Run `node scripts/install-ineedbetterui-dev.mjs`, check that the `.claude/skills/ineedbetterui-dev/` copy matches, and reread the edited files. Claude Code needs a new session to load the copy. |
| Anything else | Run the local command, test or check that consumes it. |

- Run the tests under `tests/` related to the change when it touches behavior, and report any you skipped.
- Preserve `node_modules/.ineedbetterui/` across restarts. Never run a command that deletes `node_modules` without warning the user first.
- Never install or overwrite the global product skill as part of this workflow.

## Records of the work

- Commit each step locally as `[wip] <summary>` and do not push unless the user asks.
- Update `glossary.md` in the same commit when a domain term is introduced or changes meaning.
- Add an entry to `decisions.private.md` when you make a non-trivial decision. Never stage or commit `*.private.*` files.
- Tell the user the WIP commit hash in the reply.
