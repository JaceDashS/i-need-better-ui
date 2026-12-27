<p align="center">
  <img src="assets/icon.png" width="96" height="96" alt="I Need Better UI App Icon">
</p>

# <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icon-transparent-dark.png"><source media="(prefers-color-scheme: light)" srcset="assets/icon-transparent-light.png"><img src="assets/icon-transparent-light.png" width="32" height="32" alt="I Need Better UI" align="absmiddle"></picture> I Need Better UI

Read your conversations with AI coding agents in a better UI.

[Product overview and setup example](https://jace-s.com/en/apps/i-need-better-ui/)

I Need Better UI (`ineedbetterui`) is a skill for **Codex**, **Claude Code**, and **Antigravity**. While you work, the agent records your questions and its answers into a local transcript, and a local web page shows them with an outline, a pinned answer you can keep refining, and syntax-highlighted code.

![The conversation, with a pinned answer at the top and the collapsed sidebar on the left](https://raw.githubusercontent.com/JaceDashS/i-need-better-ui/main/assets/screenshots/overview.png)

- Everything stays on your machine. No accounts, no cloud, no dependencies.
- One transcript per project folder, kept in `node_modules/.ineedbetterui` so git ignores it.
- The agent only receives the events it has not seen yet, so the transcript does not fill its context window.

## Contents

1. [Requirements](#requirements)
2. [Install](#install)
3. [Start recording](#start-recording)
4. [Reading the page](#reading-the-page)
5. [Working with the agent](#working-with-the-agent)
6. [Settings](#settings)
7. [Network access](#network-access)
8. [Where transcripts are stored](#where-transcripts-are-stored)
9. [Commands](#commands)
10. [Update and uninstall](#update-and-uninstall)
11. [Troubleshooting](#troubleshooting)

## Requirements

- Node.js 22 or later (tested on Node.js 24 and 22 on Windows 11)
- Codex (CLI or desktop app), Claude Code, and/or Antigravity

## Install

```bash
npx @jace-s/ineedbetterui@latest setup
```

Setup asks three questions, shows the files it will change, and installs everything after you agree. Move with the arrow keys, select with the space bar and confirm with Enter; Esc or Ctrl+C leaves without changing anything.

```text
┌  ineedbetterui setup
│
◆  Which agents do you use?
│ ❯ ◼ Codex        found on this computer
│   ◼ Claude Code  found on this computer
│   ◻ Antigravity  not found
│
│  ↑↓ move · space select · a all · enter confirm
└
```

| Question | Default |
|---|---|
| Which agents do you use? | the ones found on this computer |
| Install the recording hooks? Nothing is recorded without them. | yes |
| Install LAN sharing, to open the page on another device? | no |

Then restart your agents. Codex also asks you to approve the hooks. Run `ineedbetterui setup` again at any time to change your choices; an agent you leave out loses its skill and hooks.

The package is published under the `@jace-s` scope; the command it installs is `ineedbetterui`. If you installed the earlier unscoped `ineedbetterui` package, remove it first with `npm uninstall -g ineedbetterui`, because both provide the same command.

The skill goes to these folders:

| Agent | Skill folder |
|---|---|
| Codex | `~/.agents/skills/ineedbetterui/` |
| Claude Code | `~/.claude/skills/ineedbetterui/` |
| Antigravity | `~/.gemini/config/skills/ineedbetterui/` |

### Install without questions

Where nobody can answer, such as in a script or when an AI agent runs it, add `--yes` and name your choices:

```bash
npx @jace-s/ineedbetterui@latest setup --yes --tools codex,claude --hooks --no-broadcast
```

An option you leave out takes the default above. Without `--yes`, setup prints what it would do and changes nothing.

`npm install -g @jace-s/ineedbetterui` also works. It adds the skill to all three agents but not the hooks, so run `ineedbetterui setup` afterwards.

### Install with the skills CLI

`npx skills add JaceDashS/i-need-better-ui` copies the skill only, without the `ineedbetterui` command and the hooks that recording needs. Run setup as well; it installs the rest and leaves the copied skill as it is. Update such a copy with `npx skills update`.

### Learn with your AI

After [starting the skill](#start-recording), ask your AI to start the tutorial, for example "Start the tutorial." Nothing else needs to be installed. The tutorial starts its own local server on a separate port with a temporary practice transcript, independently of the project server, and your messages are recorded there until you end it. It handles tutorial exercises and usage questions only; end it before requesting ordinary project work. It gives one exercise at a time and waits for your reply before continuing: open the page, see a recorded exchange, read the sidebar and its colours, follow an outline, pin and edit an answer, try settings, and learn where LAN sharing comes from. Every step on the page says what to do next. Tell it what went wrong for help, or ask to skip or pause.

## Start recording

1. Open your project folder in your agent.
2. Call the skill. The skill name alone is enough; you can also put a question after it.
   - Codex CLI: `$ineedbetterui`
   - Codex desktop app: type `@`, choose **ineedbetterui** and send
   - Claude Code: `/ineedbetterui`
   - Antigravity: `/ineedbetterui`
3. The agent starts the server (or reuses the one already running) and gives you a URL such as `http://127.0.0.1:52341/`, in your language. Open it in your browser. Called alone, the skill also tells you that recording starts with your next message, and how to ask for the tutorial, broadcast and stopping the server.
4. Keep talking as usual. Questions and answers appear on the page as soon as the agent records them.

Calling the skill again in a later session continues the same transcript, as long as you are in the same project folder.

## Reading the page

### The conversation

Your messages sit on the right, the agent's answers on the left. Every answer is Markdown: headings, lists, tables and code blocks are rendered, and code is highlighted.

The coloured bar down the left of each card says what kind of entry it is, and the sidebar spells the colours out:

| Colour | Kind | Meaning |
|---|---|---|
| grey | Question | your message |
| blue | Report | progress or an explanation |
| amber | Decision | the agent is waiting for your choice |
| red | Error | a failure or a blocked step |
| green | Done | completed work |
| purple | Other | anything else |

### The sidebar

The sidebar is a narrow rail that opens over the conversation when you click the menu button. It holds the entry colours and the outline.

![The open sidebar, with the entry colours and the outline](https://raw.githubusercontent.com/JaceDashS/i-need-better-ui/main/assets/screenshots/outline.png)

The **outline** is the agent's plan for the work in front of it. Each step is `Pending`, `Active` or `Done`: a finished step is struck through, and the step being worked on is in the accent colour. Click a step to jump to the first answer recorded under it, and every answer carries a badge naming its step, so you always know which part of the plan you are reading.

Only you can clear the outline, with the **×** beside its heading. The agent adds to it and moves steps along, but never takes it away.

### The pinned answer

Pin any answer and it stays at the top of the page while you scroll. It is meant for the one thing you keep coming back to: a summary, a list of decisions, a draft.

With **Add reply** turned on, the agent's next answer *edits the pinned document* instead of adding a new message below it. The conversation then shows only what changed, while the pinned area shows the whole document. Ask for the change in words — "add a line about the sampler" — and the agent applies it.

Click **Add reply** once for the next answer only. While it is on for one answer the button shows an open padlock; double-click to keep it on across answers, and the padlock closes with a short animation. Click it once to turn it off. Changing or clearing the pin also turns it off.

While the agent is answering, the pin controls are locked so the document cannot move under it.

## Working with the agent

Things worth asking for:

- "Pin that answer."
- (With **Add reply** on) "Add a line explaining the word *estimate*." The agent edits the pinned answer, and the page shows what changed.
- "Make an outline for this task and keep it updated."
- "Show me where you changed it." — the agent links the file, like `app.js:42`; clicking it opens that line in VS Code, or shows the file on the page when no editor is available (another device, no VS Code). Set `INEEDBETTERUI_EDITOR` to use another editor that takes `-g file:line`.
- "Give me the report as a file." — the agent attaches it, and a download link (↓) appears in its answer or in the pinned answer. Attached files are kept in `node_modules/.ineedbetterui/files/`.
- "Who is answering?" — each agent gets a name like `claude-otter`, shown on what it wrote whenever more than one agent shares the transcript.

### While it works

From the moment your message is recorded until the agent's answer arrives, the page shows a spinner and the line the agent last said it was on:

![An answer in progress: what the agent is doing, and the Cancel answer button](https://raw.githubusercontent.com/JaceDashS/i-need-better-ui/main/assets/screenshots/working.png)

That line is shown, never recorded — it is gone the moment the answer arrives.

If the agent stops without answering, **Cancel answer** ends the wait: the question stays in the transcript, marked as cancelled, and the agent is told the answer is no longer wanted. An agent that has gone quiet for more than ten minutes is shown in the same place.

## Settings

The gear at the foot of the open sidebar.

![The settings panel](https://raw.githubusercontent.com/JaceDashS/i-need-better-ui/main/assets/screenshots/settings.png)

| Setting | What it does |
|---|---|
| **Use AI-cleaned questions** | Checked shows the agent's concise wording of your message; unchecked shows your words as you typed them. The transcript always keeps both, so switching redraws the questions already on the page as well as the ones to come. |
| **Text size** | Scales the conversation text, in this browser only. |
| **Max response chars** | Length limit for a recorded answer; `0` removes it. An answer that does not fit is written shorter, never cut off. |
| **Messages per batch** | How many messages an agent gets in one batch; if older context is needed, the agent can request another batch. `0` sends everything. |
| **Reset conversation** | Starts an empty conversation. The transcript file keeps every line; to remove them for good, stop the server and delete `node_modules/.ineedbetterui/transcript.jsonl`. |

Changes are held until you act on them: **Cancel** discards them, **Apply** keeps the panel open, **Save** applies them and closes it.

The message count is the number of text messages in each context batch. If an agent needs earlier context, it can request an older batch using the `beforeHead` hash in `sync.messageBatch`; each batch returns the cursor for the next one.

Unchecking **Use AI-cleaned questions** and saving redraws the conversation in your own words, the ones you actually typed:

![The same conversation with the questions in the user's own words](https://raw.githubusercontent.com/JaceDashS/i-need-better-ui/main/assets/screenshots/raw-questions.png)

### Dark mode

The button at the foot of the sidebar switches the theme, and until you touch it the page follows your system setting.

![The same conversation in dark mode](https://raw.githubusercontent.com/JaceDashS/i-need-better-ui/main/assets/screenshots/dark.png)

## Network access

The `@jace-s/ineedbetterui` package provides **local mode only**. It contains no LAN transport, access-token implementation, QR encoder, or broadcast controls. In their place, Settings tells you to ask your AI for it. The broadcast code is a separate package because some security software flags its network code.

To open the page from your phone or another device, ask your AI to turn on broadcast. It starts the broadcast server, and if the package is missing it first installs it:

```bash
npm i -g @jace-s/ineedbetterui-broadcast
```

The running project server is switched automatically; no manual stop is needed. Ask it to turn broadcast off to return to local mode. Installing the package yourself registers the **I Need Better UI Broadcast** skill (`$ineedbetterui-broadcast` or `/ineedbetterui-broadcast`) without starting a server or enabling network access.

| Installed packages | Skills |
|---|---|
| `@jace-s/ineedbetterui` | I Need Better UI (with the tutorial) |
| `@jace-s/ineedbetterui-broadcast` | I Need Better UI Broadcast |
| Both | Both |

The broadcast package includes its matching core runtime, so the local package is optional. If npm install scripts are disabled, run the installed package's `install` command to register its skills.

The broadcast page adds **Broadcast access** to Settings, with a QR code, address and copy button. The shared address contains a token; anyone on the network who has it can read and change the transcript over plain HTTP, so give it only to the people who will view it and keep it out of screen shares, screenshots and chats. Only this computer may turn sharing on or off. To return to local mode, ask your AI to turn broadcast off or run `ineedbetterui` normally; startup switches the server automatically. The transcript and registrations are kept across the switch.

## Where transcripts are stored

Each project keeps its transcript in `node_modules/.ineedbetterui/` inside the project folder. That folder contains a `.gitignore` with `*`, so git ignores it even in projects without a `node_modules` rule.

Deleting or recreating `node_modules` (for example `npm ci`) also deletes the transcript.

## Commands

Run these in a terminal, from the project folder where it matters.

| Command | What it does |
|---|---|
| `ineedbetterui` | Start the server for the project in the current folder, or print the URL of the one already running |
| `ineedbetterui-broadcast` | From the separate broadcast package: start the server with **Broadcast access** in Settings; add `--broadcast` to start with network access already on |
| `ineedbetterui stop` | Stop the server for the project in the current folder |
| `ineedbetterui status` | What is being recorded here: the server, the agents connected to it and the last entries. An agent that loses track of the conversation uses it to find its place again |
| `ineedbetterui register`, `record`, `progress`, `attach` | What the agent uses to write to the transcript and hand you files; you do not need them |
| `ineedbetterui setup` | Choose your agents and install the skill and the recording hooks; run it again to change your choices |
| `ineedbetterui install` | Register the skill again for the agents chosen in setup, or for all three |
| `ineedbetterui uninstall` | Remove the skill (transcripts stay in each project) |
| `ineedbetterui --version` | Print the version |

## Update and uninstall

```bash
npm update -g @jace-s/ineedbetterui
npm update -g @jace-s/ineedbetterui-broadcast   # if you installed it; the versions must match
```

The install script registers the new skill files again for the agents you chose in setup. If it did not run, use `ineedbetterui install`.

npm does not run uninstall scripts, so remove the skill before the package:

```bash
ineedbetterui uninstall            # transcripts stay in each project
npm uninstall -g @jace-s/ineedbetterui @jace-s/ineedbetterui-broadcast
```

`uninstall` removes only folders it installed.

## Troubleshooting

**The agent does not know the skill.** The install script was probably skipped. Run `ineedbetterui setup`, choose that agent, then start a new agent session.

**The page is empty.** Nothing appears until the agent records it. Ask it to record the conversation; if it says it cannot, run `ineedbetterui status` in the project folder to see whether the server is running.

**The agent stopped recording halfway.** Its context was probably compacted. Ask it to run `ineedbetterui status`: that gives back its name, whether it was answering and the rules, and it can carry on. Messages it never recorded stay missing.

**A question has no answer under it.** The agent is still working, or it stopped. The page says which: a spinner while it is answering, and a line about the agent having gone quiet once ten minutes pass without a word. **Cancel answer** ends it.

**The transcript disappeared.** Something deleted `node_modules` — `npm ci` does. Transcripts live inside it, so they go with it.

**Windows asks about the firewall.** Only when broadcast is on, because the server then listens on the network. Answering "no" keeps it local, which is the default; another device then cannot open the page, and Settings says so under the QR code. Allow Node.js on private networks in Windows Defender Firewall to share it.

## Development

Developer documentation, written in Korean and split by topic, starts at [docs/00-index.md](docs/00-index.md): components, data model, module map, flows, sync, broadcast, development, tests, and packaging and release.

Open this repository root in Codex or Claude Code to use the repository-local development skill with the current source:

- Codex: invoke `$ineedbetterui-dev`.
- Claude Code: run `node scripts/install-ineedbetterui-dev.mjs` once, start a new session in this folder, then invoke `/ineedbetterui-dev`.

The canonical skill source stays under `.agents/skills/ineedbetterui-dev/`, outside the npm package. Rerun the installer after changing the skill. Both agents use `node bin/ineedbetterui.mjs` rather than the globally installed command.

In a source checkout the page has a **DEV** switch on its right edge. **Local** and **Broadcast** restart the server for this folder on the same port as the core alone or through `packages/broadcast/` with network access off, so both versions of the page can be compared. The switch lives in `scripts/dev-tools.mjs` and is not part of either npm package.

Open the URL it prints, then send a request to test recording, question wording, outlines, or pinned replies. Records are stored in the repository's `node_modules/.ineedbetterui/`; the sample data under `tester/node_modules/.ineedbetterui/` is separate.

After changing server or UI source, restart the local server and reload the page:

```powershell
node bin/ineedbetterui.mjs stop
node bin/ineedbetterui.mjs
```

## License

[MIT](LICENSE)

## Source packages and releases

The repository holds two npm packages: `@jace-s/ineedbetterui` (`bin/` and `plugins/ineedbetterui/skills/`) and `@jace-s/ineedbetterui-broadcast` (`packages/broadcast/`). Both are scoped and published with public access; their commands are `ineedbetterui` and `ineedbetterui-broadcast`. The core's `files` allowlist excludes `packages/`, development skills and tools, and tests. Shared recording and lifecycle code has one implementation in the core; the broadcast package includes the publishable core files in `core/`, rebuilt by `scripts/prepare-broadcast.mjs` during `prepack`.

Both packages always carry the same version. `npm run release` checks the versions and publishes the core, then the broadcast package; it stops if the core is not published. Options are passed to both `npm publish` runs, for example `npm run release -- --dry-run` or `npm run release -- --otp=<code>`. See [broadcast release notes](packages/broadcast/README.md#release).

Question wording follows the current project setting everywhere: AI-cleaned when enabled, original otherwise, for both the browser and every agent record response (including older batches). Changing it also changes previously recorded questions on their next retrieval; stored originals remain intact. See [question mode rules](plugins/ineedbetterui/skills/ineedbetterui/references/reference.md#61-question-mode).
