# I Need Better UI Reference

The contract of a small tool that records agent conversations to a JSONL file and shows them in a browser: how to run it, the data format, the HTTP API and the rules behind them.

- **Source of truth**: the code (`ineedbetterui.mjs`, `lib/`, `ui/` in this skill folder, and `bin/ineedbetterui.mjs` in the repository). Where this document and the code disagree, the code is the real behaviour and this document gets fixed.
- **Scope**: what agents and users rely on. Details that the code states plainly (colours, pixel sizes, highlighting keywords, storage keys) are left to the code.
- **Checked on**: Windows 11, Node.js v24.14.0, npm 11.9

## Contents

1. [Overview](#1-overview)
2. [Files](#2-files)
3. [Running](#3-running)
4. [Data model](#4-data-model)
5. [HTTP API](#5-http-api)
6. [Rules](#6-rules)
7. [Page](#7-page)
8. [Broadcast](#8-broadcast)
9. [Agent integration](#9-agent-integration)
10. [Tests](#10-tests)
11. [Known limitations](#11-known-limitations)

---

## 1. Overview

The project is **I Need Better UI**; the skill, npm package and command are `ineedbetterui`.

| Part | Role |
|---|---|
| Local HTTP server | Serves the API and appends events to a JSONL file. |
| Transcript page | A fixed HTML page with no transcript data. Its script loads entries from the API and redraws only what changed when the server pushes a change. |
| JSONL transcript | One event per line, append-only. Replaying it gives the current state and the hash chain. |

**Principles**

- Only Node built-in modules; no npm dependencies, CDNs or web fonts.
- Records live in the project's `node_modules/.ineedbetterui/` with a `.gitignore` of `*`; nothing committable is created.
- Append-only: even a reset adds a `reset` event.
- Agents get only the events they have not seen, found through a hash chain.
- The server calls no AI model and intercepts no chat input; nothing is recorded unless an agent calls the API.
- Everything the agent reads (SKILL.md, this document, API messages and hints) and the page UI are English. Content the agent writes (bodies, headings, cleaned questions, outline titles, notes) is in the language of the conversation.

## 2. Files

| Path | Role |
|---|---|
| `package.json` | npm package `@jace-s/ineedbetterui` (command `ineedbetterui`, install script, `files`) |
| `bin/ineedbetterui.mjs` | Command: start the server, `stop`, `status`, `register`, `record`, `progress`, `inbox`, `attach`, `outline`, `hooks`, `hook`, `messages`, `install`, `uninstall` ([3.3](#33-npm-commands)) |
| `plugins/ineedbetterui/skills/ineedbetterui/` | The skill folder, shared by the npm package and the (phase 2) marketplace |
| `…/ineedbetterui.mjs` | Server: record storage, API, server lifecycle |
| `…/lib/paths.mjs` | Session ID and records folder rules, shared by the server and `bin` |
| `…/lib/names.mjs` | The animal list and the naming rule for agents |
| `.../lib/transcript.mjs` | Transcript replay, current state and hash-chain reconstruction |
| `.../lib/sync.mjs` | Agent synchronization results, next hints and public entry views |
| `.../lib/answer-watch.mjs` | The progress clock: answers an open `progress --wait` when progress is overdue, and marks the answer `quiet` ([6.4](#64-answers-and-the-pinned-document)) |
| `.../lib/outline.mjs` | Outline validation, editing, step claim locking and derived status calculation |
| `.../lib/outline-link.mjs` | Port-based hub-spoke outline sharing, proxy forwarding, background SSE sync and hub port rediscovery |
| `.../lib/checks.mjs` | Reply limits, exact text-patch validation and broken-text detection (`brokenTextPath`, shared with the command) |
| `.../lib/project-info.mjs` | Atomic project.json updates, open.html and legacy server files |
| `.../lib/server-runtime.mjs` | Port selection, start locking, server reuse and caller-supplied transport hooks |
| `.../lib/agents.mjs` | Persistent agent registration, identity, session binding (`tool`, `nativeSessionId`, `status`, `lastError`) and expiry |
| `.../lib/terminal-inbox.mjs` | Opens, replaces, delivers to, and closes terminal inbox connections |
| `.../lib/agent-runner.mjs` | 3-tool CLI detection (`agy`, `claude`, `codex`), non-interactive turn invocation, resume flag building and JSON/JSONL output parsing |
| `.../lib/codex-fork.mjs` | Resolves an unambiguous Codex turn and forks through it via the local App Server |
| `.../lib/hooks.mjs` | 3-tool automatic recording hook installer, uninstaller and detector (`antigravity`, `claude`, `codex`) |
| `.../lib/hook-events.mjs` | What each installed hook event does (`runHookEvent`) and the sessions it tracks |
| `.../lib/hook-subagents.mjs` | Tells a subagent's hook event from its parent's and recognizes recording commands to refuse |
| `.../lib/api/read.mjs` | Read-only API routes for health, state, sync, registered agents and entry lists |
| `.../lib/cache-ttl.mjs` | Reads the prompt-cache lifetime from Claude Code usage data |
| `.../lib/subagent-activity.mjs` | In-memory count of the subagents each agent has at work |
| `.../lib/api/activity.mjs` | Subagent activity reported by the hooks (`/api/agents/activity`) |
| `.../lib/api/settings.mjs` | Local settings with optional caller-supplied setting hooks |
| `.../lib/api/outline.mjs` | Outline API routes |
| `.../lib/api/mutations.mjs` | Entry, progress, pin and reset API routes |
| `.../lib/api/chat.mjs` | Local-only native chat, live inbox bridge and session binding API routes (`/api/inbox/wait`, `/api/agents/session`, `/api/chat/tools`, `/api/chat/spawn`, `/api/chat/send`, `/api/chat/resume`) |
| `.../lib/api/threads.mjs` | Message-anchored side-chat thread API routes (`GET /api/threads`, `POST /api/threads`, `GET /api/threads/:id/context`, `POST /api/threads/:id/messages`) and `buildThreadContext` |
| `.../lib/api/files.mjs` | Attached files: the upload that copies one into the records folder, and its download |
| `.../lib/api/local-files.mjs` | Links to project files: opening one in the editor, and reading one for the page viewer |
| `…/ui/page.html`, `page.css`, `markdown.js`, `diagrams.js`, `entries.js`, `settings.js`, `layout.js`, `transcript.js`, `page.js` | Page shell, styles, Markdown renderer, Mermaid diagrams, entry renderer, settings, layout and transcript-data controllers, and client script, joined into one HTML at server start |
| `…/ui/broadcast-install.html` | Settings block shown in place of the broadcast control when the broadcast package is not running: it tells the user to ask the AI to turn on broadcast, since a local page cannot |
| `…/SKILL.md` | Instructions the agent follows |
| `…/references/tutorial.md`, `…/tutorial.mjs` | The tutorial lesson, and its launcher run by `ineedbetterui tutorial` |
| `…/agents/openai.yaml` | Spaced skill display name and UI description, separate from the invocation identifier |
| `…/references/reference.md` | This document |
| `…/references/broadcast.md` | Explicit-request procedure for checking and running the separately installed broadcast package |
| `…/lib/setup.mjs`, `…/lib/setup-choice.mjs`, `…/lib/terminal-prompts.mjs` | `ineedbetterui setup`: options, questions, plan and installation; the saved choice of agents |
| `…/lib/skill-install.mjs` | Skill registration with ownership markers, generated product references, safe unregistration |
| `packages/broadcast/` | The `@jace-s/ineedbetterui-broadcast` npm package: LAN runtime, QR encoder and broadcast UI; excluded from this package |
| `scripts/dev-tools.mjs` | Development switch between local and broadcast servers, loaded only in a source checkout; excluded from npm |
| `README.md` | npm page |
| `tests/` | Automated tests ([10](#10-tests)) |
| `tester/restart-ineedbetterui.ps1`, `tester/start-codex-test.ps1` | Manual test helpers ([10](#10-tests)) |

The npm package holds only `package.json`, `README.md`, `bin/` and `plugins/ineedbetterui/skills/`. Files with `.private.` in the name (notes, Korean translations `*.ko.private.md`) are ignored by git, excluded by `files`, and skipped when the skill is installed.

**At runtime**, in `<project>/node_modules/.ineedbetterui/`:

| File | Role |
|---|---|
| `.gitignore` | `*`; keeps the folder out of git. Left alone if it exists |
| `transcript.jsonl` | The transcript |
| `cli-heads.json` | Each agent token's last head, so `record` can send `knownHead` by itself ([3.4](#34-recording-from-the-command-line)). Once it holds more than 100, the heads of tokens no longer in `project.json` are dropped on the next write: those agents were forgotten after 7 days and their tokens are refused from then on |
| `hook-sessions.json` | Maps each active tool conversation/session ID to `{tool, active, agentName, updatedAt}` so automatic hooks only remind or block sessions actively using `ineedbetterui` |
| `files/<id>/<name>` | Copies of the files agents attached, one folder per upload. Kept across resets; delete a folder to remove its file ([6.8](#68-attached-files)) |
| `project.json` | `app`, `sessionId`, `projectPath`, `createdAt`, `lastStartedAt`, while a server runs `server: {port, pid, startedAt}` (the one place that says where it runs), `agents`, the registered agents keyed by their token ([6.5](#65-who-wrote-it)), and optional `outlineLink: {port, sessionId, projectPath, label, linkedAt}` when sharing another local server's outline |
| `open.html` | While a server runs: open it in a browser to go to the page |
| `start.lock` | Exists only for the moment a start is checking, binding and recording (see [3.2](#32-resuming-a-session)) |

Older versions wrote `server-<port>.html` instead; a start still checks those ports once and then removes the files.

Deleting or recreating `node_modules` (`npm ci` etc.) deletes the records. No option changes these paths.

## 3. Running

Run from the project folder (the working directory is the project that gets recorded):

~~~bash
node <skill folder>/ineedbetterui.mjs               # this computer only (default)
ineedbetterui                                    # the same local mode, when installed with npm
~~~

### 3.1 Options and output

- The npm and installed-skill entrypoints always bind to `127.0.0.1`. `--broadcast` is refused with the command that installs the broadcast package; any other option prints the help and fails. The port is automatic. The `ineedbetterui-broadcast` command accepts `--core <ineedbetterui package directory>` and `--broadcast` ([8](#8-broadcast)).

| Case | Output |
|---|---|
| New server | `ineedbetterui listening on http://127.0.0.1:PORT/`, then `records <transcript path>` |
| `ineedbetterui-broadcast --broadcast` | Also `broadcast access on http://LAN-IP:PORT/?t=<token>` |
| Already running | `ineedbetterui already running on http://127.0.0.1:PORT/` (exit code 0) |
| Error | One line with the message (exit code 1) |

### 3.2 Resuming a session

Running again in the same folder reuses that project's server in the same mode. A start in another mode automatically replaces the verified project server on the same port; records are kept. Explicit broadcast startup also replaces a broadcast server whose sharing is off.

- **Session ID**: the first 12 hex digits of the SHA-256 of the project folder's real path (lower-cased on Windows).
- **Startup**: a start takes `start.lock` (created only if absent, which is exclusive on every platform), so starts of one project go one at a time and each sees what the one before recorded. Holding it, the start asks `GET /api/health` (600 ms timeout) on the port in `project.json`'s `server` entry (and on the ports of older `server-<port>.html` files); if this project's server answers, it prints `already running` with that port. Otherwise it binds, in order, that recorded port, the project port (`40000 + session ID % 20000`) and any free port; a taken port is asked once whether it is this project's server. The winner writes `project.json`'s `server` entry and `open.html`, removes older info files, and lets go of the lock. A lock older than 10 seconds, left by a start that died, is ignored.
- **One server per project**: because the whole check, bind and record happen under the lock, starts made at the same moment end with one server even when the recorded or project port is held by another program. A start that cannot get the lock within 15 seconds stops with an error.
- **Stopping**: on a normal exit the server removes its `server` entry and `open.html`, unless a newer server of the project has replaced them. A killed process cannot, so `ineedbetterui stop` clears them, and a later start ignores an entry whose port does not answer as this project.
- A server stopped and then moved with its folder continues the same transcript; the session ID follows the new path.
- On Windows the folder cannot be moved while the server runs (`EBUSY`). Elsewhere, stop the server before moving it.

### 3.3 npm commands

| Command | Action |
|---|---|
| `ineedbetterui` | Start or reuse the server for the current folder |
| `ineedbetterui register --model M [--tool T]` | Register an agent and print its name and token. Terminal sessions specify their tool so recording is gated by hook readiness ([3.4](#34-recording-from-the-command-line)) |
| `ineedbetterui status` | Where the recording stands: server, registered agents and their tokens, who is answering, outline, pin and the last entries ([3.5](#35-finding-your-place-again)) |
| `ineedbetterui record <kind> …` | Record a question or a reply. An unverified terminal session receives `409` with the setup reason shown in the local browser |
| `ineedbetterui progress "…"` | Say what you are doing; not recorded |
| `ineedbetterui progress --wait "…"` | The same, then stay open until progress is overdue or the answer closes; run it in the background |
| `ineedbetterui inbox --wait` | Hold an open live-bridge request (`POST /api/inbox/wait`) that receives the next chat message sent to this agent from the page |
| `ineedbetterui inbox --check --tool T` | Use `--check` to verify the terminal session's hooks without opening an inbox. Use `--tool` to specify antigravity, claude, or codex |
| `ineedbetterui inbox --read ID` | Use `--read` to retrieve an already recorded browser question queued to a Codex terminal and acknowledge its receipt |
| `ineedbetterui attach <path> [--name N]` | Give the user a file: uploads a copy and returns its download link ([6.8](#68-attached-files)) |
| `ineedbetterui outline [status]` | Print the current outline items, version and port-link status ([6.7](#67-outline)) |
| `ineedbetterui outline link --port P` | Link this project's outline to another running local `ineedbetterui` server on `--port` `P` |
| `ineedbetterui outline unlink` | Stop sharing a linked outline port and return to this project's own outline |
| `ineedbetterui hooks [status]` | Show whether automatic recording hooks are installed across Antigravity, Claude Code and Codex CLI |
| `ineedbetterui hooks install [--all]` | Install automatic recording hooks for detected tool home folders (or all 3 tools when `--all` is passed) |
| `ineedbetterui hooks uninstall` | Remove only `ineedbetterui` hook entries from all 3 tool config files, leaving user hooks intact |
| `ineedbetterui hook <tool> <event>` | Internal hook runner: reads event JSON from stdin, runs `runHookEvent`, and prints hook output JSON to stdout |
| `ineedbetterui messages --beforeHead H [--limit N]` | Request one older message batch |
| `ineedbetterui tutorial` | Create a fresh folder under the OS temporary directory, start an independent tutorial server there on its own port, and print `{ok, purpose, folder, url, pid}` |
| `ineedbetterui stop` | Stop this folder's server (found through `project.json` and checked through the health session ID), then clear its `server` entry and `open.html` |
| `ineedbetterui setup [--yes] [--tools codex,claude,antigravity] [--hooks \| --no-hooks] [--broadcast \| --no-broadcast]` | Ask which agents to use and whether to install the recording hooks and LAN sharing, show the files that will change, and install after confirmation. An option skips its question. `--yes` accepts the defaults (detected agents or the last choice, hooks on, LAN sharing off); without a terminal and without `--yes` it prints the plan, changes nothing and exits `1`. Run through `npx`, it first installs this version globally so hooks point at a copy that stays. Removes the skill and hooks from agents left out, and keeps the choice in `~/.ineedbetterui/setup.json` |
| `ineedbetterui install` | Copy the skill folder (without `*.private.*`) to `~/.agents/skills/ineedbetterui/` (Codex), `~/.claude/skills/ineedbetterui/` (Claude Code), and `~/.gemini/config/skills/ineedbetterui/` (Antigravity) with a `.ineedbetterui-install.json` marker. A folder without the marker is left alone, and so is an agent not chosen in `setup`; npm updates follow the same choice. Ends with a banner that links the manual |
| `ineedbetterui uninstall` | Remove core (`ineedbetterui`) and broadcast (`ineedbetterui-broadcast`) skill registrations, remove installed hooks across all 3 tools and the `setup` choice, and uninstall the global npm packages (`@jace-s/ineedbetterui` and `@jace-s/ineedbetterui-broadcast`). Project transcripts in `<project>/node_modules/.ineedbetterui/` are kept |
| `ineedbetterui --version`, `--help` | Version, help |

Each package installs its own skill through `lib/skill-install.mjs`; the tutorial is part of the local skill. The installed broadcast skill's `references/product.md` points to its owning core runtime. `postinstall` runs `install` for global installs only (`npm_config_global=true`) and never fails the npm install. It ends with the banner, which links the manual. npm captures the output of install scripts, so from `postinstall` the banner is written to the terminal device (`\\.\CONOUT$` on Windows, `/dev/tty` elsewhere) and falls back to standard output where there is no terminal.

The banner's lettering is drawn with block characters where the console reads UTF-8 (on Windows that is what `chcp` reports, otherwise the terminal environment variables and the locale). Anywhere else the lettering is plain ASCII in a frame, since a block character is drawn full-width on a legacy code page and would break the lines.

### 3.4 Recording from the command line

`record` and `progress` are the API in one line. They find this folder's server through `project.json`, check it answers for this session, send the write, print the whole JSON response and exit non-zero when it was refused. An agent needs no URL, no header and no hand-written JSON.

```bash
ineedbetterui register --model claude-opus-5          # once: prints agent and token
export INEEDBETTERUI_TOKEN=<token>                    # or pass --token on each call
ineedbetterui record question --rawFile q.txt --cleaned "What the user asked"
ineedbetterui progress "reading the outline code"
ineedbetterui progress --wait "running the tests"   # in the background: ends when progress is overdue
ineedbetterui record report --file reply.md  # - reads standard input
```

- Text comes from `--file`/`--rawFile`/`--cleanedFile` (a path, or `-` for standard input) or from `--text`/`--raw`/`--cleaned`. **A file is the safe one**: a shell mangles quotes and backslashes, and Windows adds an encoding trap. Text given as an argument (including `progress` text and `--heading`) is checked first: a lone UTF-16 surrogate or U+FFFD means a shell re-encoded it, so the command sends nothing, names the first code points and exits non-zero. Send it again from standard input, which reaches the command as the bytes written:

  ```bash
  ineedbetterui progress --file - <<'EOF' && npm test
  테스트 실행 중
  EOF
  ```

  A terminal on a legacy code page can show correct text as broken, so compare code points, not what is shown.
- `register` takes `--model`, the model the agent runs as; it is what the agent's name is made from ([6.5](#65-who-wrote-it)).
- `--heading` and `--clientRef` are optional. `--followUp <question ID>` records the later result of background work ([6.4](#64-answers-and-the-pinned-document)). Any other option is refused and nothing is saved.
- `progress --wait` sends `wait:true` and prints the response when it finally comes ([5.8](#58-other-writes)). Its `waited` says why it ended: `prompt` (progress is overdue: send `progress --wait` again if still working), `cancelled` (the user cancelled the answer: stop, record nothing for it), `closed`, `replaced` (a newer wait took over) or `lost` (the server stopped or restarted). It is meant for tools that tell the agent when a background command ends, such as Claude Code; elsewhere use plain `progress`.
- Request older history with `ineedbetterui messages --beforeHead <hash> [--limit N]`; `--beforeHead` comes from `sync.messageBatch.beforeHead` or a previous batch's `nextBeforeHead`, and `--limit` overrides the message count for that request ([GET /api/messages](#get-apimessages)).
- The token comes from `--token`, `INEEDBETTERUI_TOKEN`, or `--agent <name>`, which looks up a registered agent's token by name. With none of them the command refuses the write and says how to get a token: `register` for a new conversation, `status` for one that registered before. It never guesses from the open answer or a single registration, since a new conversation would then be recorded under another agent's name ([6.5](#65-who-wrote-it)).
- `knownHead` is kept for the agent in `cli-heads.json` next to the transcript and sent automatically, so syncing costs nothing to carry.
- Everything else (outline, pin, settings) stays on the HTTP API ([5](#5-http-api)).

### 3.5 Finding your place again

An agent that loses its context — compaction, a resumed session, a crash — keeps none of what recording needs: not the token, not the sync head, not whether it was answering. All of it is on this computer already, so `status` gives it back instead of the agent guessing or registering a second time.

```bash
ineedbetterui status
```

It prints one JSON object: `server` (running, address, PID, mode, broadcast), `agents` (each registered agent with its **token**, model, `questions`, the number it has recorded since the last reset, and whether it is `answering`), `answering`, `outline`, `pin`, `entryCount`, the last `messageBatchSize` entries with their bodies (all current entries when it is `0`), and `next`, which says what to do from here.

- It needs no token and never writes. With no server running it says so and tells the agent to start one.
- It is for an agent whose own conversation registered before. A new conversation is a new agent and registers, even when `status` lists others: taking a listed name would record two conversations as one writer.
- The tokens are printed because the point is to hand one back; they are already in `project.json` next to the transcript, and reach no further than this computer ([6.5](#65-who-wrote-it)).
- `GET /api/agents` is the same registry without the tokens, for a caller that has the HTTP API but not the command.

## 4. Data model

### 4.1 File format

UTF-8, one JSON object per line, `\n` line ends. The event type is `t`; keys and enum values are English. `time` is ISO 8601 with the local offset and milliseconds. Lines that are not JSON are skipped when replaying but still count in the hash chain.

~~~json
{"t":"entry","id":"a-12","kind":"question","time":"...","heading":"","body":"cleaned","rawBody":"original","cleanedBody":"cleaned","questionMode":"cleaned","agent":"claude-otter"}
{"t":"entry","id":"a-13","kind":"report","time":"...","heading":"Reply","body":"text","outlineNo":"2-1","agent":"claude-otter"}
{"t":"entry","id":"a-15","kind":"report","time":"...","heading":"Reply","body":"whole new document","revises":"a-13","patch":{"old":"...","new":"..."}}
{"t":"cancel","time":"...","target":"a-12","agent":"claude-otter","source":"user"}
{"t":"pin","time":"...","target":"a-13","source":"user"}
{"t":"pin-reply","time":"...","active":true,"target":"a-13","source":"user"}
{"t":"outline","time":"...","items":[{"no":"1","title":"Item","type":"report","status":"active","description":"Details"}]}
{"t":"settings","time":"...","questionMode":"raw","maxResponseChars":2000,"messageBatchSize":20}
{"t":"broadcast","time":"...","enabled":true,"url":"http://192.168.0.77:47823/","port":47823,"source":"user"}
{"t":"thread","id":"t-1","anchorEntryId":"a-13","anchorHead":"...","title":"Side thread","tool":"claude","model":"","agent":"claude-otter","nativeSessionId":"sess-1","time":"..."}
{"t":"thread-entry","id":"te-1","threadId":"t-1","kind":"question","body":"Explain this part","agent":"user","time":"..."}
{"t":"reset","time":"..."}
~~~

Records from earlier versions may also hold `note` and `revision` lines and entries with `replyTo`; they are replayed and shown, but no longer created.

### 4.2 Events

| `t` | Effect |
|---|---|
| `entry` | Appends an entry. A question opens an answer and the reply to it closes it. A reply carries `outlineNo` when an outline step was active as it was recorded, and every entry carries `agent`, the name of whoever wrote it. An entry with `followUp` is a later result for that question and leaves the open answer as it is. An entry with `revises` is a new version of the pinned document, with the change in `patch`. Older records may carry `turn` and `missedTurns`; they are read and ignored |
| `note`, `revision` | Older records only: a note on an entry, or a replaced body |
| `pin` | Sets or clears the single pin (`target` ID or `null`); changing or clearing the pin turns Add reply off |
| `pin-reply` | Add reply on (`active:true`, with the pinned `target`) or off: the next reply edits the pinned document; `persistent:true` keeps it on across edits; valid only while that entry stays pinned. Older records use `reply-target` (`target` or `null`), still read |
| `outline` | Replaces the outline (an empty `items` means there is none) |
| `settings` | Applies the valid fields it carries |
| `broadcast` | Records a broadcast switch ([8](#8-broadcast)) |
| `thread` | Creates or updates a message-anchored side thread (`id` `t-N`, `anchorEntryId`, `anchorHead`, `title`, `tool`, `model`, `agent`, `nativeSessionId`, `time`) in `current.threads` without changing the main hash chain |
| `outline-heartbeat` | Updates the active outline claims of `owner` with the activity `time`. It leaves the outline version, conversation head and progress text unchanged |
| `thread-entry` | Appends a message (`id` `te-N`, `threadId`, `kind`, `body`, `agent`, `time`) to a side thread's `entries` and updates that thread's own `answering` state independently of `current.answering` |
| `reset` | Clears entries, threads, outline, pin, Add reply and broadcast; question mode, the reply limit and the message batch size stay as they were |

`source` is `user` when the request had the `X-Ineedbetterui-Agent: user` header (the page marks all its requests this way), otherwise `agent`.

### 4.3 IDs, hashes and replay

- Entry IDs are `a-N`, one more than the highest N in the whole file; numbers are never reused, even after a reset. Notes are `n-<ms>-<5 chars>`, revisions `r-<ms>-<5 chars>`.
- **Hash chain**: only conversation lines are chained: `entry`, `note`, `revision`, `reset` and lines that are not JSON. Each one's hash is the first 16 hex digits of `sha256(previous hash + "\n" + line)`, starting from `0000000000000000`; the last hash is the **head**. Hashes are not stored; the server computes them once per line in memory. `eventCount` counts chained lines.
- **State switches** (`pin`, `pin-reply`, `settings`, `broadcast`, `outline`, `outline-heartbeat`, `thread`, `thread-entry`) are stored and applied but not chained: only their current value matters, so their history would be noise in `sync.unseen`. They do not move the head; agents read their current values in `state` and `brief`, and pages learn of them through `/api/events`.
- Replay: file order is canonical; the last `revision` is the body; the last `pin`, `pin-reply` and `outline` win; `settings` apply field by field; entry numbering includes lines before resets, while `clientRef` deduplication and question counts start over at each reset.
- Defaults: `questionMode` `cleaned`, `maxResponseChars` 3000, `messageBatchSize` 20 (`0` removes either limit), empty outline, no pin.
- Settings events stored by earlier versions with `maxUnseenEvents` are replayed as `messageBatchSize`; new settings events use the canonical name.
- A write parses and hashes only its own line. Before each write the server compares the file with the bytes it expects; an outside change makes it replay the whole file first.

### 4.4 Enums

| Field | Values |
|---|---|
| `kind` | `question`, `report`, `decision`, `error`, `done`, `other`. A reply takes the first that fits: `error` (something failed or is blocked), `decision` (it asks the user to choose or confirm), `done` (what was asked was carried out), `report` (explanation only, or work stopped partway), `other` |
| `questionMode` | `cleaned`, `raw` |
| outline `status` | `pending`, `active`, `done` |

## 5. HTTP API

### 5.1 Common rules

- Responses are `application/json; charset=utf-8` with `Cache-Control: no-store`. Request bodies are JSON, at most 2,000,000 bytes; an empty body is `{}`.
- Requests from this computer need nothing. With broadcast on, a request from any other device must carry the access token, as `?t=<token>` or the header `X-Ineedbetterui-Token`, or it is refused with `403`; the page itself (`GET /`) is served without it, since it holds no transcript data and asks for the data with the token it kept. Only this computer may change the `broadcast` setting.
- Every request is refused with `403` unless the Host is `127.0.0.1`, `localhost`, `[::1]` or the broadcast LAN address (against DNS rebinding). Writes (`POST`, `PATCH`) also need `Content-Type: application/json` and, if an `Origin` is sent, the same origin as the Host (against cross-site requests).
- Every write body accepts `knownHead` ([6.3](#63-sync)). Error messages are English and say what to fix.

**Errors**: `{"ok":false,"error":"...","written":false}` with `400` (validation, bad JSON, a string anywhere in the body with a lone UTF-16 surrogate, too large, unknown target, over the character limit, an edit that cannot apply), `403` (a Host, token or cross-origin refusal), `404` (unknown path) or `409` (a question while another agent is answering, [6.4](#64-answers-and-the-pinned-document)).

**Successful writes** return `ok`, `written` (whether a line or switch was stored), `state`, `outlineVersion` (only while there is an outline), `sync` ([5.3](#53-the-sync-object)), `next` (a one-line hint for the agent) and, for entry APIs, `entry`. Recording a question also returns `brief` ([5.7](#57-post-apientries)). For agents `state` is `GET /api/state` without `outline` and the broadcast QR code, since it comes back with every write; requests from the page (`X-Ineedbetterui-Agent: user`) get the full state. Authenticated API error responses carry the same `state` and `outlineVersion`. Every JSON response that is not for the page, reads included, also carries `reminder`, one line with the core recording rule; the page's responses never do. Transport refusals (Host, Origin, content type or LAN token) return only `ok`, `error` and `written`, without transcript state, shared URLs or `reminder`.

`next` says, as needed: read `sync.unseen` (the conversation so far for a new agent, or events missed); send `sync.head` as `knownHead`; `unseen` was truncated; after a question, where to send the reply (`POST /api/pin/edit` when Add reply is on), the character limit, and that `POST /api/progress` is there for saying what it is doing meanwhile; while an answer is open, that the reply closes it; otherwise, to record the user's next message first; while outline steps remain, which step is active and that it moves to `done` before the next one starts, or that the next step must be made `active` when none is.

### 5.2 Endpoints

| Method | Path | Purpose | Success |
|---|---|---|---|
| `GET` | `/` | The page (fixed file, no data) | `200` |
| `GET` | `/api/events` | Server-Sent Events: `data: {"head":"...","state":N}` on connect and after every write (`state` counts state switches, which do not move the head), a keep-alive comment every 25 s, `retry: 2000` | `200`, stays open |
| `GET` | `/api/health` | `{ok, app, sessionId, pid, port, mode, broadcast}` | `200` |
| `GET` | `/api/state` | Current state summary | `200` |
| `GET` | `/api/sync` | Events after a head | `200` |
| `GET` | `/api/entries` | Entry list | `200` |
| `GET` | `/api/entries/:id` | One entry in full | `200` |
| `POST` | `/api/entries` | Add an entry | `201`; `200` for a retry ([6.6](#66-repeated-writes)) |
| `POST` | `/api/pin/edit` | Edit the pinned document with `old`/`new`; recorded as a new reply | `201`; `200` for a retry |
| `POST` | `/api/entries/:id/notes`, `/api/entries/:id/revisions` | Always refused: recorded replies are not edited | `400` |
| `PATCH` | `/api/settings` | Question mode, character limit, message count; broadcast only in the broadcast package | `200` |
| `GET` | `/api/messages` | An older message batch selected by a head-hash cursor | `200`, `400`, `409` |
| `GET` | `/api/agents` | Who is registered (`name`, `model`, `tool`, `effort`, `canResume`, `status`, `lastError`, `createdAt`, `lastSeenAt`, `lastUsedAt`, `cacheTtlSeconds`, `subagents`, `questions`, `answering`), and who is answering | `200` |
| `POST` | `/api/agents` | Register and get a name and a token | `201` |
| `POST` | `/api/inbox/wait` | Check the authenticated agent's recording hooks or hold an inbox open until the page sends a chat message | `200`, `400`, `401`, `403`, `409` |
| `POST` | `/api/agents/session` | Bind a tool session (`{agent?, tool, nativeSessionId}`) to a registered agent in `project.json` | `200`, `400`, `401`, `403` |
| `POST` | `/api/agents/activity` | The hooks report which subagents of an agent are working and when the agent itself last ran; nothing is recorded | `200`, `400`, `401`, `403` |
| `GET` | `/api/chat/tools` | Local page only: available CLI tools (`antigravity`, `claude`, `codex`), `toolOptions` (per-tool `available`, `loggedIn`, latest models and effort levels, prefetched at startup), and registered agents with `status` (`online`/`busy`/`offline`), `effort`, `lastUsedAt` and `canResume` | `200`, `403` |
| `GET`, `POST` | `/api/hooks` | The local page checks hook status and can install hooks for detected tools. Install requires the page's own origin | `200`, `400`, `403` |
| `POST` | `/api/chat/spawn` | Local page only: register and spawn a new agent CLI turn (`{tool, model?, effort?, text}`), recording the question and reply | `202`, `400`, `403`, `409` |
| `POST` | `/api/chat/send` | Local page only: send a question (`{agent, text}`) to a registered agent's CLI session (using its stored `nativeSessionId` when available) | `202`, `400`, `403`, `404`, `409` |
| `POST` | `/api/chat/resume` | Local page only: revive an `offline` (or resumable) agent (`{agent, text?}`) using its stored `nativeSessionId` | `200`, `202`, `400`, `403`, `404`, `409` |
| `GET` | `/api/threads` | List side-chat thread summaries (optional query `anchorEntryId` filters by anchor entry) | `200` |
| `POST` | `/api/threads` | Create a side-chat thread anchored at `anchorEntryId` (`{anchorEntryId, tool?, model?, title?}`) | `201`, `400`, `401`, `403` |
| `GET` | `/api/threads/:id/context` | Scoped context for side thread `:id` (`mainEntries` up to `anchorEntryId`, `threadEntries`, `promptText`) | `200`, `404` |
| `POST` | `/api/threads/:id/messages` | Send or record a side-thread message and summon an agent scoped up to `anchorEntryId` | `201`, `400`, `401`, `403`, `404`, `409` |
| `POST` | `/api/progress` | Say what you are doing while answering. Shown to the user, never recorded. With `wait:true` the response comes when progress is overdue | `200`, `409` |
| `POST` | `/api/files` | Attach a file: `{name, content}` with the bytes in base64, up to 20 MB. Returns its download link | `201`; `200` for a file already attached; `400` |
| `GET` | `/api/files/:id/:name` | Download an attached file, always as an attachment | `200`, `404` |
| `POST` | `/api/local/open` | Open a linked project file in the editor (`{path, line?}`). The page on this computer only | `200`, `400`, `404` |
| `GET` | `/api/local` | Read a linked project file for the page viewer; query `path` is the project-relative path | `200`, `400`, `404` |
| `GET` | `/api/outline` | `{ok, version, items}`; `items` is empty when there is no outline | `200` |
| `PATCH` | `/api/outline` | Make the outline, or edit its titles, types and numbering | `200`, `409` |
| `PATCH` | `/api/outline/status` | Move item statuses, one step each, and claim/release leaf ownership | `200`, `409` |
| `POST` | `/api/outline/release` | Release an active outline step claim and reset it to `pending` | `200`, `400`, `409` |
| `GET` | `/api/outline/link` | Current hub-spoke outline link status (`{ok, linked, outlineLink}`) | `200` |
| `POST` | `/api/outline/link` | Link this server's outline to another local `ineedbetterui` hub port (`{port}`). This computer only | `200`, `400`, `403` |
| `DELETE` | `/api/outline/link` | Unlink this server from a shared outline hub. This computer only | `200`, `403` |
| `DELETE` | `/api/outline` | Clear the outline. The page on this computer only | `200`, `403`, `409` |
| `POST` | `/api/pin` | Set or clear the pin | `200` |
| `POST` | `/api/pin/reply` | Turn Add reply on or off for the pinned entry (the page's switch) | `200` |
| `POST` | `/api/reply-target` | Renamed: refused with a pointer to `/api/pin/reply` | `400` |
| `POST` | `/api/answer/cancel` | End the open answer without a reply. The page on this computer only. The older `/api/turn/cancel` answers `400` with the new path | `200`, `400`, `409` |
| `POST` | `/api/reset` | Reset, from the page's Reset button only (`{"confirm":true}`) | `200` |

### 5.3 The sync object

~~~json
{"head":"9c1f0b7a2e4d3c58","eventCount":42,"status":"behind","unseenCount":2,"truncated":false,
 "messageBatch":{"count":20,"hasMore":true,"beforeHead":"5d2e..."},
 "unseen":[{"hash":"5d2e...","t":"settings","time":"...","questionMode":"raw"},
           {"hash":"9c1f...","t":"entry","time":"...","id":"a-31","kind":"report","heading":"","body":"the whole reply"}]}
~~~

- `next` tells the agent what to do from here: the reply limit, unseen events, the pinned document. On an agent's first write, and on every tenth question after it, it also repeats what recording is and how to find the place again; the server has no other way to reach an agent whose instructions have fallen out of its context.
- `status`: `current`, `behind`, `none` or `unknown` ([6.3](#63-sync)). `unseenCount` counts all unseen events; `truncated` says earlier events were omitted to keep the message count. `messageBatch` reports how many messages were included and, when older messages remain, the `beforeHead` cursor to request them.
- Every summary has `hash`, `t`, `time`. Entries add `id`, `kind`, `heading`, `followUp`, `replyTo`, `outlineNo`, `agent`; a `cancel` event (or a legacy `turn` event, summarised as `cancel`) adds `target`, `agent` and `cancelledBy`; a new version of the pinned document carries `revises`, `old` and `new` instead of its body (`revises` and `edits`, a list of `{old, new}`, when it changed several places); questions carry the full `body` and `questionMode`; replies and revisions carry their full `body` too, so a missed message never needs a second read. Notes carry their full text. A non-JSON line is `{"t":"invalid"}`. State switches never appear here.

### 5.4 GET /api/state

`mode`, `outline` (with derived parent statuses), `outlineLink`, `pin` (`{target, source, revisionCount, replyActive, replyPersistent}` or `null`; `replyActive` is Add reply), `answering` (`{open, since, agent, question, progress, quiet, waiting, subagents, cancelled}`; `quiet` is true once 5 minutes pass without progress or subagent activity, until the next one; `subagents` is how many subagents the answering agent has at work; `waiting` says a `progress --wait` is open; `question` is the ID of the latest question waiting for the reply; `since` is the answer's last sign of life, which a progress line moves forward; `cancelled` is the ID of the last question the user cancelled, until the next entry; `open` turns false once the 10-minute limit passes, and `agent`, `question` and `progress` are `null` unless it is open), `hooksInstalled` (boolean: true when at least one tool has `ineedbetterui` hooks installed), `hooksSetupRequired` (false for tutorial servers), `questionMode`, `broadcast` (`{enabled, url, port, qr, windows}` or `null`; `windows` is true when the server runs on Windows, and the page then shows a firewall hint under the QR code), `maxResponseChars`, `messageBatchSize`, `head`, `eventCount`, `lastEntry` (`{id, kind, time}`), `entryCount`.

### 5.5 GET /api/sync

| Query | Meaning |
|---|---|
| `knownHead` | The head the caller holds; missing or unknown means it knows nothing ([6.3](#63-sync)) |
| `limit` | Maximum message entries to include; defaults to `messageBatchSize`; `0` = unlimited |

Returns `{ok, ...sync}`.

### 5.6 GET /api/entries

| Query | Default | Meaning |
|---|---|---|
| `after` | none | Entries after this ID (from the start if not found) |
| `before` | none | The `limit` entries right before this ID; takes precedence over `after` and `last` |
| `last` | none | The last `last` entries (max 1000); takes precedence over `after` |
| `limit` | `50` | 1–1000 |
| `replyTo` | none | Only entries whose `replyTo` is this ID (a pinned reply's thread) |
| `full` | none | `1` adds `body`, `patch`, `notes[]`, `revisions[]`, `clientRef`, question and broadcast fields |

Returns `{ok, entries, nextAfter, hasMore, hasBefore}`: `hasMore` means entries exist after the returned ones, `hasBefore` before them. The basic form is `{id, kind, time, heading, followUp?, replyTo?, revises?, outlineNo?, agent?, cancelled?}`.

`GET /api/entries/:id` returns one current entry in the `full=1` form; an unknown ID is `400`.

#### GET /api/messages

This returns one **message batch** of older text entries, in conversation order, with their complete bodies and source `hash` values. It is for context the agent does not already have; agents should request a batch only when the current context is insufficient.

| Query | Default | Meaning |
|---|---|---|
| `beforeHead` | required | A head hash from `sync.messageBatch.beforeHead` or the previous batch's `nextBeforeHead`; entries at or after this event are excluded |
| `limit` | `messageBatchSize` | Messages per batch; 1–1000, `0` = unlimited |

Returns `{ok, batch: {beforeHead, messages, count, hasMore, nextBeforeHead}}`. When `hasMore` is true, use `nextBeforeHead` to fetch the next older batch. The cursor is a hash-chain position, so newer messages appended during paging do not shift the requested history. A missing or unknown hash is `400`; a cursor from before the latest reset is `409`.

### 5.7 POST /api/entries

~~~json
{"kind":"question","rawBody":"original","cleanedBody":"cleaned","knownHead":"..."}
{"kind":"done","body":"reply","heading":"Title","knownHead":"..."}
~~~

1. `kind` must be a valid kind. Questions need both `rawBody` and `cleanedBody` as strings; other kinds need `body`.
2. A question's stored `body` is `rawBody` when `questionMode` is `raw`, else `cleanedBody`. An empty body is refused.
3. A known `clientRef` writes nothing and returns the existing entry with `deduplicated:true` (even while an answer is open). A question with no `clientRef` is deduplicated against the questions of the writer's open answer: the same `rawBody` and `cleanedBody` returns the existing one. A reply with no `clientRef` is deduplicated only once it has closed the answer and is still the last entry: the same agent, `kind`, `heading` and `body` returns it ([6.6](#66-repeated-writes)). These checks come before every refusal below, so a retry of a write that was saved never looks failed.
4. A question while **another agent** is answering is refused with `409`; the agent answering may record as many messages as the user sends before it replies. A reply with no question waiting is refused with `409`: one question takes one reply, unless it carries `followUp` ([6.4](#64-answers-and-the-pinned-document)). A `final` field is refused; recording the reply closes the answer by itself.
5. While Add reply is on, a non-question is refused and pointed to `POST /api/pin/edit`.
6. Non-questions are checked against the character limit, close the answer (a `followUp` does not), and are stamped with the active outline step as `outlineNo`. A reply that does not fit the limit is written shorter, never split in two.

**Brief**: the response to a question (new or deduplicated) carries `brief`, what the agent needs before writing its reply. Fields appear only when they apply:

| Field | Meaning |
|---|---|
| `replyLimit` | The character limit for the reply (absent when unlimited) |
| `replyTo` | Add reply is on: the reply edits this pinned entry through `POST /api/pin/edit` |
| `outline` | `{no, title, description?}` of the step being worked on: the `active` item with no sub-items (`description` is present only when that item has one) |
| `unseen` | `{count, kinds, in}`: a summary only, how many events the agent missed counted by `t`; `in` is `"sync.unseen"`, where the events themselves are in the same response |

Everything else stays in `state`. `next` repeats the essentials in words (Add reply, the limit).

### 5.8 Other writes

| Endpoint | Body and rules |
|---|---|
| `POST /api/pin/edit` | `{old, new, heading?, clientRef?}`, or `{edits: [{old, new}, ...], heading?, clientRef?}` for several places, while Add reply is on, and while answering: this edit is the reply, so it closes the answer. Each `old` (non-empty) must occur exactly once in the pinned document as it was before the request and is replaced by its `new` (may be empty to delete); two `old`s may not overlap, and sending `old`/`new` together with `edits` is refused. One bad edit refuses the whole request. A `body` is refused: send only what changes. The `new` texts together are checked against the character limit. The whole resulting document is recorded as a new reply with `revises` and `patch` (one change) or `patches` (several); the pin moves to it and Add reply turns off unless persistent mode is on; the earlier version is unchanged. A retry is checked before anything else and returns the version it made ([6.6](#66-repeated-writes)) |
| `POST /api/entries/:id/notes`, `POST /api/entries/:id/revisions` | Refused with a message: to correct a reply, say so in a new reply; to work on it as a document, pin it and use Add reply |
| `PATCH /api/settings` | Any of `questionMode` (`cleaned`/`raw`), `maxResponseChars`, `messageBatchSize` (integer ≥ 0), and, only in the broadcast package, `broadcast` (boolean, this computer only, [8](#8-broadcast)). Every field is checked first, so a request applies whole or not at all. Unknown settings and broadcast settings in local mode are refused. The first three are kept across restarts; `broadcast` is not |
| `POST /api/agents` | `{model}`, the model the agent runs as, or nothing. Returns `{agent, token}`. Needs no identity of its own |
| `POST /api/inbox/wait` | `{wait?: true, check?: true, tool?}` (authenticated agent token required). Opens the terminal's inbox before hook verification so the browser can list it and show setup guidance. With `check: true`, returns `{ok: true, ready, listening}` without opening a waiter, with a setup `code` and `error` if `ready` is false. A waiter only receives messages after the hook runs for its native session |
| `POST /api/agents/session` | `{agent?, tool, nativeSessionId}`: accepted from an authenticated agent or loopback hook runner; updates the matching (or latest) registered agent in `project.json` with `tool`, `nativeSessionId` and `status: "online"` |
| `POST /api/agents/activity` | `{subagent, state}` with `state` `active` or `finished`, or `{running: [ids]}` to replace the whole list, with the parent agent's token (the page gets `403`). Returns `{ok, subagents}`, the number at work. Unless the list is empty, it keeps the parent's open answer locked and, at most once a minute, refreshes its outline claims. `{used: true, cacheTtlSeconds?}`, alone or together with either form, sets the agent's `lastUsedAt` and, when known, the lifetime of its prompt cache |
| `GET /api/chat/tools` | Local page on this computer only (`res.fromPage && isLoopbackRequest(req)`, else `403`). Returns `{ok, tools, toolOptions, agents}` where `tools` indicates whether `antigravity` (`agy`), `claude` and `codex` are on `PATH`, `toolOptions` reports each tool's `{available, loggedIn, models: [{id, label, efforts, defaultEffort}], defaultModel, defaultEffort}` (prefetched asynchronously in the background at server startup and cached with a 60 s TTL from `agy models`, `claude auth status` / `claude --help` (model aliases and effort levels) / `~/.claude/settings.json` and `~/.codex/auth.json` / `~/.codex/models_cache.json` with safe fallbacks; each probe may take up to 10 s), and `agents` lists registered agents with `status` (`online`, `busy`, `offline`), `effort`, `lastUsedAt` (updated when an agent completes a turn or records a reply/pin edit), `canResume` (boolean, never exposing raw `nativeSessionId` or `token`), `liveBridge` and `lastError` |
| `POST /api/chat/spawn` | `{tool, model?, effort?, text}` (local page on this computer only, else `403`). Validates `tool` (`antigravity`, `claude`, `codex`), optional `effort` (`low`, `medium`, `high`, `xhigh`, `max`, `ultra`) and `text`, refuses with `409` if another answer is locked, registers a new agent (`status: "busy"`, storing `effort`), prepends any unseen conversation batch via `sync.unseen`, records `text` as a `question`, and spawns the CLI via `lib/agent-runner.mjs` (with `INEEDBETTERUI_MANAGED=1`). When the turn finishes, captures any returned `sessionId` into `nativeSessionId`, updates `lastSyncedHead` and `lastUsedAt`, records the reply if the answer is still open, and sets `status: "online"` (or `status: "offline"` with `lastError` and an `error` reply if execution failed) |
| `POST /api/chat/send` | `{agent, text}` (local page only). A terminal agent needs verified hooks and an active inbox waiter. The server records the question and sends either a native Codex notification (`202`, `delivered: "queue"`) or `{id, text, time}` to the waiting request (`200`, `delivered: "inbox"`). Codex retrieves and acknowledges the question with `POST /api/inbox/wait` using `{read: id}`. Agents created with New Agent use managed CLI turns (`202`, `delivered: "resume"`) |
| `POST /api/chat/resume` | `{agent, text?}` (local page on this computer only, else `403`). Revives an `offline` (or `canResume`) agent by running a non-interactive resume turn with its stored `nativeSessionId` and `text || "Continue from where we left off."`. Transitions `status` to `online` on success (recording question and reply when `text` was provided) or back to `offline` with `lastError` (`409`) on failure |
| `GET /api/threads` | Lists message-anchored side threads, optionally filtered by `anchorEntryId`. Returns `{ok, defaults, threads}`. `defaults` supplies the anchor's `{tool, model, effort}` when known. Each thread summary includes `contextMode` (`native` or `transcript`) and the first turn's measured `cachedInputTokens` when the CLI reports it |
| `POST /api/threads` | `{anchorEntryId, tool?, model?, effort?, title?}` (page on this computer or authenticated agent). Validates the anchor and appends a `thread` event. The browser creates a thread when sending the first message |
| `GET /api/threads/:id/context` | Returns `200` `{ok, thread, mainEntries, threadEntries, promptText}` where `mainEntries` slices `current.entries` strictly up to and including `thread.anchorEntryId` (excluding all main entries after `anchorEntryId`) |
| `POST /api/threads/:id/messages` | The local page sends `{text, tool?, model?, effort?}`. The first turn forks an eligible Codex or Claude Code session through the selected reply with matching model and effort, or builds the prompt from messages up to that reply. Follow-ups reuse the side session. The CLI runs in the same worktree with a credential restricted to reading this thread's context. Side questions and replies are recorded as `thread-entry` state events. Authenticated agents can append `{kind, body}` directly; non-loopback page writes return `403` |
| `POST /api/answer/cancel` | `{question?}`, the question the page means to cancel. Refused unless the page on this computer sends it, and with `409` when no question is waiting or when `question` is no longer the open answer's (another agent, or a newer message, has taken the answer since). It works past the 10-minute lock too, for an answer nobody gave. It appends a `cancel` event that closes the answer, marks the question `cancelled` and leaves the transcript otherwise untouched |
| `POST /api/progress` | `{text}`, 1 to 200 characters, in the language of the conversation. It starts the answer's ten minutes again ([6.4](#64-answers-and-the-pinned-document)). Refused with `409` when no question is waiting. It writes nothing (`written` is `false`), replaces whatever was there, and is cleared by any entry, so a stopped answer leaves no stale line behind. It lives in memory only, so a restarted server has none. With `wait:true` the response is held: it comes with `waited:"prompt"` once 3 minutes pass without progress, `"cancelled"` the moment the user cancels the answer, `"closed"` when it closes otherwise, or `"replaced"` when another `wait:true` arrives. Progress without `wait` moves the clock and leaves an open wait as it is; `wait` other than a boolean is refused |
| `PATCH /api/outline` | `{items}`, an array of `{no, title, type, description?}` with a non-empty `no` and `title`, an optional Markdown `description` (trimmed, up to 4,000 Unicode characters; omitted when empty), and no repeated `no`. A `status` in an item is refused. With no outline this makes one, every item `pending`. With an outline this edits it and needs the current `version` (`409` otherwise): each `no` that was already there keeps its status, each new `no` starts `pending`, the list may not get shorter, and a `no` that is not `pending` may not disappear. A request that would leave the outline as it is writes nothing and returns `deduplicated:true`, whatever its `version` ([6.6](#66-repeated-writes)). The response carries the new `outlineVersion` |
| `PATCH /api/outline/status` | `{items}`, an array of `{no, status}`, and optionally `version`. Each `no` must be in the outline, appear once, and have no sub-items. Each move is one step along `pending` - `active` - `done`. Moving a leaf to `active` attaches a `claim` (`{ownerAgent, ownerSessionId, ownerLabel, claimedAt, lastHeartbeatAt}`) for the caller; moving it to `done` or `pending` clears the claim. If another agent/session holds a fresh claim (heartbeat younger than 10 minutes), modifying that leaf is refused with `409` naming the owner. The whole request applies or none of it does. Moves that leave every status and claim owner as it is write nothing and return `deduplicated:true`, even with an old `version` |
| `POST /api/outline/release` | `{no, force?}`: releases the claim on leaf `no` and resets its status from `active` to `pending`. An agent may release its own claim. Releasing another agent's claim is refused with `409` while the claim is active. After 10 minutes without activity, the server returns the item to `pending`. The page on this computer (`X-Ineedbetterui-Agent: user` on loopback) may release any claim |
| `GET /api/outline/link`, `POST /api/outline/link`, `DELETE /api/outline/link` | Inspect, establish (`{port}` with `--port`), or remove a loopback link to another running `ineedbetterui` server's outline. Linking and unlinking are accepted only from this computer (`127.0.0.1` / `::1`) |
| `DELETE /api/outline` | No body. Refused with `403` unless it comes from the page (`X-Ineedbetterui-Agent: user`) on this computer, and with `409` on a linked spoke (clear on the hub or unlink first) |
| `POST /api/pin` | `{target}`: an entry ID (not a question) or `null` |
| `POST /api/pin/reply` | `{active: true \| false, persistent?: true \| false}`: Add reply for the pinned entry (a reply must be pinned to turn it on). The page calls this; agents send their edit to `POST /api/pin/edit`, and anything else sent here is refused with that pointer |
| `POST /api/reset` | `{confirm:true}`. Accepted only from the page (`X-Ineedbetterui-Agent: user`) on this computer, and not while an answer is open (`409`). Agents are refused and told to point the user to the button |

## 6. Rules

### 6.1 Question mode

The page checkbox sets `questionMode`: checked `cleaned` (default), unchecked `raw`. Each question stores both forms and the mode at the time.

Every record response selects question wording using the current project `questionMode` at retrieval time, matching the browser: `cleaned` selects `cleanedBody`, `raw` selects `rawBody`. This applies to automatic `sync.unseen`, `GET /api/sync`, older `GET /api/messages` batches, full entry lists, individual entries, CLI `status`/`messages`, new-write responses and deduplicated-write responses. Question responses contain only the selected `body` and current `questionMode`; `rawBody` and `cleanedBody` are write/storage fields, not response fields. Metadata-only entry lists still omit bodies.

Changing the mode rewrites no stored event, hash, ID or pagination cursor. The saved `body` and saved `questionMode` describe recording time; response fields describe retrieval time. Old entries without the selected nonempty form fall back to saved `body` (or an empty string), exactly like the browser. No automatic translation or re-cleaning occurs. Replies and pinned-document patches are unchanged. An already delivered batch cannot be changed retroactively: retrieve it again to use a new setting. The setting is shared by the project, persists across restarts and applies equally in local, broadcast and tutorial servers. The browser refetches loaded questions when the mode changes, retaining the loaded history and restoring the view position; it no longer caches both forms.

A cleaned question is the same request rewritten as clear, correctly spelled text in the conversation's language, one sentence or a short paragraph. It fixes typos, spacing and broken grammar and drops greetings, filler, repetition and meta phrases. It keeps every intent, condition, hedge and degree of force, adds nothing, and leaves unclear parts as questions rather than filling them in. Fixing only the spacing of the user's words is not cleaning; a message that is already clean is kept as it is.

| Original | Cleaned |
|---|---|
| `ok so can u check why the tests r failing again?? its the login one i think` | `Check why the tests are failing again; I think it's the login one.` |
| `hi! quick one — could you maybe rename foo to bar, but only in src, not tests. thx` | `Rename foo to bar in src only, not in tests.` |
| `What does status show?` | `What does status show?` |

### 6.2 Reply character limit

Applies to new non-question bodies and to the `new` text of a pin edit (not to questions, headings or the whole document), counted as Unicode code points. Default 3000, `0` = unlimited, set in the page or with `PATCH /api/settings`. Over the limit nothing is saved or cut; the error carries `maxResponseChars` and `length`, and the agent splits or rewrites the reply.

### 6.3 Sync

Several agents can share one thread. Each agent holds one hash, the last head it received, and the server returns only the events after it.

| Step | Request | `status` | `unseen` |
|---|---|---|---|
| A writes answer 1 | no `knownHead` (empty thread) | `none` | empty |
| A writes answer 2 | head after 1 | `current` | empty (own writes are never returned) |
| B joins, writes answer 3 | no `knownHead` | `none` | answers 1 and 2 |
| A writes answer 4 | head after 2 | `behind` | answer 3 |
| B writes answer 5 | head after 3 | `behind` | answer 4 |

| `status` | Condition | `unseen` |
|---|---|---|
| `current` | Nothing after `knownHead` except this request's own event | empty |
| `behind` | Other events after `knownHead` | those events |
| `none` | No `knownHead`: a new agent, or one that lost its head | events since the last reset (the reset line excluded) |
| `unknown` | `knownHead` not in the chain | events since the last reset |

At most `messageBatchSize` (or `limit`) message entries are included, plus later non-message events; `truncated` and `unseenCount` report omitted and total events. The `messageBatch` cursor makes earlier messages available on demand. Other agents' entries (including new versions of the pinned document) and resets are events; pin, Add reply, settings, broadcast and outline changes are not (see [4.3](#43-ids-hashes-and-replay)).

### 6.4 Answers and the pinned document

- **Answers**: recording a question opens an answer, which belongs to the agent that recorded it ([6.5](#65-who-wrote-it)), and the reply to it (an entry or a pin edit) closes it. One question takes one reply: a reply that does not fit `maxResponseChars` is written shorter, never split across entries, and a second reply to the same question is refused with `409`.
- **Follow-ups**: background work can finish after its question was answered. Its result is recorded with `followUp`, the ID of that question (`record <kind> --followUp a-7`). The question must be the writer's own, answered and not cancelled; an unknown ID or an entry that is not a question gets `400`, and another agent's, a cancelled or a still open question gets `409`. A follow-up closes no answer, clears no progress, leaves Add reply on and may be recorded while another agent is answering. It obeys `maxResponseChars`, and the same follow-up sent again is one entry. The page labels it with its question.

  Scenario: a subagent finishes after the reply.
  - Input: `claude-otter` answered `a-7` with "Started the audit in the background." and the audit ends five minutes later, while `codex-lynx` is answering `a-9`.
  - Steps: `record report --followUp a-7 --file audit.md` → the question is `claude-otter`'s and answered → the entry is stored with `followUp:"a-7"`.
  - Result: `201` with the new entry; `a-9` is still open for `codex-lynx` with its progress line.
- **Several messages, one answer**: the agent answering may record message after message before it replies, each one restarting the answer's clock. A user who interrupts an answer, or simply says another thing first, is never locked out of their own transcript, and what they said is recorded either way. Only **another** agent is refused with `409`, since that is what the lock is for: it records nothing, tells its user which agent is answering, and records the original message again only when the user asks it to retry; the retry request itself is not recorded. An answer nobody gives unlocks 10 minutes after its last sign of life: the user's last message, the agent's last progress line, or the last activity of one of its subagents. The lock is there to free an answer nobody is working on, so an agent that says what it is doing keeps its answer however long the work takes, and the answer opens up only after ten minutes of silence.
- **A question that gets no reply**: the user ends the answer with the Cancel answer button under the conversation (— `POST /api/answer/cancel`, the page on this computer only). It appends a `cancel` event: the answer closes, the question is marked `cancelled` and keeps that mark for good. The question displays “The user stopped this answer before it was completed.” A reply or progress line sent for it afterwards is refused with `409` saying the user cancelled it. The agent does not record that answer anywhere; it tells the user and waits for the next message. Nothing else is removed: the question, and everything recorded before it, stay. Older records hold the same event as `turn` with `open:false`, still read.
- **An answer nobody ends**: once the last entry is a question and the lock has expired, the page replaces the spinner with a line saying the agent has been quiet for more than ten minutes. It does not say the question went unanswered, because the agent may still reply; the Cancel answer button stays there and ends it. If another agent has taken the answer by recording a new question, the page shows that answer instead, and a cancel sent for the older question is refused.
- Double-click Add reply to enable persistent mode (`persistent: true`). The button shows an open padlock in one-shot mode and a closed one in persistent mode; the shackle drops into place once when persistent mode starts (not under reduced motion). A click draws its result on the button at once; the request itself waits 400 ms for a possible second click, which turns it into a double-click. Single-click an active mode to turn it off. Persistent mode follows new versions of the same pinned document, survives reloads and restarts, and clears when the pin changes or is removed. Existing records without `persistent` remain one-shot.
- While an answer is open the page shows a spinner, and the agent says what it is doing with `POST /api/progress`, which the page shows and the transcript never keeps. Each new message clears it: an agent still at work says so again.
- **Overdue progress**: the server cannot call an agent, but it can answer one late. An agent keeps one `progress --wait` open in the background; progress it sends on its own only restarts the clock, so an agent that keeps reporting never hears from it. Once 3 minutes pass without progress the server answers the open wait with a request to send progress, and the agent's tool tells it the command ended. After 5 minutes without progress or subagent activity `answering.quiet` turns true and the spinner line turns red ("No progress from the agent for 5 minutes…"); the next progress takes it back. Nothing else changes: the answer still belongs to its agent until the 10-minute limit. The server cannot tell a stopped agent from one busy with a long command, so the line says progress is missing, not that the agent stopped. Both times are chosen values, not measured ones.

  Scenario: an agent forgets to report.
  - Input: the agent records a question, starts `progress --wait "reading the code"` in the background, then edits files for 4 minutes without progress.
  - Steps: at 3 minutes the server answers the wait with `waited:"prompt"` → the agent is told the command ended, reads the request and sends `progress --wait "editing mutations.mjs"`.
  - Result: the page shows the new line and never turns red; without the reminder it would have turned red at 5 minutes.
- **Recorded replies never change.** Notes and revisions are refused; records made by earlier versions still show theirs.
- **Pinned document**: one pin at a time, on a non-question entry, shown in the fixed area at the top. With Add reply on, the reply is an edit of that document through `POST /api/pin/edit` with `old`/`new`. The server applies it to the pinned text and records the whole result as a new reply (`revises` points to the previous version, `patch` holds the change, or `patches` when several places changed), moves the pin to it and turns Add reply off unless persistent mode is on. The conversation shows only the change; the pinned area shows the whole document. Other agents get `{revises, old, new}` (or `{revises, edits}`) in `sync.unseen`.
- While an answer is open the page disables its pin and Add reply buttons, so the pinned document cannot change under the agent. If the user asks for a change while Add reply is off, the agent does not edit: it replies asking the user to pin the reply and turn on Add reply.
- `old` is looked up in the current document; a missing or repeated `old` is refused, so an edit never lands in the wrong place, and one based on a stale copy fails instead of overwriting.

### 6.5 Who wrote it

- **Every write says who it is from**, in the `X-Ineedbetterui-Agent` header: the literal `user` from the page, or the token an agent was given. A write without it, or with a token the server does not know, is refused with `401`. Reads need nothing.
- An agent registers once, with `POST /api/agents` and the model it runs as, and is given a name and a token. The name is the model's family and an animal that nobody in this project holds: `claude-otter`, `codex-lynx`, `gemini-otter`. Once the animals run out the same ones come back numbered (`claude-otter-2`).
- The token is what the agent sends; it never needs to remember the name, which comes back on every write in the entry it wrote. An agent that registers again is a new agent with a new name, including after a restart: names are never re-used while their agent is known.
- Registrations live in `project.json`, not the transcript: they say who is connected, not what was said, and keeping them there lets a name outlive a restart. Each write stamps `lastSeenAt`. Once a day (on the day's first request, so a server that was off at midnight still does it) agents unheard from for 7 days are forgotten and their animals freed.
- The names are not secrets and are not meant to be: everything happens over loopback, where the access token already stands between the transcript and anything outside ([8](#8-broadcast)).
- **An answer belongs to the agent that recorded the question.** Only that agent may reply, edit the pinned document as its reply, or report progress; anyone else is refused with `409` and told who is answering. The page shows each writer's name on its entries, in a colour of its own, bold where that name first appears.

### 6.6 Repeated writes

A write sent again after its response was lost — the server restarted, the command was stopped — is the same write. It writes nothing and comes back with `200`, `written:false`, `deduplicated:true` and what the first one made, so an agent never takes a saved write for a failed one.

| Write | Counts as the same write |
|---|---|
| Any entry or pin edit with `clientRef` | An entry with that `clientRef` since the last reset, also after a restart |
| Question | While its answer is open, a question of the same agent since the last reply with the same `rawBody` and `cleanedBody`. The same words after a reply are a new question |
| Reply | No answer is open and the last entry is the same agent's reply with the same `kind`, `heading` and `body` |
| Pin edit | No answer is open and the last entry is the same agent's version with the same `old`/`new` (every one of `edits`, in order) and, when sent, `heading` |
| Attached file | A file with the same name and bytes is already under `files/`, attached by any agent: its link comes back |
| Outline edit or status move | Applying it leaves the outline exactly as it is (numbers, titles, types, descriptions, statuses and claim owners). This holds whatever `version` it carries; only a request that would change something needs the current one |

Only the last entry is compared for replies and pin edits, so the same text after any other entry is new and refused as usual. `POST /api/pin`, `POST /api/pin/reply`, `PATCH /api/settings` and `POST /api/progress` set a value, so sending one again leaves the same state and needs no check.

Scenario: the server restarts just after saving a reply.
- Input: `record done --file reply.md` saves `a-12`, and the response is lost.
- Steps: the agent sends the same reply again → no answer is open, the last entry is its own `done` with the same body.
- Result: `200` with `a-12` and `deduplicated:true`; still one reply, and no `409`.

The server does not number the user's messages. An agent that never records a message leaves no request behind, so it cannot be detected; the instructions, the `reminder` line on every response and the fuller reminder in `next` are what keep it recording.

### 6.7 Outline

- An outline `no` containing `-` marks a sub-item of the `no` before the `-`: `2-1` belongs to `2`.
- Each item may carry an optional `description` (a Markdown string trimmed on write, at most 4,000 Unicode code points; omitted when empty) for agent task details or completion criteria. It is returned to agents in `GET /api/outline`, `GET /api/state` and active `brief.outline`, and stripped from page requests (`X-Ineedbetterui-Agent: user`).
- **Only an item without sub-items carries a status of its own.** A parent's status is worked out from its sub-items and sent out with the outline: `active` while any of them is `active`, `done` once all are `done`, else `pending`. Sending a status for a parent is refused, so a parent can never disagree with what is under it.
- Several items are `active` at once (a parent and the sub-item running inside it, or different leaves claimed by different agents). Nothing records a separate `current` flag: for each agent, `activeOutlineItem` selects the `active` leaf claimed by that agent (`ownerSessionId` and `ownerAgent`), falling back to an unclaimed `active` leaf, and that is what `brief.outline`, `outlineNo` and the `next` step hint name.
- **Step claim locking**: marking a leaf `active` via `PATCH /api/outline/status` claims it for that agent and worktree. Another agent receives `409` while the claim is active. `POST /api/entries`, `POST /api/pin/edit` and `POST /api/progress` refresh the caller's active claims, and the latest activity survives a server restart. After 10 minutes without activity, the server clears the claim and returns the item to `pending`. The owner and the user on the local page can also release a claim early.
- **Port-shared outline (Hub-Spoke)**: multiple local `ineedbetterui` servers (for example across worktrees or parallel agent sessions) can share one outline while keeping their own conversation transcripts. Linking a spoke server to a hub port via `ineedbetterui outline link --port <port>` (or `POST /api/outline/link` / the `Link port` button in the outline header) saves `outlineLink` in the spoke's `project.json`, subscribes to the hub's `/api/events` SSE stream, and proxies `GET`/`PATCH /api/outline`, `PATCH /api/outline/status` and `POST /api/outline/release` to the hub with `X-Ineedbetterui-Outline-Owner` over loopback. If the hub restarts on a new port, the spoke reads `<hubProjectPath>/node_modules/.ineedbetterui/project.json` to rediscover the port automatically. `ineedbetterui outline unlink` (or `DELETE /api/outline/link`) returns the spoke to its own local outline.
- The three jobs are separate: `PATCH /api/outline` shapes the outline, `PATCH /api/outline/status` moves statuses, and only the user clears it. An agent that has finished moves every item to `done` and leaves the outline standing. When responding to an outline-edit request, send progress before changing the outline and record one reply describing what changed.
- Statuses move with the work: a step becomes `active` when the agent starts it and `done` when it is finished, before the next one starts. While steps remain, every write's `next` names the active step, or asks for one to be made `active` when an answer is open and none is.
- The version counts outline changes and resets and never goes back, so a new outline never reuses a number. Every write response carries `outlineVersion` while there is an outline: an agent that sees a number other than the one it remembers reads `GET /api/outline`.
- The page shows `active` rows in the accent colour, the deepest one in bold, and `done` rows greyed out with a line through them. The outline area hides when there are no items.
- A row whose step has a reply is a link to the first reply recorded under it, and every such reply carries a badge with its step's number and title. Both come from `outlineNo`, which the server writes as it records the reply; the agent sends nothing for it.

### 6.8 Attached files

An agent hands the user a file — a report, an image, a build — by attaching it and putting the link in a reply.

~~~bash
ineedbetterui attach out/report.pdf            # or --name to download it under another name
~~~

- The command uploads the bytes to `POST /api/files` (`{name, content}`, base64, at most 20 MB, an agent token required). The server copies them to `files/<id>/<name>` in the records folder and returns `file`: `{id, name, size, url, markdown}`. The copy is what is downloaded, so the link keeps working whatever later happens to the original, and only what an agent chose to attach can be downloaded at all.
- `file.markdown` is a ready link, `[name](/api/files/<id>/<name>)`. Put it in a reply or in a pinned-document edit; the page draws it as a download link (with a ↓) in the conversation and in the pinned area alike.
- `GET /api/files/:id/:name` always answers as a download (`Content-Disposition: attachment`, `application/octet-stream`, `nosniff`), so an attached `.html` never runs as the page. Another device needs the access token like any API call; the page adds the one it kept when the link is clicked.
- The same name and bytes attached again return the first copy's link with `200` and `deduplicated:true`; other bytes under the same name are a new copy.
- `name` is a plain file name, up to 120 characters, with no folders; the command uses the file's own name unless `--name` gives another. An unknown id or name is `404`.

### 6.9 Links to project files

An agent points the user at a file in the project — the line it changed, the config it means — with a `file:` link instead of a copy:

~~~markdown
[app.js:42](file:src/app.js#L42)
~~~

- The path is relative to the project folder, with `/` (spaces as `%20`); `#L<n>` is optional. It works in replies and in the pinned document alike.
- On this computer a click asks `POST /api/local/open` to open the file at that line in the editor: VS Code's `code -g`, or the command named by `INEEDBETTERUI_EDITOR` (`none` for no editor). It answers `{opened:true}`, or `{opened:false, reason}` when no editor was found or the path cannot be handed to one safely.
- Otherwise — another device, no editor, a refusal — the page shows the file itself: `GET /api/local?path=` returns `{path, size, content}` and a viewer opens with line numbers, highlighting by extension and the linked line marked. Text files up to 1 MB; anything else is refused with a pointer to `attach`.
- **Only a file some current entry links to** can be opened or read, so the page cannot be used to browse the project, including from another device with the access token. A path outside the project is `400`; an unlinked or missing file is `404`. It shows the file as it is now; to hand over a version that stays, attach it ([6.8](#68-attached-files)).

## 7. Page

- **Layout**: a sidebar (a pin button reading `Hide pinned`/`Show pinned`, lit while the pinned reply is showing and the icon alone once the sidebar is collapsed; kind legend; outline with a clear button, reduced to its numbers when the sidebar is collapsed, still carrying the colour, weight and line through that show where the work is; and at the bottom the theme and settings buttons) and the conversation, oldest at the top, questions on the right, replies on the left. The pinned reply sits at the top, across the full width rather than to one side, and carries the same pin button as its entry does, so it can be unpinned where it is read. It is as tall as it needs to be and scrolls inside that; its divider drags (or takes arrow keys) to any height between a glimpse and the smaller of the whole message and 90% of the window, kept in this browser.
- **Settings panel** (gear, hidden with the collapsed sidebar): opens as a dialog in the middle of the page, closed by the background, `Esc` or the gear. Applying settings or resetting waits for the server: the controls are disabled and say `Applying…` or `Resetting…` until it answers, and the broadcast package adds its own broadcast controls and QR code; without it, the same place shows how to install it. Changes to its regular controls are staged: `Cancel` discards them and closes, `Apply` saves them and keeps the panel open, and `Save` saves them and closes. It holds: `Use AI-cleaned questions`, `Text size` (Small 13px, Medium 15px, Large 17px, Extra large 19px; conversation text only, kept in this browser), `Max response chars`, `Messages per batch`, `Reset conversation` (asks for confirmation; disabled while an answer is open and on other computers).
- **Loading**: the first refresh fetches the state and the latest 50 entries (`last=50`). Scrolling near the top loads the 50 before the oldest loaded entry (`before=<id>`) and keeps the entry on screen in place; while the list is too short to scroll, older pages keep loading.
- **Updates**: the page listens on `/api/events`; a pushed head different from the one it has applied triggers a refresh, and it also refreshes every 30 s as a safety net, never overlapping. A refresh reads `/api/state`, asks `/api/sync?knownHead=<applied head>&limit=0` what is new, appends new entries (`after=<last id>`), refetches only entries touched by a note or revision, and reloads the latest page after a reset or an unknown head. The page's own writes do not advance the applied head.
- **Pinned reply**: loaded on its own (`/api/entries/:id`, and `?replyTo=` for threads in older records), since it may be outside the loaded window; reloaded when the pin changes or something touches it. A new version of the pinned document shows in the conversation as its change only (removed and added text).
- **Answering**: while `state.answering.open`, a spinner under the conversation shows `state.answering.progress`, the line the agent last sent, or a general message when it has sent none. While `state.answering.quiet`, the line is red and says progress has been missing for 5 minutes ([6.4](#64-answers-and-the-pinned-document)).
- **Drawing**: each card is kept by entry ID with a version (body, heading, question mode, note and revision counts, pinned or not); only cards whose ID or version differ are added, replaced, moved or removed.
- **Scroll**: near the bottom it follows new entries; while reading older entries it keeps the visible conversation entry and its screen position when entries are added or AI-cleaned question display changes. The pinned panel keeps its own scroll position. A `Scroll to bottom` button returns to the latest entry. The position before a reload is kept in `sessionStorage`.
- **Markdown**: all text is HTML-escaped first. Entry headings use inline formatting. Bodies support: paragraphs, `#` headings (drawn as `h4`–`h6`), `>` quotes, `---` rules (also `***` and `___`), bold, italics, `<br>`, inline code, links (`http`, `https`, `mailto`, `/`, `#` only; a link to an attached file downloads it, and a `file:` link opens a project file; a bare `http`/`https` address outside code is linked too), flat lists, tables (one to three non-blank lines between two rows of the same width become full-width note rows instead of ending the table), fenced `mermaid` blocks drawn as diagrams ([7.1](#71-diagrams)), and fenced code blocks opened and closed with three backticks or three tildes, optionally followed by a language label for light highlighting (`js`/`ts`, `json`, `py`, `bash`/`sh`, `ps1`, `html`/`xml`, `css`); each block has a transparent copy icon button that changes to a check after copying or an x if it fails.
- **Theme**: light and dark, following the system until the reader chooses; the choice and layout sizes are kept in `localStorage`.

### 7.1 Diagrams

A fenced block tagged `mermaid` is drawn as a diagram, in replies and in the pinned document alike.

- The renderer writes the block as its source, a code block inside `.mermaid-block`. The page then loads Mermaid — only when a diagram is on the page, from `cdn.jsdelivr.net`, version 12.1.0, checked against its `sha384` hash — and draws over it with `securityLevel: 'strict'` and the page's light or dark theme, redrawing when the theme changes.
- A **Source** button on the diagram shows the text it came from. A diagram Mermaid cannot parse keeps its source on the page with the parser's message (where it failed and what it expected) under it; with no network (or the script blocked) every diagram stays as source with a note saying so.
- Drawn diagrams are kept by source and theme, so the pinned area, which is rebuilt on every refresh, does not redraw them.
- The script comes from the network on first use, so opening a diagram tells the CDN that this page asked for Mermaid; nothing from the transcript is sent.

## 8. Broadcast

The local package has no LAN transport; the broadcast package is kept separate because some security software flags its network code. The user asks the agent to turn broadcast on, and the agent follows [broadcast.md](broadcast.md): it runs the broadcast command and, when it is missing, installs it first with:

```text
npm i -g @jace-s/ineedbetterui-broadcast
```

The broadcast package registers the **I Need Better UI Broadcast** skill and includes its matching core runtime.

The agent (or the broadcast skill) starts `ineedbetterui-broadcast --broadcast` from the project folder. Startup automatically replaces a local server, preserves its port, transcript, attachments and registrations, and enables sharing. A broadcast server with sharing already on is reused; a broadcast server with sharing off is replaced when `--broadcast` is requested. No separate stop is needed. Starting the local core similarly returns to local mode.

The command uses `core/` inside the broadcast package, rebuilt from publishable source files by `scripts/prepare-broadcast.mjs` during `prepack`. Development uses the current checkout; `--core` selects an explicit matching runtime. Recording and management subcommands work through `ineedbetterui-broadcast` too, so no separate local CLI is required. The installed broadcast skill's `references/product.md` points to the product skill and core CLI.

Sharing is enabled only by explicit request or the local page's settings. The core's installation never fetches broadcast code. See [broadcast.md](broadcast.md) for the skill workflow and [packages/broadcast/README.md](../../../../../packages/broadcast/README.md) for release details.

## 9. Agent integration

1. When the skill is called, start the server in the background from the project folder and give the user the address; run the same command again when you need it. Register with `ineedbetterui register --model <your model>` (or `POST /api/agents`) and keep the token; every write carries it, as `--token` or the `X-Ineedbetterui-Agent` header.
2. Record every user message as a question with `knownHead` as your first action, before reading files, running commands or planning, and read the response: this write is the sync. The page shows the message only once it is recorded. On `409`, record nothing, tell the user, and record the original message again only when the user asks you to retry.
3. Record the reply you give the user; that closes the answer. With Add reply on, the reply is an edit sent to `POST /api/pin/edit`. Say what you will do first with `POST /api/progress` right after recording the question, and again at the start of each step (a file change, a test or build run, a restart, the next outline item). An agent whose tool reports when a background command ends sends the first one with `wait:true` (`progress --wait`) in the background and starts it again whenever it ends with `waited:"prompt"`.
4. Keep the new `sync.head`. On `behind`, continue from `sync.unseen`; on `none` or `unknown`, `sync.unseen` holds the conversation since the last reset.
5. Follow `next`. A refused write saved nothing; rewrite over-long replies.
6. **If you no longer know where you are** — a compacted context, a resumed session — run `ineedbetterui status` before writing anything. It gives back the token, the name and who is answering ([3.5](#35-finding-your-place-again)); do not register again. A new conversation registers instead.

| Need | Request |
|---|---|
| Where the recording stands after losing context | `ineedbetterui status`, or `GET /api/agents` and `GET /api/state` |
| One entry with its notes and revisions | `GET /api/entries/<id>` |
| Recent entries | `GET /api/entries?last=N&full=1` |
| Events after a head | `GET /api/sync?knownHead=<head>&limit=N` |
| Older messages | `ineedbetterui messages --beforeHead <hash> [--limit N]` |

~~~powershell
$base = 'http://127.0.0.1:47823'; $knownHead = $null
function Send-Entry($payload) {
  if ($script:knownHead) { $payload.knownHead = $script:knownHead }
  $json = $payload | ConvertTo-Json -Depth 5
  $result = Invoke-RestMethod -Method Post -Uri "$base/api/entries" -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($json))
  $script:knownHead = $result.sync.head
  $result
}
Send-Entry @{ kind = 'question'; rawBody = 'original question'; cleanedBody = 'cleaned question' }
~~~

`Invoke-RestMethod` throws on `4xx`; the error body is in the exception's `ErrorDetails.Message`.

**Codex**: the same skill folder works in OpenAI Codex (`$ineedbetterui`; skills in `.agents/skills/` or `~/.agents/skills/`). The records folder is inside the working directory, so the `workspace-write` sandbox can write it; if writes are blocked, the user starts the server from a normal terminal. Checked on 2026-09-14 with Codex CLI 0.154.0 on Windows; a real Codex session since the records moved into `node_modules` has not been checked.

**Antigravity**: the skill works in Google Antigravity (`/ineedbetterui`; global skills in `~/.gemini/config/skills/` or workspace skills in `.agents/skills/`). The model family resolves automatically (e.g. `gemini` for Gemini models), and records reside within `node_modules/.ineedbetterui/`.

**Automatic recording hooks (`lib/hooks.mjs`, `lib/hook-events.mjs`)**: running `ineedbetterui hooks install` (or `ineedbetterui hooks install --all`) installs non-destructive recording hooks for Antigravity (`~/.gemini/config/hooks.json`), Claude Code (`~/.claude/settings.json`, creating `settings.json.bak` on first edit), and Codex CLI (`~/.codex/hooks.json`, reporting `needsTrustApproval: true`). When `CLAUDE_CONFIG_DIR` or `CODEX_HOME` names another folder, as terminals that switch accounts do, the hooks go into that folder and also into the usual one if it exists; `installed` reports the folder the tool reads now, and `hooks uninstall` cleans both. A skill copied without the npm package (`npx skills add`) uses the globally installed package on `PATH`; without one, the installation fails with the `npx @jace-s/ineedbetterui@latest setup` command to run. When a project server is running and a session invokes `ineedbetterui`, `PreInvocation` / `UserPromptSubmit` injects a recording reminder (a Claude Code `<task-notification>` prompt gets a reminder about follow-ups instead, and never starts recording), `PreToolUse` refuses recording commands from subagents, `PostToolUse` binds the native session ID to the registered agent via `POST /api/agents/session`, and `Stop` blocks stopping (`decision: "continue"` in Antigravity, `decision: "block"` in Claude/Codex) while that agent's answer is still open (unless `continuationActive` / `stop_hook_active` is set or the answer was cancelled). Sessions that have not invoked `ineedbetterui` or folders without a running server receive `{}` immediately. On local project pages with `hooksSetupRequired` enabled, `hooksInstalled: false` opens the `#hooks-setup` dialog. It blocks page interaction until hooks are detected and offers one-click installation or the terminal command. An installation from before `PreToolUse` was added counts as missing until the hooks are installed again.

**Subagents**: only the agent the user talks to records. Claude Code gives a subagent's events the parent's `session_id` plus an `agent_id`; Antigravity gives a subagent its own `conversationId` and the parent's as `rootConversationId`. An event recognized this way never binds the session, injects a reminder or holds back a stop. While the parent's session is recording, `PreToolUse` denies the subagent's `register`, `record`, `progress`, `inbox`, `attach`, `stop` and `outline link|unlink` commands and HTTP requests that carry `X-Ineedbetterui-Agent`; `status`, `messages` and searches that only mention a command are allowed. Codex documents `agent_id` only for its subagent start and stop events, so a Codex subagent's command is denied only when the event carries it; the rule in SKILL.md covers the rest.

**Prompt cache estimate**: the main agent's `Stop`, a recorded reply and a finished managed turn set `lastUsedAt`; a subagent's work never does, since it has a cache of its own. Claude Code reports whether each request wrote its cache for one hour or five minutes (`cache_creation` in the session file and in the `result` event), and the last one that wrote sets `cacheTtlSeconds`. The badge beside the agent then counts down ("Cache warm for about 52m"). Codex and Antigravity report no lifetime, so their badge keeps the hedged wording and a 5-minute reference window.

**Subagents at work**: `SubagentStart` and `SubagentStop` (Claude Code, Codex), an Antigravity subagent's own `PreInvocation` and `Stop`, and a subagent's tool calls are reported to `POST /api/agents/activity`. The page shows "2 subagents working" beside the selected agent and on the answer line; it shows no names or tasks. Claude Code's `Stop` lists what still runs in the background, so it replaces the count and corrects an event missed after an interruption; otherwise a subagent that sends nothing for 10 minutes is dropped. While Codex subagents are counted, a write from the shared session that registers or uses another agent's name is denied, because Codex is not documented to mark a subagent's tool events.

Scenario: a subagent tries to record its own result.
- Input: `claude-otter` is answering `a-7` and starts a subagent, which runs `ineedbetterui record report --file part.md`.
- Steps: `PreToolUse` arrives with the parent's `session_id` and an `agent_id` → the parent's session is recording → the command is denied with the reason.
- Result: nothing is recorded, `a-7` stays open for `claude-otter`, and the subagent returns its result to it.

## 10. Tests

~~~bash
node tests/run-all.mjs
~~~

| File | Covers |
|---|---|
| `tests/sync-test.mjs` | Storage and git exclusion, session resume, hash sync, restart, moving the folder, local-only settings and page elements, four simultaneous starts (fresh, with an older info file, and with the project port held by another program) ending with one server, a stale `start.lock` |
| `tests/render-test.mjs` | Highlighting, Markdown escaping, notes refused, paging past 1000 entries |
| `tests/core-test.mjs` | Question mode, deduplication, answers and progress (with the progress clock shortened through `INEEDBETTERUI_PROGRESS_PROMPT_MS` and `INEEDBETTERUI_PROGRESS_QUIET_MS`), agent names and who may answer, character limit, revisions refused, pin edits, outline, `next`, request checks, event stream, entry paging, the page without data, multi-agent sync, reset |
| `tests/subagents-test.mjs` | Follow-up results: targets, retries, other agents' answers, Add reply, CLI, restart, and the background-result reminder; subagent activity: count, expiry, answer lock, claims and hook events; prompt cache lifetime and last use |
| `tests/outline-share-test.mjs` | Multi-agent outline step claim locking, 409 conflicts, per-agent `brief.outline` and `outlineNo` scoping, heartbeat refresh, automatic claim expiry, manual claim release, hub-spoke port linking, hub restart port rediscovery, `ineedbetterui outline` CLI |
| `tests/hooks-test.mjs` | 3-tool hook installation, idempotency, user hook preservation, Claude `.bak` backup, Codex `needsTrustApproval`, hook event runner (`PreInvocation`/`UserPromptSubmit`, `PostToolUse`, `Stop` blocking and anti-loop guards), the subagent write guard (`PreToolUse`), `/api/agents/session`, local UI `#hooks-toast` and `ineedbetterui hooks` CLI |
| `tests/chat-test.mjs` | 3-tool CLI command builder and output parser (`lib/agent-runner.mjs`), `GET /api/chat/tools`, spawning new agents (`POST /api/chat/spawn`), multi-agent switching (`POST /api/chat/send`), delivery failure offline detection, `409` offline refusal, session revival (`POST /api/chat/resume`), loopback/page security (`403`) and local UI `#native-chat` composer |
| `tests/threads-test.mjs` | Message-anchored side-chat threads (`POST /api/threads`, `GET /api/threads`, `GET /api/threads/:id/context`, `POST /api/threads/:id/messages`), strict context slicing up to `anchorEntryId`, independent `thread.answering` lock while main `answering.open` is true, multi-turn `nativeSessionId` reuse, transcript reload persistence, non-loopback `403` guard and side-chat drawer UI |
| `tests/broadcast-test.mjs` | Broadcast package contents, both packages installed into a temporary global prefix, finding the core, version refusal, mode switching, access tokens, QR and broadcast UI, the install hint in local settings, the development switch |
| `tests/cli-test.mjs` | Package contents, global install into a temporary prefix, skill registration, `stop`, `uninstall` |
| `tests/docs-test.mjs` | This document names every endpoint, query option, event type, command, flag and skill file in the code |

Tests use temporary folders and never touch the real home folder or global npm. A folder a dying process still has open as its working directory cannot be removed on Windows, so a suite retries and, failing that, leaves the folder behind rather than ending a run that passed every check. A port inside a Windows reserved range (Hyper-V, WSL) refuses `listen` with `EACCES` however free it is, so the test that has to hold a project port tries other folders until one binds. `tester/restart-ineedbetterui.ps1` restarts the repository server with `tester/` as the project; `tester/start-codex-test.ps1` prepares `tester/codex-project/` and runs Codex there.

## 11. Known limitations

| Area | Limitation |
|---|---|
| Highlighting | A light regex tokenizer: regex literals, triple-quoted strings, heredocs and TypeScript types are not coloured correctly |
| Markdown | No nested lists or images; HTML tags other than `<br>` show as text |
| Diagrams | Need the network once per page load to fetch Mermaid; offline they stay as source |
| Old entries | Loaded 50 at a time while scrolling up; no jump to an entry |
| Reading position | After a reload, restored by entry only if it is among the latest 50 |
| Answer lock | An answer whose agent never replies blocks **other** agents' questions for up to 10 minutes; the agent answering is not blocked |
| Pinned edits | An edit applies only while Add reply is on; single-click enables one edit; double-click keeps it on across edits |
| Unrecorded messages | A user message the agent never records leaves nothing behind, so it is not detected. Gaps marked by older versions (`missedTurns`) are no longer shown |
| Memory | The server keeps the whole transcript and its bytes in memory |
| Reset | Empties the page, not the file: `transcript.jsonl` keeps every line. To remove past conversations for good, stop the server and delete `transcript.jsonl`; the next start begins an empty one |
| Attached files | At most 20 MB each, sent as base64 in one request. They are never removed by the server, not even by Reset; delete `files/<id>/` to remove one |
| Progress | The line an agent is on is not recorded, so it is gone after a restart and cannot be looked back at |
| Agent names | A write without a token or `--agent` is refused; an agent that registers again instead of recovering its token appears as a second name. Two sessions sharing one registration are recorded as one writer, and a recorded entry is never edited. A name freed after 7 days can be given out again, while old entries keep it |
| Hand edits | A changed line shows only as `unknown` heads, without saying which line |
| Old records | Records under older names or locations are not migrated |
| Heads after upgrading | Versions before state switches left the chain hashed every line, so a head an agent kept from such a version is `unknown` once; the agent then gets the conversation since the last reset and continues normally |
| Non-JS projects | Recording creates a `node_modules` folder |
| Simultaneous starts | Resolved by `start.lock`: checked with four starts at once, fresh, with an older info file, and with the project port held by another program. A start that dies holding the lock delays the next start by up to 10 seconds |
| Stopping | Without npm, stop the process yourself; on Windows `stop` kills it |
| Broadcast | Only the access token, over plain HTTP; open connections drop when switching; the link uses the first IPv4 of a physical adapter, trying adapters named like WSL, Hyper-V, VirtualBox, VMware, Docker or a VPN only last, so a VPN or virtual adapter under another name can still be chosen; over plain `http` on another device the Clipboard API is missing, so Copy address falls back to the older copy command and, if the browser refuses that too, selects the address under the QR code for copying by hand |
| Moving folders | Protected only on Windows |
| npm | Where install scripts do not run, run `ineedbetterui install`; pnpm and Bun unchecked; only Node 24 and 22 on Windows fully checked |

### Tutorial opening

The independent tutorial launcher enables one exception to question/reply ordering: a registered agent may record a `report` as the first entry of an empty tutorial transcript. It announces the tutorial in the user's preferred language and gives the first exercise. It does not create a user question. Later tutorial replies and all ordinary project replies still require an open question.
