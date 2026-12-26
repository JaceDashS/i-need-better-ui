# Glossary

## Local mode
- Definition: The npm-distributed server mode that binds only to loopback and includes no LAN transport, access-token implementation, QR encoder, or broadcast controls.
- Code: `startProjectServer`, `createServerRuntime`
- Notes: Retains legacy broadcast metadata when replaying an existing transcript.

## Core package
- Definition: The `@jace-s/ineedbetterui` npm package: the `ineedbetterui` command, the local skill (which includes the tutorial) and the local-mode server.
- Code: `bin/ineedbetterui.mjs`, `plugins/ineedbetterui/skills/`
- Notes: Scoped on npm only; the command, skill and records folder names stay unscoped. Replaces the unscoped `ineedbetterui` package (0.3.1 and earlier).
- Avoid: "npm package" alone, now that the repository publishes two.

## Broadcast package
- Definition: The separate `@jace-s/ineedbetterui-broadcast` npm package that adds LAN sharing. It bundles a core runtime of the same version and installs the `ineedbetterui-broadcast` command.
- Code: `packages/broadcast`, `ineedbetterui-broadcast`, `findCore`, `startBroadcastServer`, `createBroadcastFeature`, `ineedbetteruiCoreVersion`
- Notes: Registers the broadcast skill on global install. Left out of the default install because some security software flags its network code. The agent installs it only when the user asks to turn broadcast on and the command is missing. Both modes share project records.
- Avoid: "broadcast source package", "broadcast release" (the GitHub source archive it replaces).

## Broadcast install hint
- Definition: The settings block shown in place of the broadcast control when the broadcast package is not running, telling the user to ask the AI to turn on broadcast.
- Notes: The user cannot turn broadcast on from a local page.
- Code: `ui/broadcast-install.html`, `<!--FEATURE_SETTINGS-->`

## Development switch
- Definition: The DEV control on the right edge of a source checkout's page that restarts the project server as the core alone (Local) or through the broadcast package with LAN sharing off (Broadcast), on the same port.
- Code: `scripts/dev-tools.mjs`, `createDevTools`, `POST /api/dev/mode`, `preferredPort`
- Notes: Never part of either npm package.

## Transcript
- Definition: The conversation entries stored for one project folder.
- Code: `transcript.jsonl`

## Message
- Definition: One text bubble in the transcript, either user input or an agent response.
- Code: `entry`
- Notes: A message count is not a count of questions or answers.

## Fenced code block
- Definition: A code sample enclosed by three backticks or three tildes in an entry body.
- Code: `renderMarkdown`, `.code-block`, `.code-copy-button`, `codeCopyIcon`, `copyCodeText`
- Notes: An optional language label enables highlighting. The transparent copy icon copies the code text, changes to a check on success, and an x on failure.

## Ordered list continuation
- Definition: Numbered steps continue across blank lines and ordinary explanation paragraphs within one message.
- Code: `renderMarkdown`, `nextOrderedNumber`, `<ol start>`
- Notes: The first marker sets the starting number. Headings, rules, quotes, tables, code blocks, and unordered lists begin a new sequence.

## Question display mode
- Definition: Selects whether every question read returns the stored AI-cleaned wording or the user's original wording, matching the browser.
- Code: `questionMode`, `rawBody`, `cleanedBody`
- Notes: Apply and Save switch the project-wide retrieval setting without another AI pass. Loaded browser questions are refetched with the reading position preserved. Agent sync, older batches, status and individual reads return only the selected body. Storage retains both forms and the recording-time mode; missing selected forms fall back to the stored body.

## Scroll to bottom button
- Definition: The floating arrow that returns the conversation to its latest message, shown when the page is more than 24 pixels from the bottom.
- Code: `#scroll-bottom`, `isAtBottom`, `updateScrollBottomButton`
- Notes: Visibility is checked after restoring the reading position, returning to the page, and changing the page height.

