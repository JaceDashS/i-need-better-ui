---
name: ineedbetterui
description: Records the conversation between the user and the agent to a local file and shows it in a browser UI with an outline, pins, notes and code highlighting. Use when the user calls ineedbetterui, or asks to record this conversation or view it in a browser.
---

# I Need Better UI

Calling this skill is the request to start recording. Apply it only in the session where the user called it.

## Every user message

This applies to every message for the rest of the conversation, not only the one that called the skill. The only exception is a call of the skill with no request, covered under [Start](#start). While the tutorial runs, these steps go to its own transcript instead, as [references/tutorial.md](references/tutorial.md) describes.

1. For every message typed directly in the terminal after invoking this skill, check hook readiness before recording or doing work. If `ready` is false, reply directly in the terminal in the user's language with the reason and setup instructions from [Start](#start), then end the turn. Leave the inbox open. Give the setup reply without recording the blocked message or answering the requested task. For a verified session, **record the message as `question` before starting the work** unless the inbox already recorded it.
2. Send `progress` saying what you will do first. If your tool tells you when a background command ends (Claude Code does), send this one as `ineedbetterui progress --wait "…"` in the background: it ends only when progress is overdue or the answer closes. When it ends with `waited: "prompt"`, start it again the same way; with `waited: "cancelled"`, the user cancelled the answer: stop and record nothing for it.
3. Do the work.
4. Record your reply.

The user sees their message on the page only once you record it. Recorded after the work, it appears together with your reply, and until then the page shows no sign it was received. Record every reply you give too; never record internal reasoning or raw tool calls. How to register and record is under [Record](#record).

## Start

From the **project folder** being recorded, run the server in the background. Point to this skill's script; never `cd` into the skill folder.

~~~bash
node <skill folder>/ineedbetterui.mjs              # this computer only
~~~

- If the `ineedbetterui` command is not found, this skill was copied without its npm package, as `npx skills add` does, and nothing can be recorded. Tell the user to run `npx @jace-s/ineedbetterui@latest setup` in their own terminal, where it asks a few questions, then restart their agent and invoke this skill again. If they ask you to do it, ask which agents to set up and whether to install the hooks and LAN sharing, then run it with `--yes --tools <codex,claude,antigravity>`, `--hooks` or `--no-hooks`, and `--broadcast` or `--no-broadcast`.
- Register your terminal session and **immediately start the inbox in the background**, even if hooks are missing. This makes your name appear in the browser before the first message. Then check the hooks in a separate, foreground tool call. Use `antigravity`, `claude`, or `codex` for the CLI you are using and pass the registration token as the literal value of `--token`. If the first check reports `hooks_not_active`, repeat it once in a separate call. The first check's `PostToolUse` can identify the session by its explicit token, even when registration could not:

~~~bash
ineedbetterui register --model <your model> --tool <your CLI>
ineedbetterui inbox --wait --tool <your CLI> --token <token>
ineedbetterui inbox --check --tool <your CLI> --token <token>
~~~

- If the check fails, leave the inbox waiting so the browser keeps showing this agent and the setup instructions. Give the user the local page address. For `hooks_not_installed`, tell them to use **Install hooks** in the page or run `ineedbetterui hooks install --all`, then restart their agent and invoke this skill again. For `hooks_not_active`, tell them to restart their agent and invoke this skill again. Mention Codex's trust review if they use Codex. Stop the requested work there and have them resend it after setup.
- Confirm `listening: true` before giving startup guidance. If it is false, reopen the background inbox and check again. If an inbox cannot stay open, tell the user that the terminal is not connected. If the invocation included a request and the hook check passed, give the address and record from that request on. Reopen the inbox after answering each browser message.
- **Startup guidance** is short and in the user's language: a language they explicitly asked for, else the natural-language words they typed with the invocation, else the language of their earlier messages in this conversation, else English. Only text the user wrote counts; skill names, commands, paths and tool output never do. Give, one line each:
  1. The printed address.
  2. That this call is not recorded and recording starts with their next message.
  3. To learn how to use it, they can ask you to start the tutorial. It opens on its own port.
  4. To open the page from another device, they can ask you to turn on broadcast. If `ineedbetterui status` shows broadcast already on, say how to ask you to turn it off instead.
  5. To stop the server, they can ask you to stop it.

  Do not describe page features or where records are kept.
- **Tutorial**: on the user's request, follow [references/tutorial.md](references/tutorial.md). No other skill or download is needed.
- **Broadcast**: LAN sharing is the separate npm package `@jace-s/ineedbetterui-broadcast`, left out of the default install because some security software flags its network code. The user cannot turn it on from the page; **only on the user's explicit request to turn broadcast on or off**, follow [references/broadcast.md](references/broadcast.md). A question about broadcast is not a request to enable it.
- **Stop**: on the user's request, run `ineedbetterui stop` from the project folder.
- **Recording hooks at startup**: a centered dialog blocks the local page while the selected agent needs setup. It shows **Install recording hooks** when hooks are missing and **Restart your agent** when they are installed but have not run in this session. The connected agent remains in the list, and the dialog clears when the session's hooks are verified.
- Records are in `<project>/node_modules/.ineedbetterui/`. Warn before any command, such as `npm ci`, that deletes `node_modules`. If that folder cannot be created, show the error; never record elsewhere.

## Record

Register once before the first write and keep the token for this session:

~~~bash
ineedbetterui register --model <your model>
ineedbetterui record question --rawFile q.txt --cleanedFile clean.txt
ineedbetterui progress "running the tests" && npm test
ineedbetterui inbox --wait
ineedbetterui messages --beforeHead <hash>
ineedbetterui attach out/report.pdf
ineedbetterui record done --file reply.md
~~~

Pass `--token` or set `INEEDBETTERUI_TOKEN` on every write; with neither, the write is refused. To bridge a live terminal session to the page's chat composer without spawning a separate CLI process, keep `ineedbetterui inbox --wait` (`POST /api/inbox/wait`) running in the background: when the user sends a message from the page to your agent, the server records the question and delivers `{id, text, time}` directly to your waiting command. If you lost your token, find it with `ineedbetterui status` rather than registering again. Put recorded text in files in a temporary directory, not the project folder; shell arguments can damage quotes, backslashes and encoding. When a command says text `arrived broken`, a shell re-encoded a non-ASCII argument (Git Bash on Windows does): send that text from standard input, such as `ineedbetterui progress --file - <<'EOF'`, and judge encoding by code points, not by how the terminal shows it. Read every JSON result and follow `next`; a refused command exits non-zero and saves nothing. For HTTP fallback or command details, read [references/reference.md](references/reference.md).

When Codex receives an `ineedbetterui browser message` notification, run the indicated `inbox --read` command to verify and retrieve the browser question. The question is already recorded. Answer the returned text, record one reply, and keep the existing inbox open. If the command fails, report its error and end the turn.

When a Claude Code or Antigravity inbox waiter returns a browser message, use the question the server already recorded. Record one reply, then start another inbox wait.

**A new conversation is a new agent**: register, even when `ineedbetterui status` lists agents already. **If this conversation recorded before and lost the thread** — a compacted context, a resumed session — run `ineedbetterui status` before writing anything and take back your own token and name from it. Never register twice in one conversation, and never take a name your conversation did not register.

- Bodies are Markdown. Give each reply the **first kind that fits**, judged by how the reply ends, not by habit:
  1. `error`: something you tried failed or is blocked, and the reply says what.
  2. `decision`: the reply asks the user to choose or confirm before you go on.
  3. `done`: you carried out what was asked (changed, ran, created or removed something) and the reply gives the result.
  4. `report`: an explanation or answer with nothing carried out, or work that stopped partway without failing.
  5. `other`: an acknowledgement or anything else that fits none of these.
- Write progress, bodies, headings, cleaned questions and outline titles in the conversation's language. The UI and instructions remain English.
- A question needs the user's exact words and a cleaned version: the same request rewritten as clear, correctly spelled text. Fix typos, spacing and broken grammar, and drop greetings, filler, repetition and meta phrasing. Keep every intent, condition, hedge and degree of force, add nothing, and leave unclear parts as questions. Fixing only the spacing of the words is not cleaning; a message that is already clean stays as it is.
  `ok so can u check why the tests r failing again?? its the login one i think` → `Check why the tests are failing again; I think it's the login one.`
- Keep a table's rows together. A remark on one row goes in that row's cell (`<br>` breaks a line inside it); a remark on several rows goes in a note column or right under the table. A line placed between rows ends the table in standard Markdown, so the rest shows as raw pipes wherever the text is copied.
- Use a `mermaid` fenced block when a flow, sequence, state change or structure is clearer as a picture than as prose; the page draws it, in replies and pinned documents. Keep one small diagram per block, start it with its type (`flowchart LR`, `sequenceDiagram`, `stateDiagram-v2`, …), and put any label with spaces, punctuation or non-ASCII text in double quotes: `A["설정 저장 (Save)"] --> B["완료"]`. Do not use `end` as a node ID, HTML in labels, or `%%{init}%%` themes. A block that fails to parse is shown as source with the error, so write it as you would expect it to render on the first try.
- To point at a file in the project, link it as `[app.js:42](file:src/app.js#L42)` (path relative to the project); the user opens it in their editor, or on the page when no editor is available. To give the user a file you made or changed, run `ineedbetterui attach <path>` and put the returned `file.markdown` link in your reply or pinned-document edit; the user downloads it from the page. Attach only what the user should have, at most 20 MB.
- If a reply exceeds the active limit, shorten it; never split or truncate it. Recorded replies are immutable, so correct one with a new reply.
- Send `progress` again each time you start a new step: a file to change, a test or build run, a restart, the next outline item. Chain it onto that step's command with `&&` so it costs no extra call; plain `progress` leaves an open `--wait` running. Writing the same thing in your chat does not reach the page. It is visible but not recorded, and the reply clears it.

## Subagents

Only you, the agent the user talks to, record. A subagent you start only works and returns its result to you.

- Never give a subagent your token, and tell it not to register, record, report progress, attach files, open an inbox or change the outline. The hooks refuse those commands from a subagent.
- Give it the outline step's number, title and `description` as its task. Mark the step `active` yourself before you start it and `done` when you accept its result; steps running in parallel may be `active` together.
- The page shows how many of your subagents are working, and their work keeps your answer and your claims from expiring. It does not replace progress: say what you are waiting for.
- **A result that arrives after your reply** is not a user message, so never record it as a question. Record what you tell the user about it with `ineedbetterui record <kind> --followUp <question ID> --file result.md`, naming the question you started the work for. A question may take several follow-ups. While the answer is still open, put the result in your reply instead.

## Answering and sync

Recording a question opens your answer; recording your reply closes it. **One question gets one reply; never write a second reply to it.** The one exception is a later result of background work, recorded with `--followUp` (see [Subagents](#subagents)).

- The question's response is also your sync. Before answering, account for `sync.unseen`, which carries missed messages in full, and the returned `brief` fields (`replyLimit`, `replyTo`, `outline`). The CLI carries the sync head; always follow `next`.
- Every question you read shows the wording the page currently shows: the cleaned version, or the original when the user turned AI-cleaned questions off. Use the returned `body` as it is, not the wording you recorded.
- A message is one entry, from the user or an agent. If more history is needed and `sync.messageBatch.hasMore` is true, request one older message batch with `ineedbetterui messages --beforeHead <sync.messageBatch.beforeHead>`. Read `batch.messages` in order and use `batch.nextBeforeHead` for the next older batch. Stop once the context is sufficient or `hasMore` is false; do not fetch more history by default.
- If the user sends more before your reply, including after interrupting you, record each message as its own question and give one reply when finished.
- On a `409` naming another agent, record and reply nothing. Tell the user in the conversation's language that agent is still answering. Retry the original message only if the user asks; do not record the retry request.
- If a write is refused, follow the error exactly.
- The user can cancel an open answer from the page. A write refused for that reason means the answer is not wanted: do not record it anywhere, say so, and wait for their next message.
- If you no longer have messages you did not record, leave them out. Never write the user's words from memory.

## Outline

For outline payloads and version rules, read the Outline section of [references/reference.md](references/reference.md) only when creating or changing one.

- If the user asks you to edit the outline, record the question and send progress before editing. Keep reporting progress while the edit is in flight and record one reply summarizing the result when finished.
- Start a batch with the complete ordered outline. Keep titles in the conversation's language. An item may carry an optional `description` (Markdown task details or completion criteria, hidden from the UI and returned in `GET /api/outline` and active `brief.outline`).
- **Move the outline with the work, one step at a time.** Mark a step `active` when you start it, and `done` when it is finished, before you start the next one. Never work on a step that is not `active`, and never catch several steps up at once afterwards. Only steps without sub-items take a status, and each move is one step along `pending` → `active` → `done`:

  ~~~http
  PATCH /api/outline/status        (X-Ineedbetterui-Agent: <token>)
  {"items":[{"no":"2","status":"done"},{"no":"3","status":"active"}]}
  ~~~

- Finish `report` items and continue to the next step. For a `decision` item, give the choices, impact and recommendation, then wait for the user.
- When multiple agents share an outline (or link across ports with `ineedbetterui outline link --port <port>`), marking a step `active` claims it for you. If `PATCH /api/outline/status` returns `409` naming another owner, do not work on that step; read `GET /api/outline` and claim a different `pending` step instead.
- Claims expire after 10 minutes without activity, like the answer lock. Report progress while working to keep your claim. If your claim expires, check the outline and reclaim the step before resuming work on it.
- While steps remain, `next` names the active step and what to move; follow it.
- Never clear the outline. When the last step is `done`, leave it standing; only the user clears it from the page.

## Pinned document

When `brief.replyTo` is present, Add reply is on: your reply edits that pinned reply instead of adding an ordinary one. Read the entry named by `replyTo`, then send `old` copied exactly from its single occurrence and the replacement as `new` to `POST /api/pin/edit`; this edit is your one reply.

- **Send the smallest span that changes.** Take the sentence or line you change as `old`, and widen it only until it occurs once in the document. Never include paragraphs that stay the same: every character of `old` and `new` is output you pay for, and the user reads the change, not the document.
- To change several places, send them as `edits` in one request instead of one span covering everything between them: `{"edits":[{"old":"…","new":"…"},{"old":"…","new":"…"}]}`. Each `old` is matched in the document as it was, must occur once and may not overlap another.

- If the user asks to edit while `replyTo` is absent, do not edit. Ask them to pin the reply and enable Add reply, then edit when they ask again.
- Pin or unpin with `POST /api/pin` only when the user asks.
- **Side-chat threads**: the branch icon below an entry opens a separate composer on the local page. The first message starts a background CLI in the same worktree. Eligible Codex and Claude Code replies can fork at their native boundary with the original model and effort; otherwise the CLI receives only the main messages through the selected entry. Side chats keep their own conversation and agent, and their scoped API credential cannot edit the main outline or pins.
- Never reset the conversation. If asked, direct the user to the Reset button in page settings.

The server enforces formats, limits and state transitions. Obey its errors rather than working around them. Full CLI, data, API, UI and recovery details are in [references/reference.md](references/reference.md).
