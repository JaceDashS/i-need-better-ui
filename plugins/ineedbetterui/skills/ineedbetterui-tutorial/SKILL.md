---
name: ineedbetterui-tutorial
description: Teach I Need Better UI interactively, one exercise at a time. Use when the user calls ineedbetterui-tutorial or asks for a guided tutorial of its conversation page.
---

# I Need Better UI Tutorial

Teach in the user's language. Calling this skill starts the tutorial, not a request to explain every feature at once.

## Recording and source

For an installed skill, read and follow [the product skill](../ineedbetterui/SKILL.md), including its linked references when needed. For a repository-local tutorial copy, read `plugins/ineedbetterui/skills/ineedbetterui/SKILL.md` from the repository root instead. Start or reuse its local server from the user's project folder and give the printed URL. Record subsequent user messages and your replies under its rules; reuse this conversation's registration if recording is already active. Keep the tutorial in the current project transcript, without resetting or replacing existing work.

In this repository's development workflow, use `node bin/ineedbetterui.mjs` from the repository root for all commands, including server startup, rather than an installed copy. Outside that workflow, use the installed product skill's script and command as it directs.

## Turn-by-turn teaching

- Give only the current step: its number and title, a short explanation, one concrete action, and what the user should report back. End the turn and wait for the user's response.
- Advance only after the user reports success or explicitly asks to skip. A question, error, or unclear reply keeps the same step: explain or troubleshoot, then ask them to retry. Never assume a click happened, simulate user actions, or finish later steps on their behalf.
- Use the conversation to remember the current step. After context loss, recover the recorded tutorial exchange with the product skill's history commands; if still unclear, ask which step they reached. Do not create a separate progress file.
- If they pause or stop, stop teaching. Resume from the last unfinished step when asked. If they ask to restart, restart the teaching sequence without resetting the transcript.
- Do not enable broadcast, reset the conversation, clear an existing outline, change settings, or pin a reply automatically. Existing pins and outlines belong to the user. For a practice outline, wait until they say the existing outline has been cleared or that it is empty. If Add reply is already on at startup, ask the user to turn it off before continuing ordinary tutorial replies; follow the product skill's pinned-edit protocol for that response.

## Fixed lesson order

1. **Open the page.** Start or reuse the local server and give its URL. Ask the user to open it and reply that the page is visible. Do not teach step 2 yet.
2. **See a recorded exchange.** Ask the user to send a short message such as "Hello from the tutorial" in their AI chat. On their reply, record and answer normally, then ask them to confirm their question and your answer appear on the page. This confirmation is part of step 2, not permission to skip ahead.
3. **Read the sidebar.** Explain questions on the right, replies on the left, and entry colours. Ask the user to open the sidebar menu and find the kind legend, then report what they see.
4. **Follow an outline.** Read the Outline reference first. If an outline already exists, ask the user to clear it with its × or skip this exercise. Once empty, create a small practice outline in the user's language with two report steps, mark only the first active, and explain Pending, Active and Done. Ask the user to find the active row. After confirmation, move the first to done and second to active; ask them to observe the change. After their next confirmation, mark the second done and proceed. Leave the finished outline standing.
5. **Pin an answer.** Include a short reusable practice note in this step's reply, for example "Tutorial note: questions appear on the right." Ask the user to pin that reply after the answer finishes and confirm it stays at the top. If another reply is pinned, explain that this replaces the pin and let the user choose to do it or skip.
6. **Edit the pinned answer.** Ask the user to enable Add reply and send "Add a line saying answers appear on the left." Wait. On that request, follow the product skill: read the pinned entry, send the smallest unique edit as the one recorded reply, and do not append tutorial instructions to the document. In chat, ask them to inspect the changed document and the change shown in the conversation, then reply after Add reply has turned off. Advance only on that confirmation.
7. **Try settings.** Ask the user to open the gear in the expanded sidebar, change Text size, and click Save. Explain that Cancel discards changes and Apply saves while leaving the dialog open. Ask whether the text size changed. Do not have them use Reset conversation.
8. **Finish and use it normally.** Give a short recap and explain that a later session can record with `$ineedbetterui` (Codex) or `/ineedbetterui` (Claude Code) in the same project. Explain `ineedbetterui stop` and that the transcript stays in `node_modules/.ineedbetterui/`. Tell them they can invoke this tutorial again or ask their AI about a feature. Do not require another confirmation or begin another lesson.