## Message batch size
- Definition: The configured maximum number of messages included in one sync response, older-message batch, or CLI status summary. Zero means unlimited.
- Code: `messageBatchSize`, `syncResult`, `messagesBeforeHead`
- Notes: Use “messages per batch” in the UI. Older records may store it as `maxUnseenEvents`, which is still read.

## Message batch
- Definition: An ordered group of transcript messages returned together, with a hash cursor for requesting the preceding group.
- Code: `sync.messageBatch`, `GET /api/messages`, `beforeHead`, `nextBeforeHead`
- Notes: Use “message batch” in UI and docs; `batch` is the API object's name.

## Reminder
- Definition: The one-line recording rule added to every JSON response sent to an agent; responses to the page never carry it. A fuller reminder appears in `next` on an agent's first write and every tenth question.
- Code: `reminder`, `SHORT_REMINDER`, `REMINDER`, `res.agentFacing`
- Avoid: "hint" (that is `next`, which depends on the situation)

## Project server
- Definition: The local HTTP server that serves the conversation UI and manages the project transcript.
- Code: `bin/ineedbetterui.mjs`, `project.json`

## Outline
- Definition: The numbered task steps shown in the sidebar, with pending, active, or done status.
- Code: `handleOutlineRoutes`, `outline-clear`, `outlineStepHint`
- Notes: Clearing the outline removes its steps while retaining conversation entries and the pinned reply. A step becomes active when work on it starts and done before the next one starts; while steps remain, `next` names the active step.

## Pinned reply panel
- Definition: The resizable area that keeps a selected reply above the conversation.
- Code: `#pinned`, `.pinned-resize`, `pinnedMaxHeight`, `--pinned-h`
- Notes: Its height is bounded by the pinned content and 90% of the viewport height; overflow scrolls inside the panel.

## Development skill
- Definition: The repository-local `ineedbetterui-dev` skill for recording conversations and developing this repository through the current source CLI.
- Code: `.agents/skills/ineedbetterui-dev/SKILL.md`, `.claude/skills/ineedbetterui-dev/`, `scripts/install-ineedbetterui-dev.mjs`, `bin/ineedbetterui.mjs`
- Notes: `.agents/skills/ineedbetterui-dev/` is the canonical source and is excluded from npm; the installer mirrors it for Claude Code. Distinct from the globally installed `ineedbetterui` skill; it uses repository-root transcript data.

## Agent identity
- Definition: A registered writer name used to identify transcript entries, independently of how many models or agent processes were invoked.
- Code: `register`, `agentIdentity`, `entry.agent`
- Notes: Independent writers need separate tokens; a resumed writer recovers its existing identity with `status`.

## Subagent
- Definition: A helper agent that the recording agent starts for part of its work. It shares its parent's session, never records, and returns its result to the parent.
- Code: `subagentOf`, `agent_id`, `rootConversationId`, `HOOK_SUBAGENT_DENIAL`
- Avoid: "agent" alone, which means a registered writer (see Agent identity). A side chat and an agent sharing the outline from another port are not subagents.

## Cache estimate
- Definition: The badge beside the selected agent saying when it was last used and whether its prompt cache is likely still warm. It counts down when the tool reports the lifetime, and stays a guess otherwise.
- Code: `lastUsedAt`, `cacheTtlSeconds`, `cacheEstimate`, `#chat-cache-badge`
- Notes: Only the agent's own runs count as use; a subagent has a cache of its own.

## Subagent count
- Definition: How many subagents an agent has at work, shown as "N subagents working" without names or tasks. Kept in memory, never recorded.
- Code: `subagents`, `createSubagentActivity`, `POST /api/agents/activity`, `#chat-subagents`

## Follow-up
- Definition: A reply that carries the later result of background work and names the answered question it belongs to. The only exception to one reply per question.
- Code: `followUp`, `--followUp`, `checkFollowUp`, `.follow-up-label`
- Avoid: "second reply", "late reply". Not a pin edit (`revises`), and not the user's next message.

