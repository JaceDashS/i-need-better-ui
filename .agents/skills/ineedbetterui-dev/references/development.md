# Local Development

Use this guidance when the user asks to change, fix, or investigate I Need Better UI in this repository.

- Treat a reported failure or requested behavior change as implementation work: inspect the relevant source, make the requested change, and report the result. Do not stop at a general explanation or plan unless the user asks for one.
- Work in the current repository. Check `git status --short` before editing and preserve unrelated user changes. Follow the repository's `AGENTS.md` and glossary/decision-log rules.
- Product code lives under `bin/` and `plugins/ineedbetterui/skills/ineedbetterui/`. Keep this development guidance under `.agents/skills/ineedbetterui-dev/`; `package.json` excludes `.agents/` from the npm package. This skill is for local development only.
- After every requested change, apply the changed artifact to the local development workflow and verify that the updated version is loaded before reporting completion. Choose the refresh step for the changed artifact: for server or UI source, stop the project server with `node bin/ineedbetterui.mjs stop`, start it again from the repository root, and reload the printed local URL; for skill or instruction files, reread the edited instructions or start a fresh session; for other changes, run the relevant local command or check that consumes them.
- Preserve `node_modules/.ineedbetterui/` transcript data when restarting the server. Do not add `.agents/` to the npm package or overwrite the global product skill.
