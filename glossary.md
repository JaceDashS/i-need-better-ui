# Glossary

## Transcript
- Definition: The conversation entries stored for one project folder.
- Code: `transcript.jsonl`

## Project server
- Definition: The local HTTP server that serves the conversation UI and manages the project transcript.
- Code: `bin/ineedbetterui.mjs`, `project.json`

## Outline
- Definition: The numbered task steps shown in the sidebar, with pending, active, or done status.
- Code: `handleOutlineRoutes`, `outline-clear`
- Notes: Clearing the outline removes its steps while retaining conversation entries and the pinned reply.

## Development skill
- Definition: The repository-local `ineedbetterui-dev` skill that records conversations through the current source CLI.
- Code: `.agents/skills/ineedbetterui-dev/SKILL.md`, `bin/ineedbetterui.mjs`
- Notes: Distinct from the globally installed `ineedbetterui` skill; it uses repository-root transcript data.