## Answering
- Definition: The state from the moment an agent records a user's question until it records its one reply. Only that agent may reply or report progress meanwhile; other agents' questions are refused. It unlocks after ten minutes without a sign of life. After five minutes without progress it is marked quiet and the page says so in red until the next progress.
- Code: `state.answering`, `answerLocked`, `refuseOtherAnswer`, `answerBrief`, `brief`, `createAnswerWatch`, `answering.quiet`
- Avoid: "turn", "turn lock", "turn number" — the transcript no longer numbers the user's messages; `turn` remains only in older records and is ignored.

## Cancel answer
- Definition: The user ending an open answer from the page, also once the 10-minute lock has passed; the question stays, marked cancelled, and the agent must not reply to it. A cancel for a question whose answer another agent has taken since is refused.
- Code: `POST /api/answer/cancel`, `cancel` event, `answering.cancelled`
- Notes: Older records store the same event as `{"t":"turn","open":false}`; `/api/turn/cancel` answers with the new path.

## Reply kind
- Definition: The category of an agent reply, chosen as the first that fits: `error` (something failed or is blocked), `decision` (asks the user to choose or confirm), `done` (what was asked was carried out), `report` (explanation only, or work stopped partway), `other`.
- Code: `entry.kind`, `KINDS`, `kindHint`
- Notes: `question` is the user's message, not a reply kind. Do not default to `report`.

## Attached file
- Definition: A file an agent hands to the user: a copy uploaded with `attach`, kept in the records folder, and downloaded from a link in a reply or the pinned document.
- Code: `ineedbetterui attach`, `POST /api/files`, `GET /api/files/:id/:name`, `handleFileRoutes`, `a.file-link`
- Avoid: "upload" for the user-facing feature; the user downloads, the agent attaches.

## Local file link
- Definition: A Markdown link `[label](file:<project path>#L<line>)` to a live file in the project. Clicking opens it in the editor on this computer, or in the page viewer otherwise; only files a recorded entry links to can be opened or read.
- Code: `file:` links, `a.local-link`, `POST /api/local/open`, `GET /api/local`, `createLocalFileRoutes`, `INEEDBETTERUI_EDITOR`
- Notes: Distinct from an attached file, which is a stored copy for download.

## Scroll to bottom button
- Definition: A floating conversation control shown when the page is more than 24 pixels from its bottom; moves to the latest entry.
- Code: `#scroll-bottom`, `isAtBottom`, `scrollToLatest`
- Notes: Hidden near the bottom, where new entries continue to follow automatically.

## Diagram
- Definition: A fenced `mermaid` block in a reply or pinned document, drawn by the page with Mermaid loaded on demand; shown as source when it cannot be drawn.
- Code: `.mermaid-block`, `ineedbetteruiDiagrams`, `ui/diagrams.js`

## Memory citation
- Definition: The `<oai-mem-citation>` block Codex appends to a reply that drew on its saved memory, listing source files with line ranges and rollout IDs.
- Code: `splitMemoryCitation`, `memoryCitationHtml`, `.memory-citation`
- Notes: Shown folded as "Memory sources (N)" under a reply only when the complete block ends the body outside a code fence. Questions and any other form keep the text as written. The stored body is unchanged.

## Pin edit
- Definition: A reply that changes the pinned document while Add reply is on, sent as the smallest spans that change rather than the whole document.
- Code: `POST /api/pin/edit`, `applyPatch`, `entryPatches`, `patch`, `patches`, `edits`
- Notes: One change is `{old, new}`; several places are `{edits: [{old, new}, ...]}`, each matched once in the document as it was and never overlapping. The new version stores `patch` for one change and `patches` for several.

## Table note row
- Definition: A full-width row drawn when one to three non-blank lines sit between two rows of the same table, so the table continues instead of breaking into raw pipes.
- Code: `tableNoteGap`, `tr.table-note`
- Notes: A safety net only; agents put remarks in a cell, a note column, or under the table. A blank line, a code fence, a heading, a row of another width or a new table header still ends the table.

