# Architecture and development guide

This guide is for people changing the code. It describes how the pieces fit together and which API is used when. For end-user help see the [README](../README.md); for the complete CLI, HTTP API and record format see [reference.md](../plugins/ineedbetterui/skills/ineedbetterui/references/reference.md); for the rules agents follow see [SKILL.md](../plugins/ineedbetterui/skills/ineedbetterui/SKILL.md). Terms are defined in the [glossary](../glossary.md).

The paths below abbreviate `plugins/ineedbetterui/skills/ineedbetterui/` as `skill/`.

## 1. Components

```text
 agent (Codex / Claude Code)            browser page (user)
        |  shell                              |  fetch + EventSource
        v                                     v
 bin/ineedbetterui.mjs  --HTTP-->  skill/ineedbetterui.mjs  (one server per project)
 (CLI, head store)       127.0.0.1        |
                                          v
                       <project>/node_modules/.ineedbetterui/
                       transcript.jsonl, project.json, cli-heads.json, files/
```

- **CLI** ([bin/ineedbetterui.mjs](../bin/ineedbetterui.mjs)). Installs the skills, starts or stops the project server, and wraps the write APIs (`register`, `record`, `progress`, `attach`, `messages`, `status`) so an agent records with one command instead of hand-written HTTP. It finds the server through `project.json` and confirms it with `GET /api/health` (matching `sessionId`).
- **Project server** ([skill/ineedbetterui.mjs](../plugins/ineedbetterui/skills/ineedbetterui/ineedbetterui.mjs)). `startProjectServer(feature)` builds the runtime from the event log, wires the route modules and serves the page. Started with no feature it runs in local mode.
- **Page** (`skill/ui/`). One HTML file assembled at startup with CSS and JS inlined. It carries no transcript data and loads everything through the API.
- **Broadcast package** ([packages/broadcast/](../packages/broadcast/)). The separate npm package `ineedbetterui-broadcast`, not part of the core package. Its `ineedbetterui-broadcast` command uses its bundled core (or the current checkout in development, or `--core`), checks that the versions match, and calls the core's `startProjectServer(feature)` with a feature object that adds LAN binding, an access token, QR codes and a settings control.
- **Development tools** ([scripts/dev-tools.mjs](../scripts/dev-tools.mjs)). Loaded by the core only when the file exists next to the skill, which is only in a source checkout. Adds the local/broadcast switch ([6](#6-development)).

### Project, session and port

- `sessionIdFor(folder)` ([lib/paths.mjs](../plugins/ineedbetterui/skills/ineedbetterui/lib/paths.mjs)) is the first 12 hex chars of SHA-256 of the real project path (lower-cased on Windows). One project folder has one server.
- The server binds `127.0.0.1`. Port choice ([lib/server-runtime.mjs](../plugins/ineedbetterui/skills/ineedbetterui/lib/server-runtime.mjs)): the port in `project.json` if our server answers there, else that port or the project port `40000 + (sessionId prefix % 20000)`, else any free port. A second start finds the running server and prints `already running on ...`.
- `start.lock` (created with `wx`, stale after 10 s) serialises concurrent starts. A start verifies project identity through health and automatically replaces a server in the other mode (`local` vs `broadcast`) while holding the lock, waiting for its PID to exit and retaining the port. An explicit broadcast start also replaces a broadcast server with sharing off.
- On start the server writes `project.json.server` (`port`, `pid`, `startedAt`) and `open.html` (a redirect to the page); on exit it clears both if they still name its PID. `ineedbetterui stop` kills the PID from `/api/health` and cleans up itself, because a killed process on Windows gets no signal.

### Agents and tokens

- `POST /api/agents {model}` ([lib/agents.mjs](../plugins/ineedbetterui/skills/ineedbetterui/lib/agents.mjs)) returns a name such as `claude-otter` ([lib/names.mjs](../plugins/ineedbetterui/skills/ineedbetterui/lib/names.mjs)) and a random token. Agents are stored in `project.json.agents`, keyed by token, with `lastSeenAt`; agents not seen for 7 days are swept once per day.
- Every non-GET request except `POST /api/agents` must carry `X-Ineedbetterui-Agent`: an agent token, or the literal `user`. Otherwise it gets `401`. `identify()` turns the header into the writer name (`res.writer`); `res.fromPage` is true when the writer is `user`.
- The CLI takes the token from `--token`, `INEEDBETTERUI_TOKEN` or `--agent <name>` (looked up in `project.json`). It never guesses an identity.
- **Head store**: the CLI keeps `cli-heads.json` (token -> last `sync.head`). `send()` adds the stored head as `knownHead` to every write and saves the returned `sync.head`, so agents never carry the head themselves. Entries are pruned against the registry once there are more than 100.

### Request guards

`requestRefusal()` runs before any route:

- `Host` must be `127.0.0.1`, `localhost` or `[::1]` (plus the LAN address while broadcast is on). This stops DNS rebinding.
- Local mode accepts only loopback sockets. Broadcast mode (`feature.authorize`) accepts other devices only with the access token in `?t=` or `X-Ineedbetterui-Token`.
- Writes need `Content-Type: application/json`, and an `Origin`, when present, must equal `http://<host>`.
- Refusals return only `{ok:false, error, written:false}`, without state.

Actions only the user may take check `res.fromPage && isLoopbackRequest(req)`: reset, cancel answer, clearing the outline, opening a file in the editor, and switching broadcast.

### Server -> page

- `GET /api/events` is a Server-Sent Events stream. Every `appendEvent()` (and every progress line) calls `notifyWatchers()`, which pushes `{head, state}` (`state` is `runtime.stateVersion`). A keepalive comment goes out every 25 s.
- The page ([ui/transcript.js](../plugins/ineedbetterui/skills/ineedbetterui/ui/transcript.js)) refreshes when the pushed head or state version changes, and every 30 s as a fallback. A refresh reads `GET /api/state`, then `GET /api/sync?knownHead=<seen>&limit=0`; new entries are fetched with `GET /api/entries?after=...`, and notes or revisions refetch the touched entry. A reset in `sync.unseen`, or an unknown head, triggers a full reload.
- Every page request (reads and writes, through `fetchJson` in `ui/page.js`) sends `X-Ineedbetterui-Agent: user`; the server sets `res.fromPage` from it. Responses to the page carry the full `state` (with the outline and broadcast QR); agents get a smaller `state` without those (`responseState()`).

### Broadcast mode

`startProjectServer(feature)` accepts `createRuntime`, `mode`, `allowedHosts`, `authorize`, `settings` (`fields`, `validate`, `commit`), `ui` (`settingsHtml`, `css`, `script`) and `tutorial`. [packages/broadcast/lib/network.mjs](../packages/broadcast/lib/network.mjs) uses these to:

- bind `0.0.0.0` while broadcast is on and rebind on the same port when it is switched (`PATCH /api/settings {broadcast}`, loopback only), writing a `broadcast` event;
- create a per-process access token and the share URL `http://<lan-ip>:<port>/?t=<token>` with its QR code ([qr.mjs](../packages/broadcast/lib/qr.mjs));
- inject `globalThis.ineedbetteruiFeature` into the page, which keeps the token in `localStorage`, strips it from the address bar and appends it to every request (`withToken`).

`ineedbetterui --broadcast` is refused with the command that installs the broadcast package. Without the feature, the `<!--FEATURE_SETTINGS-->` slot is filled with `ui/broadcast-install.html`, one unversioned install command and an instruction to restart using the broadcast skill. The agent follows [references/broadcast.md](../plugins/ineedbetterui/skills/ineedbetterui/references/broadcast.md): it checks the installed versions and, if the package is missing, gives the user the install command instead of installing it. Broadcast state is not persisted: a normal restart is local.

## 2. Data model

### Records folder

`recordsDirFor(project)` = `<project>/node_modules/.ineedbetterui/`:

| File | Content |
|---|---|
| `transcript.jsonl` | Append-only event log, one JSON object per line |
| `project.json` | `app`, `sessionId`, `projectPath`, timestamps, `server` (while running), `agents` (by token). Written atomically via a temp file |
| `cli-heads.json` | CLI head store, token -> head |
| `files/<id>/<name>` | Attached files (`POST /api/files`), copied at upload time |
| `open.html` | Redirect to the running page |
| `start.lock` | Start serialisation, short-lived |
| `.gitignore` | `*`, so the folder is ignored even outside `node_modules` rules |

### Events

Every write is `appendEvent(event)`: the line is appended, then fed to `ingestLine()` ([lib/transcript.mjs](../plugins/ineedbetterui/skills/ineedbetterui/lib/transcript.mjs)). Before appending, the server compares the file bytes with the bytes it last wrote (`runtime.fileBytes`) and replays the whole file if they differ, so hand edits or another process are picked up.

Event types (`t`):

| Kind | Types | Effect |
|---|---|---|
| Chained | `entry` | A question or reply (`id` `a-<n>`, `kind`, `body`, `rawBody`/`cleanedBody`/`questionMode` for questions, `agent`, `outlineNo`, `clientRef`, `revises` + `patch`/`patches` for pin edits) |
| Chained | `cancel` (older `turn`) | User cancelled the open answer; the question is marked `cancelled` |
| Chained | `reset` | Starts an empty conversation |
| Chained (legacy) | `note`, `revision` | Still replayed; the API refuses new ones |
| State switch | `pin`, `pin-reply` (older `reply-target`), `settings`, `outline`, `broadcast` | Change a current value; not hashed |

### Hash chain and heads

- Chained events extend the head: `head = sha256(previousHead + "\n" + line)`, first 16 hex chars, starting from the genesis head `0000000000000000`. `hashIndex` maps every head to its event index.
- State switches do not change the head; they bump `stateVersion` (and `outlineVersion` for `outline`). `appendEvent()` returns `null` for them, so there is no own hash to exclude from sync.
- An agent's position is the head it last saw (`knownHead`). Anything after that index is "unseen" for it.

### Replay into runtime and current

`loadRuntime(bytes)` replays every line into a `runtime`:

- `events` (`{hash, event}` for chained events), `head`, `hashIndex`, `fileBytes`;
- `allEntries` (every entry ever, including before resets), `nextEntryNo` (entry IDs never repeat across resets), `clientRefs` (deduplication), `questionCount` (per agent, used for the reminder cadence and `/api/agents`);
- `lastResetIndex`, `outlineVersion`, `stateVersion`, `progress` (in memory only; cleared by the next entry);
- `current`: the conversation since the last reset — `entries`, `byId`, `outline.items`, `pin`, `pinReply`, `pinReplyPersistent`, `questionMode`, `maxResponseChars` (default 3000), `messageBatchSize` (default 20), `broadcast`, `answering` (`open`, `since`, `agent`, `question`, `cancelled`).

A question opens `answering`; any other entry closes it. The lock expires after 10 minutes without a write; `POST /api/progress` restarts that clock.

### Reset semantics

A `reset` event sets `lastResetIndex` and clears `current`, `questionCount` and `clientRefs`. The file keeps every line. Sync and message batches never look before `lastResetIndex`: an agent with an unknown head gets the conversation since the reset, and `GET /api/messages` answers `409` for a `beforeHead` older than the reset. Reset is page-only and refused while an answer is open.

## 3. Module map

Server (`skill/`):

| File | Responsibility |
|---|---|
| [ineedbetterui.mjs](../plugins/ineedbetterui/skills/ineedbetterui/ineedbetterui.mjs) | `startProjectServer`: runtime, `appendEvent`, SSE watchers, response shaping, answer lock, request guards, route dispatch, page assembly |
| [lib/paths.mjs](../plugins/ineedbetterui/skills/ineedbetterui/lib/paths.mjs) | Real project path, session ID, records folder (shared with the CLI) |
| [lib/transcript.mjs](../plugins/ineedbetterui/skills/ineedbetterui/lib/transcript.mjs) | Event replay: hash chain, `current` state, reset |
| [lib/sync.mjs](../plugins/ineedbetterui/skills/ineedbetterui/lib/sync.mjs) | `syncResult`, `messagesBeforeHead`, `nextHint`, `answerBrief`, `publicEntry` |
| [lib/checks.mjs](../plugins/ineedbetterui/skills/ineedbetterui/lib/checks.mjs) | Input checks: required text, reply length limit, `applyPatch` for pin edits |
| [lib/outline.mjs](../plugins/ineedbetterui/skills/ineedbetterui/lib/outline.mjs) | Outline validation, merge, status steps, derived parent status, outline hint |
| [lib/agents.mjs](../plugins/ineedbetterui/skills/ineedbetterui/lib/agents.mjs) | Agent registry in `project.json`: register, identify, list, TTL sweep |
| [lib/names.mjs](../plugins/ineedbetterui/skills/ineedbetterui/lib/names.mjs) | Agent names: model family + unused animal |
| [lib/project-info.mjs](../plugins/ineedbetterui/skills/ineedbetterui/lib/project-info.mjs) | `project.json` read/write, `open.html`, legacy `server-<port>.html` files |
| [lib/server-runtime.mjs](../plugins/ineedbetterui/skills/ineedbetterui/lib/server-runtime.mjs) | HTTP lifecycle: start lock, port choice, reuse, rebind, exit cleanup, loopback check |
| [lib/api/read.mjs](../plugins/ineedbetterui/skills/ineedbetterui/lib/api/read.mjs) | `GET /api/events`, `health`, `agents`, `state`, `sync`, `messages`, `entries` |
| [lib/api/mutations.mjs](../plugins/ineedbetterui/skills/ineedbetterui/lib/api/mutations.mjs) | `POST /api/entries`, `pin/edit`, `GET /api/entries/:id`, `progress`, `pin`, `pin/reply`, `answer/cancel`, `reset` |
| [lib/api/outline.mjs](../plugins/ineedbetterui/skills/ineedbetterui/lib/api/outline.mjs) | `GET`/`PATCH`/`DELETE /api/outline`, `PATCH /api/outline/status` |
| [lib/api/settings.mjs](../plugins/ineedbetterui/skills/ineedbetterui/lib/api/settings.mjs) | `PATCH /api/settings` (plus feature-defined fields) |
| [lib/api/files.mjs](../plugins/ineedbetterui/skills/ineedbetterui/lib/api/files.mjs) | `POST /api/files` upload, `GET /api/files/:id/:name` download (always `attachment`) |
| [lib/api/local-files.mjs](../plugins/ineedbetterui/skills/ineedbetterui/lib/api/local-files.mjs) | `GET /api/local` and `POST /api/local/open` for `file:` links that some entry contains |

Page (`skill/ui/`, concatenated in this order into one script):

| File | Responsibility |
|---|---|
| [page.html](../plugins/ineedbetterui/skills/ineedbetterui/ui/page.html) | Shell with `/*CSS*/`, `/*JS*/` and `<!--FEATURE_SETTINGS-->` placeholders |
| [broadcast-install.html](../plugins/ineedbetterui/skills/ineedbetterui/ui/broadcast-install.html) | Settings block in place of the broadcast control when no feature supplies one; unversioned install command and broadcast skill restart instruction |
| [page.css](../plugins/ineedbetterui/skills/ineedbetterui/ui/page.css) | All styles, light and dark |
| [markdown.js](../plugins/ineedbetterui/skills/ineedbetterui/ui/markdown.js) | Markdown to HTML, code highlighting |
| [diagrams.js](../plugins/ineedbetterui/skills/ineedbetterui/ui/diagrams.js) | Mermaid diagrams, loaded on demand from a pinned CDN version |
| [entries.js](../plugins/ineedbetterui/skills/ineedbetterui/ui/entries.js) | Rendering entries, agent colours, pin-edit display |
| [settings.js](../plugins/ineedbetterui/skills/ineedbetterui/ui/settings.js) | Settings dialog, `PATCH /api/settings` |
| [layout.js](../plugins/ineedbetterui/skills/ineedbetterui/ui/layout.js) | Sidebar, outline table and resizable panels |
| [transcript.js](../plugins/ineedbetterui/skills/ineedbetterui/ui/transcript.js) | Client state: entry paging, refresh via SSE + sync, pinned entry loading |
| [page.js](../plugins/ineedbetterui/skills/ineedbetterui/ui/page.js) | Wiring: render loop, pin, Add reply, cancel, reset, outline clear, local file viewer |

Other code:

| File | Responsibility |
|---|---|
| [bin/ineedbetterui.mjs](../bin/ineedbetterui.mjs) | CLI: install/uninstall, banner, start/stop, status, register, record, progress, attach, messages, head store |
| [skill-tutorial/tutorial.mjs](../plugins/ineedbetterui/skills/ineedbetterui-tutorial/tutorial.mjs) | Starts a detached tutorial server (`tutorial: true`) in a fresh temp folder |
| [packages/broadcast/ineedbetterui.mjs](../packages/broadcast/ineedbetterui.mjs) | `ineedbetterui-broadcast` command: finds the core, checks its version, starts it with the broadcast feature |
| [packages/broadcast/lib/network.mjs](../packages/broadcast/lib/network.mjs) | Broadcast feature: LAN binding, token, settings field, QR |
| [packages/broadcast/lib/qr.mjs](../packages/broadcast/lib/qr.mjs) | Dependency-free QR encoder |
| [packages/broadcast/ui/](../packages/broadcast/ui/) | Injected settings HTML, CSS and token-handling script |
| [scripts/dev-tools.mjs](../scripts/dev-tools.mjs) | Checkout-only development switch: `POST /api/dev/mode`, the page control, waiting for the old server and taking over its port |
| [scripts/install-ineedbetterui-dev.mjs](../scripts/install-ineedbetterui-dev.mjs) | Copies the dev and tutorial skills into the repository's `.claude/`/`.agents/` skill folders |
| [tests/](../tests/) | Test suites, see section 6 |
| `tester/` | PowerShell helpers for a sample project and a Codex test session |

## 4. Key flows

### Start and register

1. The agent runs `ineedbetterui` in the background from the project folder; the server prints its URL.
2. `ineedbetterui register --model <model>` -> `POST /api/agents` -> `{agent, token}`.
3. Every later command passes `--token` (or `INEEDBETTERUI_TOKEN`).

### Per turn

```mermaid
sequenceDiagram
  participant U as User
  participant A as Agent
  participant C as CLI
  participant S as Server
  participant P as Page
  U->>A: message
  A->>C: record question --raw --cleaned
  C->>S: POST /api/entries {kind:question, knownHead}
  S-->>P: SSE {head, state}
  S-->>C: entry, brief, sync, next
  C->>C: save sync.head
  A->>C: progress "..."
  C->>S: POST /api/progress (not recorded)
  S-->>P: SSE {head, state}
  opt files for the user
    A->>C: attach <path>
    C->>S: POST /api/files
    S-->>C: file.markdown link
  end
  alt Add reply off
    A->>C: record done|report|decision|error|other --file reply.md
    C->>S: POST /api/entries
  else Add reply on (brief.replyTo)
    A->>S: GET /api/entries/:id, then POST /api/pin/edit {old,new} or {edits}
  end
  S-->>P: SSE {head, state}
  S-->>C: entry, sync, next (answer closed)
```

- **Question**: `POST /api/entries` with `rawBody` and `cleanedBody`; the stored `body` follows `questionMode`. It is refused with `409` while another agent is answering. A retry with the same text while the answer is open, or with the same `clientRef`, returns the existing entry (`deduplicated: true`). The response carries `brief` (`replyLimit`, `replyTo` when Add reply is on, the active `outline` step, a count of `unseen` by type), `sync` and `next`.
- **Progress**: `POST /api/progress {text}` (max 200 chars) sets `runtime.progress`, restarts the 10-minute lock and notifies the page. Nothing is written.
- **Attach**: `POST /api/files {name, content(base64)}` (max 20 MB) returns a `/api/files/<id>/<name>` link to put in the reply.
- **Reply**: `POST /api/entries` with a non-question `kind` and `body`. Refused when no answer is open, when another agent holds it, when the reply exceeds `maxResponseChars`, or when Add reply is on. The active outline step is stored as `outlineNo`. The entry closes the answer.
- **Add reply / pin edit**: when the user pins a reply and turns on Add reply (`pin-reply` event), the agent's reply must be `POST /api/pin/edit` with `{old, new}` or `{edits:[...]}`. Each `old` must occur exactly once and not overlap. The server writes a new entry with `revises` and the full new body, then a `pin` event moving the pin to it. With persistent Add reply the `pinReply` target follows the new revision; otherwise any reply turns Add reply off.
- **Outline** (optional): `PATCH /api/outline {items, version}` sets steps (existing outlines need the current `version`; agents cannot remove items or renumber started ones); `PATCH /api/outline/status` moves a leaf one step `pending` <-> `active` <-> `done`.

### When context is insufficient

- An older batch: `ineedbetterui messages --beforeHead <sync.messageBatch.beforeHead>` -> `GET /api/messages?beforeHead=...&limit=...`. It returns `batch.messages` (full entries with their `hash`), `hasMore` and `nextBeforeHead` for the next call.
- A single entry: `GET /api/entries/:id` returns one full entry (also how a pinned document is read before a pin edit).
- Paging for the page and for `status`: `GET /api/entries?last=N`, `?before=<id>&limit=N`, `?after=<id>`, `&full=1`, `?replyTo=<id>`.

### After context loss

`ineedbetterui status` needs no token. It reads `project.json`, `GET /api/health`, `GET /api/state`, `GET /api/agents` and the latest `messageBatchSize` entries, and prints the server, the registered agents with their tokens and question counts, who is answering, the outline, the pin, `recent` entries (with bodies) and a `next` hint. A conversation that registered before passes its old token; a new conversation registers its own name. An agent whose head is unknown gets the conversation since the last reset in its next `sync` (status `none` or `unknown`).

### What the page uses

| Action | API |
|---|---|
| Initial load and scrolling up | `GET /api/state`, `GET /api/entries?last=N&full=1`, `?before=<id>` |
| Live updates | `GET /api/events` (SSE), `GET /api/sync?knownHead=&limit=0`, `GET /api/entries?after=` |
| Pinned panel | `GET /api/entries/:id`, `GET /api/entries?replyTo=<id>&full=1` |
| Pin / unpin | `POST /api/pin {target}` |
| Add reply switch | `POST /api/pin/reply {active, persistent}` |
| Settings | `PATCH /api/settings {questionMode, maxResponseChars, messageBatchSize}` (+ `broadcast` in broadcast mode) |
| Clear outline | `DELETE /api/outline` |
| Cancel answer | `POST /api/answer/cancel` |
| Reset | `POST /api/reset {confirm:true}` |
| `file:` links | `GET /api/local?path=` (view, max 1 MB text), `POST /api/local/open {path, line}` (editor from `INEEDBETTERUI_EDITOR`, default `code`) |
| Attachments | `GET /api/files/:id/:name` |

## 5. Sync

Every successful write returns `sync = syncResult(runtime, knownHead, {ownHash})` ([lib/sync.mjs](../plugins/ineedbetterui/skills/ineedbetterui/lib/sync.mjs)); `GET /api/sync?knownHead=` returns the same without writing.

- **knownHead**: looked up in `hashIndex`. Known -> events after it; unknown or missing -> events after `lastResetIndex`. `status` is `current`, `behind`, `unknown` (a head the server does not know) or `none` (no head sent).
- **ownHash exclusion**: the event the request itself wrote is left out of `unseen`, so an agent never sees its own write as news.
- **messageBatchSize cap**: `current.messageBatchSize` (default 20, `0` = unlimited, `limit` overrides on `GET /api/sync`) caps the number of *entries* in `unseen`. When there are more, `unseen` starts at the first of the last N entries and includes every event after it; `truncated` is then true. `unseenCount` always counts all unseen events.
- **Bodies**: `unseen` items are summaries with the fields that matter for each type. Entries and revisions carry their full `body` (questions also `questionMode`); pin edits carry `revises` with `old`/`new` or `edits` instead of the whole document.
- **messageBatch**: `{count, hasMore, beforeHead}`. `beforeHead` is the hash of the oldest entry shown (or the own/current head when none is shown) and is set only when older entries exist after the last reset. It is the cursor for `GET /api/messages`, whose `nextBeforeHead` continues further back.
- **next**: `nextHint()` composes one line from the situation: how to read `sync.unseen` when behind or lost, the `messages --beforeHead` command when `hasMore`, then what to do now — record the reply (with the reply-kind order and `maxResponseChars`), edit the pinned entry when Add reply is on, stop after a cancelled answer, or record the next message as a question — plus the outline step hint.
- **Reminder**: every agent-facing (non-page) response carries a one-line `reminder` field restating the recording rule. In addition, `nextHint()` appends the longer `REMINDER` text on an agent's first write with an unknown head and on every 10th question it records (`REMINDER_EVERY`). The page (`res.fromPage`) never gets either; refused transport requests do not carry `reminder`.
- **brief** (questions only): `answerBrief()` summarises what the answer must respect — `replyLimit`, `replyTo`, the active outline step and counts of unseen event types (`in: "sync.unseen"`).

The CLI is what makes this cheap: because of the head store, each write normally returns only what happened since the agent's previous write.

## 6. Development

Requires Node.js 24 or later. There are no dependencies.

### Running from source

```sh
node bin/ineedbetterui.mjs          # start the server for the current folder
node bin/ineedbetterui.mjs stop     # stop it (records are kept)
node bin/ineedbetterui.mjs status
```

The server can also be started directly with `node plugins/ineedbetterui/skills/ineedbetterui/ineedbetterui.mjs`. The page is assembled once at startup, so restart after changing server or UI files. Broadcast from source: `node packages/broadcast/ineedbetterui.mjs --broadcast` automatically switches the current server from the project folder; it prefers the current checkout's core.

### Development switch

In a source checkout the core imports `scripts/dev-tools.mjs`, which puts a **DEV** control with **Local** and **Broadcast** on the right edge of the page (not in tutorial servers). Clicking the other version sends `POST /api/dev/mode {mode}` (page on this computer only). The server answers `202`, starts the other entrypoint detached — `bin/ineedbetterui.mjs`, or `packages/broadcast/ineedbetterui.mjs --core <root>` without `--broadcast` — with `INEEDBETTERUI_DEV_WAIT_PID` and `INEEDBETTERUI_DEV_PORT`, and exits. The new server waits for that PID to end and tries that port first (`preferredPort` in `createServerRuntime`), so the address stays the same; the page polls `/api/health` until the mode changes and reloads. Its output goes to the same log files. The npm packages never contain `scripts/`, so an installed server has no switch.

The repository-local development skill (`$ineedbetterui-dev` in Codex, `/ineedbetterui-dev` in Claude Code after `node scripts/install-ineedbetterui-dev.mjs`) records work in this repository with `node bin/ineedbetterui.mjs`; see [README, Development](../README.md#development).

### Tests

`npm test` (= `node tests/run-all.mjs`) runs each suite in its own process and reports the ones that failed:

| Suite | Covers |
|---|---|
| `docs-test.mjs` | reference.md is in step with the code (below) |
| `sync-test.mjs` | Records folder, `project.json`, restart and port reuse, hash chain, sync and message batches |
| `render-test.mjs` | The page script compiles and renders entries and controls |
| `core-test.mjs` | Server API: questions, replies, answer lock, dedup, pin, outline, settings, reset |
| `cli-test.mjs` | `npm pack`, global install into a temp prefix, skill registration, start/stop, uninstall, package contents |
| `broadcast-test.mjs` | Broadcast package contents, both packages in a temporary global prefix, LAN token, mode separation, local install hint, development switch |
| `tutorial-test.mjs` | Tutorial launcher: a separate folder and server per launch, the opening report |

Helpers in `tests/helpers/` start servers in temp folders and provide an API client and result reporting.

**docs-test** scans the server (`ineedbetterui.mjs` and `lib/**/*.mjs`) and the CLI, and fails unless reference.md names: every `/api/...` route compared against `url.pathname` (plus `/api/entries/:id`), every `searchParams.get(...)` query option, every event type written as `t: '...'`, every CLI command and `--flag`, and every non-private file in the skill folder. When you add a route, query option, event type, command, flag or skill file, document it in reference.md in the same change.

### Packaging and release

- `package.json` `files` publishes only `bin/` and `plugins/ineedbetterui/skills/`, excluding `*.private.*`. `packages/`, `scripts/`, tests and dev skills are not published; `cli-test` checks this.
- `packages/broadcast/package.json` publishes `ineedbetterui.mjs`, `lib/`, `ui/`, `skills/` and the generated `core/` runtime as `ineedbetterui-broadcast`, with a `bin`, a global-only skill `postinstall`, and a snapshot-building `prepack`. `ineedbetteruiCoreVersion` names the one core version it runs with; `broadcast-test` checks its contents.
- `postinstall` registers the skills (`~/.agents/skills/` for Codex, `~/.claude/skills/` for Claude Code, each with an `.ineedbetterui-install.json` marker) only for global installs, and prints the banner.
- `prepublishOnly` runs the full test suite.
Release order: bump `version` in `package.json` and `version` plus `ineedbetteruiCoreVersion` in `packages/broadcast/package.json`; then `npm run release`. `scripts/release.mjs` refuses mismatched versions, runs `npm publish` for the core and then for `packages/broadcast` with the given options, and stops after a failed core publish. Each publish runs the full suite through `prepublishOnly`; the install tests drop inherited `npm_config_*` variables so options such as `--dry-run` do not reach their own npm runs.

### Standalone broadcast installation and shared tutorial

Broadcast prepack (`scripts/prepare-broadcast.mjs`) snapshots the core's publishable files into `packages/broadcast/core/`. The snapshot is excluded from Git and rebuilt before packing. The broadcast package's global postinstall registers broadcast and tutorial skills; the core registers local and tutorial skills. `lib/skill-install.mjs` keeps package owners in one tutorial marker and preserves the other owner on unregistration. The generated `references/product.md` and tutorial launcher resolve the chosen core root instead of requiring a local skill sibling. Neither installer starts a server or enables LAN access.
