# Tutorial

Use this when the user, in a session where the product skill is active, asks to start the tutorial or to be taught how to use the page. It is part of the product skill: no other skill or download is needed. A question about a single feature is answered in the ordinary conversation instead.

Teach in the user's language, decided before the opening in this order:

1. A language the user explicitly asked for.
2. The language of the request that started the tutorial. "튜토리얼 시작" means Korean.
3. The language of the user's own earlier messages in this conversation.
4. English only when none of the above contains any natural-language word.

Only text the user wrote counts. Skill names, commands, paths, tool and launcher output, and these English instructions never indicate the user's language. Starting the tutorial is not a request to explain every feature at once.

## Starting from the project conversation

The request that starts the tutorial is an ordinary message of the project conversation: record it as a question there, as usual.

1. From the project folder, run `ineedbetterui tutorial` (in this repository's development workflow, `node bin/ineedbetterui.mjs tutorial`). It creates a fresh tutorial folder under the OS temporary directory and starts an independent local server on its own port. Read its JSON result and keep `folder` and `url` for this tutorial.
2. Reply in the project conversation with the tutorial URL, as `done`, saying that the tutorial's messages are kept on that page until the user ends the tutorial.
3. Then give the tutorial opening ([First message before user input](#first-message-before-user-input)).

Never start the tutorial in the real project folder or reuse its server, transcript, registration token, outline or pin. Do not stop or restart the project server.

## Recording during the tutorial

From the opening until the tutorial ends, record every user message and reply in the tutorial transcript only, not the project one. Register a separate tutorial identity once and run every recording command with `folder` as the working directory; follow the product skill's recording and API rules there. Never mix the two identities or folders. When the tutorial ends, go back to recording in the project with the project token.

The tutorial handles tutorial exercises only. Do not carry out general coding, file editing, project investigation, or unrelated requests during it: explain that the user must end the tutorial first. Answer usage questions and troubleshoot the current exercise only. Use sample content, never the user's project files.

On a pause keep this tutorial session. On an explicit restart, stop only the tutorial server using `ineedbetterui stop` with the tutorial folder as cwd, then launch a fresh tutorial. When the user asks to end it, or at completion, record the final reply in the tutorial transcript, then stop only the tutorial server. Never reset or delete the ordinary transcript. Tutorial records remain in the temporary tutorial folder and may be cleaned by the operating system.

## First message before user input

After launching the independent server, register the tutorial identity and immediately record one `report` in the inferred language before waiting for any user message. Begin with the localized phrase "Tutorial start" (Korean: "튜토리얼 시작"), followed by step 1's short instruction to open the returned tutorial URL and reply when it is visible. Show the same opening to the user in chat. Do not create a fake question, copy the start request as a question, or ask the user to send a start message first. The tutorial server permits this opening report only while its transcript is empty; ordinary servers still require a question before a reply. After this opening, follow the usual question/reply rules and wait for completion of step 1 before teaching step 2.

## Turn-by-turn teaching

- Give only the current step: its number and title, a short explanation, one concrete action, and what the user should report back. End the turn and wait for the user's response.
- The user follows the tutorial on the page, so every recorded reply must say what to do next. Never leave the next action only in chat.
- **Reply kinds in the tutorial** replace the product skill's kind order. Asking the user to try something and report back is not a choice. Use `report` for teaching a step or answering a question about it; `done` when this reply carried out an action the user asked for or that the step requires, such as creating or moving the practice outline; `decision` only when the user must choose between options, such as replacing an existing pin or skipping an exercise; `error` when something failed. The varied kinds also give the colour legend in step 3 something to show.
- Advance only after the user reports success or explicitly asks to skip. A question, error, or unclear reply keeps the same step: explain or troubleshoot, then ask them to retry. Never assume a click happened, simulate user actions, or finish later steps on their behalf.
- Use the conversation to remember the current step. After context loss, recover the recorded tutorial exchange with the product skill's history commands; if still unclear, ask which step they reached. Do not create a separate progress file.
- If they pause or stop, stop teaching. Resume from the last unfinished step when asked. If they ask to restart, follow the restart procedure above.
- Do not enable broadcast, reset the conversation, clear an existing outline, change settings, or pin a reply automatically. Existing pins and outlines belong to the user. For a practice outline, wait until they say the existing outline has been cleared or that it is empty. If Add reply is already on at startup, ask the user to turn it off before continuing ordinary tutorial replies; follow the product skill's pinned-edit protocol for that response.

## Fixed lesson order

1. **Open the page.** Launch the independent tutorial server as described above and give its URL. Ask the user to open it and reply that the page is visible. Do not teach step 2 yet.
2. **See a recorded exchange.** Ask the user to send a short message such as "Hello from the tutorial" in their AI chat. On their reply, record and answer normally, then ask them to confirm their question and your answer appear on the page. Mention that while you work the page shows a progress line under their question, and that **Cancel answer** there stops an answer they no longer want. This confirmation is part of step 2, not permission to skip ahead.
3. **Read the sidebar.** Explain questions on the right, replies on the left, and that the colour of a reply shows its kind: progress or explanation, awaiting your choice, completed work, failure. Ask the user to open the sidebar menu and find the colour legend, then report what they see.
4. **Follow an outline.** Read the Outline reference first. If an outline already exists, ask the user to clear it with its × or skip this exercise. Once empty, create a small practice outline in the user's language with two report steps, mark only the first active, and explain Pending, Active and Done. Ask the user to find the active row. After confirmation, move the first to done and second to active; ask them to observe the change. After their next confirmation, mark the second done and proceed. Leave the finished outline standing.
5. **Pin an answer.** Include a short reusable practice note in this step's reply, for example "Tutorial note: questions appear on the right." Ask the user to pin that reply after the answer finishes and confirm it stays at the top. If another reply is pinned, explain that this replaces the pin and let the user choose to do it or skip.
6. **Edit the pinned answer.** The edit itself is the recorded reply and must not contain tutorial instructions, so this step's instruction reply gives the whole exercise in advance:
   - click **Add reply** once (a double-click locks it on for every reply; click again to unlock),
   - send "Add a line saying answers appear on the left.",
   - when the pinned document changes, check the new line there and the change shown in the conversation; Add reply turns off by itself,
   - then send a short message such as "Checked" to continue.

   Wait. On that request, follow the product skill: read the pinned entry and send the smallest unique edit as the one recorded reply. Repeat the last two points in chat. Advance only on their confirmation. If Add reply is still on (locked), ask them to click it off before step 7.
7. **Try settings.** Ask the user to open the gear in the expanded sidebar, change Text size, and click Save. Explain that Cancel discards changes and Apply saves while leaving the dialog open. Point out **Broadcast access**: it says that opening the page from another device means asking the AI to turn on broadcast, while a server started in broadcast mode shows a LAN sharing switch in its place. The tutorial never turns sharing on. Ask whether the text size changed. Do not have them use Reset conversation.
8. **Finish and use it normally.** Give a short recap and explain that a later session can record with `$ineedbetterui` (Codex) or `/ineedbetterui` (Claude Code) in the same project. To open the page from a phone or another device on the same network, they ask the AI to turn on broadcast; it installs the broadcast package if needed and restarts the project server with sharing. The shared address carries an access token: anyone who has it can read and change the conversation, so it should not be exposed. Explain that the project conversation is recorded in its own transcript again from their next message; tutorial records are separate and stay in the temporary tutorial folder. Stop only the tutorial server after the closing reply. Tell them they can ask for the tutorial again or ask their AI about a feature. Do not require another confirmation or begin another lesson.