## Tutorial
- Definition: An independent practice session with its own temporary folder, server, port and transcript, limited to usage lessons, started when the user asks for it while the product skill is active. It advances only after the user confirms completion or asks to skip. While it runs, messages are recorded in its transcript only.
- Code: `ineedbetterui tutorial`, `tutorial.mjs`, `references/tutorial.md`
- Notes: Part of the product skill, not a skill of its own; distinct from the repository-only development skill.

## Startup guidance
- Definition: The short message, in the user's language, given when the product skill is called with no request: the page address, that recording starts with the next message, and how to ask for the tutorial, broadcast on or off, and stopping the server.
- Code: `SKILL.md` Start section
- Notes: Leaves out page features and the records location. The access-token warning is given when the shared address is handed over, not here.

## Tutorial opening
- Definition: The first report in an empty independent tutorial transcript, recorded before user input in the user's language, taken from their own words, including the request that started the tutorial.
- Code: `tutorialOpening`, `startProjectServer({ tutorial: true })`
- Notes: Does not fabricate a question; subsequent replies follow normal question/reply ordering.

## Contact email
- Definition: The inquiry address shown in Settings, linking to the user's email application.
- Code: `.settings-contact`, `mailto:jacedashs@gmail.com`
- Notes: Shared by local and broadcast views.

## Persistent Add reply
- Definition: Add reply mode enabled by double-click, retained across edits of the pinned document until turned off or the pin changes.
- Code: `pinReplyPersistent`, `state.pin.replyPersistent`, `pin-reply.persistent`
- Notes: A closed padlock in the Add reply button indicates persistent mode; an open padlock indicates one-shot mode. The padlock closes with an animation once when persistent mode starts. Single-click enables one edit; single-click on an active mode turns it off.

## Skill display name
- Definition: The spaced title shown by clients that support skill UI metadata, separate from the skill identifier used for invocation.
- Code: `agents/openai.yaml`, `interface.display_name`
- Notes: Product, development, and broadcast identifiers remain `ineedbetterui`, `ineedbetterui-dev`, and `ineedbetterui-broadcast`.

## Repository link
- Definition: The GitHub source link shown beside the contact email in Settings.
- Code: `.settings-contact`, `https://github.com/JaceDashS/i-need-better-ui`
- Notes: Opens in a separate tab in both local and broadcast views.

## Broadcast skill
- Definition: The separately installed LAN-sharing workflow that automatically switches the project server to broadcast mode. The product skill follows the same steps when the user asks to turn broadcast on.
- Code: `ineedbetterui-broadcast`, `packages/broadcast/skills/ineedbetterui-broadcast`
- Notes: The local package installs the local skill; the broadcast package installs the broadcast skill.

## Bundled broadcast core
- Definition: The publishable local core files packaged inside the broadcast npm archive for standalone use.
- Code: `scripts/prepare-broadcast.mjs`, `packages/broadcast/core/`
- Notes: Does not register the local skill or enable LAN sharing at install time.

## Broken text
- Definition: Text whose encoding broke before it reached the command or the server, such as a non-ASCII argument a Windows shell re-encoded. It is refused, never shown or recorded.
- Code: `brokenTextPath`, `BROKEN_TEXT_HINT`, `argumentText`
- Notes: Judged by code points (a lone UTF-16 surrogate; U+FFFD as well for command arguments), never by how a terminal displays it. Mojibake that is still valid text cannot be detected.

## Setup choice
- Definition: The agents and hook setting the user picked in `ineedbetterui setup`. Later installs and npm updates touch only those agents.
- Code: `readSetupChoice`, `writeSetupChoice`, `~/.ineedbetterui/setup.json`
- Notes: Belongs to the computer, not to a project. Without it every supported agent counts as chosen.
