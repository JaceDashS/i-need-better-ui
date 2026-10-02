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
