#!/usr/bin/env node
// Command-line entry of the ineedbetterui npm package: starts the transcript
// server and registers the skill for Codex and Claude Code.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { recordsDirFor, sessionIdFor } from '../plugins/ineedbetterui/skills/ineedbetterui/lib/paths.mjs';
import { BROKEN_TEXT_HINT } from '../plugins/ineedbetterui/skills/ineedbetterui/lib/checks.mjs';

import { installSkillTargets, uninstallSkillTargets } from '../plugins/ineedbetterui/skills/ineedbetterui/lib/skill-install.mjs';
import { removeSetupChoice } from '../plugins/ineedbetterui/skills/ineedbetterui/lib/setup-choice.mjs';
import { parseSetupOptions, runCommand, runSetup } from '../plugins/ineedbetterui/skills/ineedbetterui/lib/setup.mjs';
import { runHookEvent } from '../plugins/ineedbetterui/skills/ineedbetterui/lib/hook-events.mjs';
import { detectHookStatus, installHooks, uninstallHooks } from '../plugins/ineedbetterui/skills/ineedbetterui/lib/hooks.mjs';

const APP_NAME = 'ineedbetterui';
const BROADCAST_APP_NAME = 'ineedbetterui-broadcast';
const BROADCAST_PACKAGE = '@jace-s/ineedbetterui-broadcast';
const INSTALL_MARKER = '.ineedbetterui-install.json';
const HEALTH_TIMEOUT_MS = 600;

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packageJson = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8'));
const skillSource = path.join(packageRoot, 'plugins', APP_NAME, 'skills', APP_NAME);
const serverPath = path.join(skillSource, `${APP_NAME}.mjs`);

function skillTargets() {
  const home = os.homedir();
  return [
    { tool: 'Codex', dir: path.join(home, '.agents', 'skills', APP_NAME), usage: `$${APP_NAME}`, source: skillSource },
    { tool: 'Claude Code', dir: path.join(home, '.claude', 'skills', APP_NAME), usage: `/${APP_NAME}`, source: skillSource },
    { tool: 'Antigravity', dir: path.join(home, '.gemini', 'config', 'skills', APP_NAME), usage: `/${APP_NAME}`, source: skillSource }
  ];
}

function broadcastSkillTargets() {
  const home = os.homedir();
  return [
    { tool: 'Codex', dir: path.join(home, '.agents', 'skills', BROADCAST_APP_NAME), usage: `$${BROADCAST_APP_NAME}` },
    { tool: 'Claude Code', dir: path.join(home, '.claude', 'skills', BROADCAST_APP_NAME), usage: `/${BROADCAST_APP_NAME}` },
    { tool: 'Antigravity', dir: path.join(home, '.gemini', 'config', 'skills', BROADCAST_APP_NAME), usage: `/${BROADCAST_APP_NAME}` }
  ];
}

function install() {
  console.log(`${APP_NAME} ${packageJson.version}`);
  installSkillTargets(skillTargets(), { owner: APP_NAME, version: packageJson.version, coreRoot: packageRoot });
}

// The tutorial runs its own server in a fresh temporary folder, apart from the project.
function tutorial() {
  const result = spawnSync(process.execPath, [path.join(skillSource, 'tutorial.mjs')], { stdio: 'inherit', windowsHide: true });
  process.exitCode = result.status ?? 1;
}

// Block faces with box-drawing edges, which read as light and shadow.
const LOGO_BLOCKS = [
  '██╗   ███╗   ██╗███████╗███████╗██████╗',
  '██║   ████╗  ██║██╔════╝██╔════╝██╔══██╗',
  '██║   ██╔██╗ ██║█████╗  █████╗  ██║  ██║',
  '██║   ██║╚██╗██║██╔══╝  ██╔══╝  ██║  ██║',
  '██║   ██║ ╚████║███████╗███████╗██████╔╝',
  '╚═╝   ╚═╝  ╚═══╝╚══════╝╚══════╝╚═════╝',
  '',
  '██████╗ ███████╗████████╗████████╗███████╗██████╗    ██╗   ██╗██╗',
  '██╔══██╗██╔════╝╚══██╔══╝╚══██╔══╝██╔════╝██╔══██╗   ██║   ██║██║',
  '██████╔╝█████╗     ██║      ██║   █████╗  ██████╔╝   ██║   ██║██║',
  '██╔══██╗██╔══╝     ██║      ██║   ██╔══╝  ██╔══██╗   ██║   ██║██║',
  '██████╔╝███████╗   ██║      ██║   ███████╗██║  ██║   ╚██████╔╝██║',
  '╚═════╝ ╚══════╝   ╚═╝      ╚═╝   ╚══════╝╚═╝  ╚═╝    ╚═════╝ ╚═╝'
];

// Plain ASCII, so the box survives terminals that are not reading UTF-8.
const LOGO_ASCII = [
  ' _                             _ ',
  '(_)   _ __    ___    ___    __| |',
  "| |  | '_ \\  / _ \\  / _ \\  / _' |",
  '| |  | | | ||  __/ |  __/ | (_| |',
  '|_|  |_| |_| \\___|  \\___|  \\__,_|',
  '',
  ' _             _    _                          _ ',
  '| |__    ___  | |_ | |_   ___   _ __    _   _ (_)',
  "| '_ \\  / _ \\ | __|| __| / _ \\ | '__|  | | | || |",
  '| |_) ||  __/ | |_ | |_ |  __/ | |     | |_| || |',
  '|_.__/  \\___|  \\__| \\__| \\___| |_|      \\__,_||_|'
];

// A block character is drawn full-width on a console reading a legacy code page
// (cp949 and the like), which breaks the lettering, so it is used only where the
// console is known to read UTF-8.
function consoleReadsUtf8() {
  if (process.platform === 'win32') {
    try {
      // chcp prints the active code page, 65001 being UTF-8. It is the truth even
      // inside a terminal that usually sets UTF-8, so it is asked first.
      return execFileSync('chcp.com', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).includes('65001');
    } catch {
      return Boolean(process.env.WT_SESSION || process.env.ConEmuANSI || process.env.TERM_PROGRAM);
    }
  }
  if (process.env.WT_SESSION || process.env.ConEmuANSI || process.env.TERM_PROGRAM) return true;
  return /utf-?8/i.test(process.env.LC_ALL || process.env.LC_CTYPE || process.env.LANG || 'utf-8');
}

// npm captures the output of install scripts, so from postinstall the banner is
// written to the terminal itself; stdout is used when there is no terminal.
function terminalWriter(useDevice) {
  if (process.stdout.isTTY || !useDevice) return { write: text => process.stdout.write(text), terminal: Boolean(process.stdout.isTTY) };
  try {
    const device = fs.openSync(process.platform === 'win32' ? '\\\\.\\CONOUT$' : '/dev/tty', 'w');
    return { write: text => { fs.writeSync(device, text); fs.closeSync(device); }, terminal: true };
  } catch {}
  return { write: text => process.stdout.write(text), terminal: false };
}

// The faces are lit and the edges are left in shadow, which is what makes the
// lettering look raised.
function blockLogo(colour) {
  return LOGO_BLOCKS.map(line => (colour
    ? line.replace(/█+/g, face => `\u001b[96m${face}\u001b[0m`).replace(/[╔╗╚╝═║]+/g, edge => `\u001b[90m${edge}\u001b[0m`)
    : line));
}

// Drawn above the setup questions, where the terminal is wide enough for it.
function setupLogo(unicode, columns) {
  const logo = unicode ? LOGO_BLOCKS : LOGO_ASCII;
  if (Math.max(...logo.map(line => line.length)) + 2 >= columns) return [];
  const colour = !process.env.NO_COLOR;
  const lines = unicode ? blockLogo(colour) : logo.map(line => (colour ? `\u001b[36m${line}\u001b[0m` : line));
  return ['', ...lines.map(line => `  ${line}`), ''];
}

// Drawn after an install, so the last thing npm leaves on screen is the manual link.
function banner(useDevice = false) {
  const words = [
    `${APP_NAME} ${packageJson.version} is installed.`,
    `Manual  ->  ${packageJson.homepage}`,
    `Skill   ->  Codex "$${APP_NAME}", Claude Code "/${APP_NAME}", Antigravity "/${APP_NAME}"`,
    `Setup   ->  Run "${APP_NAME} setup" to choose your agents and add the recording hooks`,
    `Tutorial -> Start the skill, then ask your AI: "Start the tutorial"`
  ];
  // Colour only where the banner lands on a terminal.
  const out = terminalWriter(useDevice);
  const colour = out.terminal && !process.env.NO_COLOR;
  if (!consoleReadsUtf8()) {
    // The ASCII lettering carries no light of its own, so it is framed instead.
    const lines = [...LOGO_ASCII, '', ...words];
    const width = Math.max(...lines.map(line => line.length));
    const border = `  +-${'-'.repeat(width)}-+`;
    const box = [border, ...lines.map(line => `  | ${line.padEnd(width)} |`), border];
    const paint = line => (colour ? `\u001b[36m${line}\u001b[0m` : line);
    out.write(`\n${box.map(paint).join('\n')}\n\n`);
    return;
  }
  const lines = [...blockLogo(colour), '', ...words];
  out.write(`\n${lines.map(line => (line ? `  ${line}` : line)).join('\n')}\n\n`);
}

const quote = value => (/[\s"]/.test(value) ? `"${value.replace(/"/g, '\\"')}"` : value);

function detectInstallPrefix(pkgRoot) {
  const normalized = String(pkgRoot || '').replace(/\\/g, '/').replace(/\/+$/, '');
  if (normalized.endsWith('/lib/node_modules/@jace-s/ineedbetterui')) return path.resolve(pkgRoot, '../../../..');
  if (normalized.endsWith('/node_modules/@jace-s/ineedbetterui')) return path.resolve(pkgRoot, '../../..');
  return process.env.npm_config_prefix || null;
}

function runNpm(args) {
  return process.platform === 'win32'
    ? spawnSync(['npm.cmd', ...args].map(quote).join(' '), { encoding: 'utf8', shell: true, windowsHide: true })
    : spawnSync('npm', args, { encoding: 'utf8', windowsHide: true });
}

async function setup(argv) {
  process.exitCode = await runSetup({
    options: parseSetupOptions(readFlags(argv)),
    packageRoot, version: packageJson.version, skills: skillTargets(), broadcastSkills: broadcastSkillTargets(),
    npm: args => (process.platform === 'win32' ? runCommand(['npm.cmd', ...args].map(quote).join(' '), [], { shell: true }) : runCommand('npm', args)),
    logo: setupLogo, unicode: consoleReadsUtf8()
  });
}

function uninstallGlobalPackages() {
  const prefix = detectInstallPrefix(packageRoot);
  const args = ['uninstall', '-g', ...(prefix ? ['--prefix', prefix] : []), packageJson.name, BROADCAST_PACKAGE];
  const fallback = ['npm', ...args.map(quote)].join(' ');
  try {
    const result = runNpm(args);
    if (result.status === 0) {
      console.log(`Removed global npm packages (${packageJson.name}, ${BROADCAST_PACKAGE}).`);
    } else {
      console.log(`\nTo remove the global npm packages manually, run: ${fallback}`);
    }
  } catch {
    console.log(`\nTo remove the global npm packages manually, run: ${fallback}`);
  }
}

function uninstall() {
  uninstallSkillTargets(skillTargets(), APP_NAME);
  uninstallSkillTargets(broadcastSkillTargets(), BROADCAST_APP_NAME);
  try { uninstallHooks(); } catch {}
  removeSetupChoice();
  uninstallGlobalPackages();
  console.log(`Transcripts were kept in each project's node_modules/.${APP_NAME} folder.`);
}

function checkHealth(port) {
  return new Promise(resolve => {
    const request = http.get({ hostname: '127.0.0.1', port, path: '/api/health', timeout: HEALTH_TIMEOUT_MS }, response => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', chunk => { body += chunk; });
      response.on('end', () => {
        try {
          const health = JSON.parse(body);
          resolve(response.statusCode === 200 && health.app === APP_NAME ? health : null);
        } catch {
          resolve(null);
        }
      });
    });
    request.on('error', () => resolve(null));
    request.on('timeout', () => { request.destroy(); resolve(null); });
  });
}

// Stops the server that records the project in the current folder.
async function stop() {
  const sessionId = sessionIdFor(process.cwd());
  const recordsDir = recordsDirFor(process.cwd());
  const infoFile = path.join(recordsDir, 'project.json');
  let info = null;
  try { info = JSON.parse(fs.readFileSync(infoFile, 'utf8')); } catch {}
  // project.json names the running server; older versions used server-<port>.html.
  const legacy = fs.existsSync(recordsDir) ? fs.readdirSync(recordsDir).filter(name => /^server-\d+\.html$/.test(name)) : [];
  const ports = new Set([info?.server?.port, ...legacy.map(name => Number(/^server-(\d+)\.html$/.exec(name)[1]))].filter(Number.isInteger));
  let stopped = 0;
  for (const port of ports) {
    const health = await checkHealth(port);
    if (health?.sessionId !== sessionId) continue;
    try {
      process.kill(health.pid);
      stopped += 1;
      console.log(`Stopped the ${APP_NAME} server for this folder (PID ${health.pid}, port ${port}).`);
    } catch (error) {
      console.log(`Could not stop PID ${health.pid}: ${error.message}`);
    }
  }
  // A killed process cannot clean up after itself (on Windows it gets no signal),
  // so the server entry, open.html and older info files are removed here.
  if (info?.server) {
    delete info.server;
    fs.writeFileSync(infoFile, `${JSON.stringify(info, null, 2)}\n`, 'utf8');
  }
  for (const name of ['open.html', ...legacy]) fs.rmSync(path.join(recordsDir, name), { force: true });
  if (!stopped) console.log(`No running ${APP_NAME} server was found for this folder.`);
}

// ---------- writing to the running server ----------
// Recording through curl costs an agent a URL, a header, a hand-written JSON
// body and, on Windows, an encoding trap. These commands take files and flags
// instead, and keep the head between calls, so a record is one line.

const HEADS_FILE = 'cli-heads.json';
const HEADS_LIMIT = 100;

function readFlags(argv) {
  const flags = {};
  const rest = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const [name, inline] = arg.slice(2).split(/=(.*)/s);
      if (inline !== undefined) flags[name] = inline;
      else if (argv[i + 1] === undefined || argv[i + 1].startsWith('--')) flags[name] = true;
      else { flags[name] = argv[i + 1]; i += 1; }
    } else rest.push(arg);
  }
  return { flags, rest };
}

function readStdin() {
  try {
    return fs.readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

// Text given as an argument is checked before it is sent: a shell that
// re-encoded it leaves a lone surrogate (Windows) or U+FFFD (elsewhere).
// A file or standard input reaches the command as the bytes written.
function argumentText(value, name) {
  if (typeof value === 'string' && (!value.isWellFormed() || value.includes('�'))) {
    throw new Error(`${name} arrived broken (${[...value].slice(0, 3).map(char => `U+${char.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`).join(' ')} ...), so nothing was sent. ${BROKEN_TEXT_HINT}`);
  }
  return value;
}

// A flag is either text (--text "...") or a file (--file reply.md, - for stdin).
function readContent(flags, textName, fileName) {
  if (typeof flags[textName] === 'string') return argumentText(flags[textName], `--${textName}`);
  const source = flags[fileName];
  if (source === undefined) return undefined;
  if (source === true) throw new Error(`--${fileName} needs a path, or - for standard input.`);
  return source === '-' ? readStdin() : fs.readFileSync(source, 'utf8');
}

// The server for this folder, from the file it writes when it starts.
async function runningBase() {
  const recordsDir = recordsDirFor(process.cwd());
  let info = null;
  try { info = JSON.parse(fs.readFileSync(path.join(recordsDir, 'project.json'), 'utf8')); } catch {}
  const port = info?.server?.port;
  if (!Number.isInteger(port)) {
    throw new Error(`No running ${APP_NAME} server was found for this folder. Start it with "${APP_NAME}" and try again.`);
  }
  const health = await checkHealth(port);
  if (health?.sessionId !== sessionIdFor(process.cwd())) {
    throw new Error(`The ${APP_NAME} server for this folder is not answering on port ${port}. Start it with "${APP_NAME}" and try again.`);
  }
  return { base: `http://127.0.0.1:${port}`, recordsDir };
}

// The head is the agent's place in the transcript. Keeping it here means the
// agent never has to carry it from one command to the next.
function headStore(recordsDir) {
  const file = path.join(recordsDir, HEADS_FILE);
  const read = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; } };
  return {
    get: token => read()[token],
    set: (token, head) => {
      let heads = read();
      // A head belongs to a token, and a token the server has forgotten (no
      // write for 7 days) is refused from then on, so its head can never be
      // used again. They are cleared once the file has grown, rather than on
      // every write, and only against a registry that could be read.
      if (Object.keys(heads).length > HEADS_LIMIT) {
        const live = new Set(registeredAgents().map(agent => agent.token));
        if (live.size) heads = Object.fromEntries(Object.entries(heads).filter(([key]) => live.has(key)));
      }
      heads[token] = head;
      try { fs.writeFileSync(file, `${JSON.stringify(heads, null, 2)}\n`, 'utf8'); } catch {}
    }
  };
}

// Registered agents live in project.json, keyed by token, so an agent that
// lost its token to a compacted context finds it here instead of registering
// again under a new name.
function registeredAgents() {
  const recordsDir = recordsDirFor(process.cwd());
  let info = null;
  try { info = JSON.parse(fs.readFileSync(path.join(recordsDir, 'project.json'), 'utf8')); } catch {}
  const agents = info?.agents && typeof info.agents === 'object' ? info.agents : {};
  return Object.entries(agents)
    .filter(([, agent]) => agent?.name)
    .map(([token, agent]) => ({ token, name: agent.name, model: agent.model || '', createdAt: agent.createdAt, lastSeenAt: agent.lastSeenAt }))
    .sort((a, b) => String(b.lastSeenAt).localeCompare(String(a.lastSeenAt)));
}

// ---------- finding your place again ----------
// An agent whose context was compacted keeps nothing: not the token, not the
// head, not whether it was answering. Everything it needs is on this computer
// already, in project.json and in the running server, so one command gives it
// back rather than leaving the agent to guess or register a second time.

function statusHint(live, agents, answering) {
  if (!live) return `The server for this folder is not running, so nothing can be recorded. Start it with "${APP_NAME}" from the project folder, tell the user the address, and record from the next message on.`;
  if (!agents.length) return `No agent is registered for this project. Register with "${APP_NAME} register --model <your model>", keep the token, and record the user's next message as a question.`;
  const hints = [];
  const mine = agents.length === 1 ? agents[0] : null;
  if (mine) hints.push(`${mine.name} is registered. If this conversation registered it before losing its context, pass --token ${mine.token}; a new conversation registers its own name instead.`);
  else hints.push(`Several agents are registered: ${agents.map(agent => `${agent.name} (${agent.model || 'unknown model'}, ${agent.questions ?? 0} questions, last seen ${agent.lastSeenAt || 'never'})`).join(', ')}. If this conversation registered one of them before losing its context, say which with --agent <name>; a new conversation registers its own name instead.`);
  if (answering?.open) hints.push(`${answering.agent} is answering question ${answering.question}: if that is you, record its reply; if it is not, wait rather than recording.`);
  hints.push('Record every user message as a question before you answer it, and every reply you give.');
  return hints.join(' ');
}

async function recentEntries(get, messageBatchSize) {
  const firstLimit = messageBatchSize === 0 ? 1_000 : Math.min(messageBatchSize, 1_000);
  let page = await get(`/api/entries?last=${firstLimit}&full=1`);
  let entries = page?.entries || [];
  while (page?.hasBefore && entries.length && (messageBatchSize === 0 || entries.length < messageBatchSize)) {
    const remaining = messageBatchSize === 0 ? 1_000 : Math.min(1_000, messageBatchSize - entries.length);
    page = await get(`/api/entries?before=${encodeURIComponent(entries[0].id)}&limit=${remaining}&full=1`);
    const older = page?.entries || [];
    if (!older.length) break;
    entries = [...older, ...entries];
  }
  return entries;
}

async function status() {
  const recordsDir = recordsDirFor(process.cwd());
  let info = null;
  try { info = JSON.parse(fs.readFileSync(path.join(recordsDir, 'project.json'), 'utf8')); } catch {}
  const port = info?.server?.port;
  const health = Number.isInteger(port) ? await checkHealth(port) : null;
  const live = health?.sessionId === sessionIdFor(process.cwd());
  const base = live ? `http://127.0.0.1:${port}` : null;
  const get = async route => {
    if (!base) return null;
    try { return await (await fetch(base + route)).json(); } catch { return null; }
  };
  const [state, registry] = await Promise.all([get('/api/state'), get('/api/agents')]);
  const messageBatchSize = Number.isInteger(state?.messageBatchSize) && state.messageBatchSize >= 0 ? state.messageBatchSize : 20;
  const recent = await recentEntries(get, messageBatchSize);
  const seen = new Map((registry?.agents || []).map(agent => [agent.name, agent]));
  const agents = registeredAgents().map(agent => ({
    ...agent,
    questions: seen.get(agent.name)?.questions ?? 0,
    answering: seen.get(agent.name)?.answering === true
  }));
  const answering = state?.answering || null;
  console.log(JSON.stringify({
    ok: true,
    app: APP_NAME,
    project: process.cwd(),
    records: recordsDir,
    server: live ? { running: true, url: base, pid: health.pid, mode: health.mode || (health.broadcast ? 'broadcast' : 'local'), broadcast: health.broadcast === true } : { running: false },
    agents,
    answering,
    messageBatchSize,
    entryCount: state?.entryCount ?? null,
    outline: state?.outline ?? null,
    pin: state?.pin ?? null,
    recent,
    next: statusHint(live, agents, answering)
  }, null, 2));
}

// Who is writing: only what the agent says itself. Guessing from the open
// answer or a single registration would put a new conversation's words under
// another agent's name, and a recorded entry is never edited.
function agentIdentity(flags) {
  const token = typeof flags.token === 'string' ? flags.token : process.env.INEEDBETTERUI_TOKEN;
  if (token) return { token };
  if (typeof flags.agent === 'string') {
    const named = registeredAgents().find(agent => agent.name === flags.agent);
    if (!named) throw new Error(`No agent named ${flags.agent} is registered for this project. Run "${APP_NAME} status" to see the registered agents.`);
    return { token: named.token };
  }
  throw new Error(`No token, so nothing was recorded. A new conversation registers once with "${APP_NAME} register --model <your model>"; a conversation that registered before finds its token with "${APP_NAME} status". Then pass --token <token> or set INEEDBETTERUI_TOKEN on every write.`);
}

async function send(route, payload, identity) {
  const token = identity?.token || null;
  const { base, recordsDir } = await runningBase();
  const heads = token ? headStore(recordsDir) : null;
  const head = heads?.get(token);
  if (head && payload.knownHead === undefined) payload.knownHead = head;
  const response = await fetch(base + route, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...(token ? { 'X-Ineedbetterui-Agent': token } : {}) },
    body: JSON.stringify(payload)
  });
  const data = await response.json();
  if (heads && data?.sync?.head) heads.set(token, data.sync.head);
  console.log(JSON.stringify(data, null, 2));
  if (!response.ok) process.exitCode = 1;
}

async function sendLongPoll(route, payload, identity) {
  const token = identity?.token || null;
  const { base, recordsDir } = await runningBase();
  const heads = token ? headStore(recordsDir) : null;
  const head = heads?.get(token);
  if (head && payload.knownHead === undefined) payload.knownHead = head;
  const body = JSON.stringify(payload);
  const url = new URL(route, base);
  const { statusCode, data } = await new Promise((resolve, reject) => {
    const req = http.request({
      hostname: url.hostname,
      port: url.port,
      path: url.pathname + url.search,
      method: 'POST',
      timeout: 0,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(body),
        ...(token ? { 'X-Ineedbetterui-Agent': token } : {})
      }
    }, res => {
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { raw += chunk; });
      res.on('end', () => {
        try {
          resolve({ statusCode: res.statusCode || 500, data: JSON.parse(raw) });
        } catch (error) {
          reject(error);
        }
      });
    });
    req.on('error', reject);
    req.end(body);
  });
  if (heads && data?.sync?.head) heads.set(token, data.sync.head);
  console.log(JSON.stringify(data, null, 2));
  if (statusCode < 200 || statusCode >= 300) process.exitCode = 1;
}

async function register(argv) {
  const { flags } = readFlags(argv);
  const model = typeof flags.model === 'string' ? flags.model : null;
  if (!model) throw new Error('register needs --model <the model you run as>, for example --model claude-opus-5.');
  await send('/api/agents', { model, tool: flags.tool }, null);
}

async function record(argv) {
  const { flags, rest } = readFlags(argv);
  const kind = rest[0];
  if (!kind) throw new Error('record needs a kind: question, report, decision, error, done or other.');
  const known = new Set(['heading', 'clientRef', 'raw', 'rawFile', 'cleaned', 'cleanedFile', 'text', 'file', 'followUp', 'token', 'agent']);
  const unknown = Object.keys(flags).filter(name => !known.has(name));
  if (unknown.length) throw new Error(`record does not take ${unknown.map(name => `--${name}`).join(', ')}. It takes --raw/--rawFile and --cleaned/--cleanedFile for a question, --text/--file for a reply, --followUp <question ID> for a later result, and --heading, --clientRef, --token and --agent.`);
  const payload = { kind };
  if (typeof flags.heading === 'string') payload.heading = argumentText(flags.heading, '--heading');
  if (typeof flags.clientRef === 'string') payload.clientRef = flags.clientRef;
  if (flags.followUp !== undefined) {
    if (typeof flags.followUp !== 'string') throw new Error('--followUp needs the ID of the answered question, for example --followUp a-7.');
    payload.followUp = flags.followUp;
  }
  if (kind === 'question') {
    const raw = readContent(flags, 'raw', 'rawFile');
    const cleaned = readContent(flags, 'cleaned', 'cleanedFile');
    if (raw === undefined || cleaned === undefined) {
      throw new Error("A question needs the user's words and your cleaned version: --raw <text> or --rawFile <path>, and --cleaned <text> or --cleanedFile <path>.");
    }
    payload.rawBody = raw;
    payload.cleanedBody = cleaned;
  } else {
    const body = readContent(flags, 'text', 'file') ?? (rest.length > 1 ? argumentText(rest.slice(1).join(' '), 'The reply') : undefined);
    if (body === undefined) throw new Error('A reply needs --file <path> (- for standard input) or --text "...".');
    payload.body = body;
  }
  await send('/api/entries', payload, agentIdentity(flags));
}

// Hands a file to the user: the server keeps a copy and returns a link that
// downloads it from the page, to be put in a reply or a pinned-document edit.
const MAX_ATTACH_BYTES = 20 * 1024 * 1024;
async function attach(argv) {
  const { flags, rest } = readFlags(argv);
  const source = rest[0];
  if (!source) throw new Error('attach needs a file: attach <path> [--name <download name>].');
  const stat = fs.statSync(source, { throwIfNoEntry: false });
  if (!stat?.isFile()) throw new Error(`${source} is not a file.`);
  if (stat.size > MAX_ATTACH_BYTES) throw new Error(`${source} is ${stat.size} bytes; a file can be at most ${MAX_ATTACH_BYTES}.`);
  const name = typeof flags.name === 'string' ? flags.name : path.basename(source);
  await send('/api/files', { name, content: fs.readFileSync(source).toString('base64') }, agentIdentity(flags));
}

async function progress(argv) {
  const { flags, rest } = readFlags(argv);
  // --wait takes no value, so in `progress --wait "reading"` the text lands on it.
  const waitText = typeof flags.wait === 'string' ? flags.wait : '';
  const text = readContent(flags, 'text', 'file') ?? argumentText([waitText, ...rest].filter(Boolean).join(' '), 'The progress text');
  if (!text.trim()) throw new Error('progress needs what you are doing: progress "reading the outline code".');
  if (!flags.wait) return send('/api/progress', { text }, agentIdentity(flags));
  try {
    await send('/api/progress', { text, wait: true }, agentIdentity(flags));
  } catch (error) {
    // A restarted server drops the open request; say what to do instead of a stack.
    console.log(JSON.stringify({ ok: false, waited: 'lost', error: error.message, next: 'The wait ended without an answer (the server stopped or restarted). If you are still working, send progress --wait again in the background.' }, null, 2));
    process.exitCode = 1;
  }
}

async function messages(argv) {
  const { flags } = readFlags(argv);
  if (typeof flags.beforeHead !== 'string' || !flags.beforeHead) throw new Error('messages needs --beforeHead <hash> from sync.messageBatch.beforeHead or a previous batch.');
  const query = new URLSearchParams({ beforeHead: flags.beforeHead });
  if (flags.limit !== undefined) query.set('limit', String(flags.limit));
  const { base } = await runningBase();
  const response = await fetch(`${base}/api/messages?${query}`);
  const data = await response.json();
  console.log(JSON.stringify(data, null, 2));
  if (!response.ok) process.exitCode = 1;
}

async function inbox(argv) {
  const { flags } = readFlags(argv);
  const identity = agentIdentity(flags);
  try {
    await sendLongPoll('/api/inbox/wait', {
      wait: Boolean(flags.wait), check: Boolean(flags.check), tool: flags.tool, read: flags.read
    }, identity);
  } catch (error) {
    console.log(JSON.stringify({ ok: false, waited: 'lost', error: error.message, next: 'The inbox wait ended because the server stopped or restarted. Run "ineedbetterui inbox --wait" again once the server is running.' }, null, 2));
    process.exitCode = 1;
  }
}

async function outline(argv) {
  const { flags, rest } = readFlags(argv);
  const sub = rest[0] || 'status';
  const { base } = await runningBase();
  if (sub === 'status') {
    const [outlineData, linkData] = await Promise.all([
      (await fetch(`${base}/api/outline`)).json(),
      (await fetch(`${base}/api/outline/link`)).json()
    ]);
    const ok = outlineData?.ok !== false && linkData?.ok !== false;
    console.log(JSON.stringify({
      ok,
      version: outlineData?.version ?? 0,
      items: outlineData?.items || [],
      linked: Boolean(linkData?.linked),
      outlineLink: linkData?.outlineLink || null,
      ...(outlineData?.error ? { error: outlineData.error } : {})
    }, null, 2));
    if (!ok) process.exitCode = 1;
    return;
  }
  if (sub === 'link') {
    const rawPort = flags.port ?? rest[1];
    const port = Number(rawPort);
    if (!Number.isInteger(port) || port < 1 || port > 65_535) {
      throw new Error(`outline link needs --port <port>, for example: ${APP_NAME} outline link --port 41234.`);
    }
    const response = await fetch(`${base}/api/outline/link`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'X-Ineedbetterui-Agent': 'user' },
      body: JSON.stringify({ port })
    });
    const data = await response.json();
    console.log(JSON.stringify(data, null, 2));
    if (!response.ok) process.exitCode = 1;
    return;
  }
  if (sub === 'unlink') {
    const response = await fetch(`${base}/api/outline/link`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'X-Ineedbetterui-Agent': 'user' },
      body: '{}'
    });
    const data = await response.json();
    console.log(JSON.stringify(data, null, 2));
    if (!response.ok) process.exitCode = 1;
    return;
  }
  throw new Error(`Unknown outline command "${sub}". Use "${APP_NAME} outline [status]", "${APP_NAME} outline link --port <port>", or "${APP_NAME} outline unlink".`);
}

function hooks(argv) {
  const { flags, rest } = readFlags(argv);
  const sub = rest[0] || 'status';
  const cliPath = fileURLToPath(import.meta.url);
  if (sub === 'install') {
    const results = installHooks({ cliPath, all: Boolean(flags.all) });
    const status = detectHookStatus();
    console.log(JSON.stringify({ ok: true, action: 'install', results, ...status }, null, 2));
    return;
  }
  if (sub === 'uninstall') {
    const results = uninstallHooks();
    const status = detectHookStatus();
    console.log(JSON.stringify({ ok: true, action: 'uninstall', results, ...status }, null, 2));
    return;
  }
  if (sub === 'status') {
    const status = detectHookStatus();
    console.log(JSON.stringify({ ok: true, ...status }, null, 2));
    return;
  }
  throw new Error(`Unknown hooks command "${sub}". Use "${APP_NAME} hooks [status]", "${APP_NAME} hooks install [--all]", or "${APP_NAME} hooks uninstall".`);
}

async function hook(argv) {
  const [tool, event] = argv;
  if (!tool || !event) {
    console.log('{}');
    return;
  }
  let input = {};
  const raw = readStdin().trim();
  if (raw) {
    try { input = JSON.parse(raw); } catch { input = {}; }
  }
  try {
    const cwd = typeof input?.cwd === 'string' && path.isAbsolute(input.cwd) ? input.cwd : process.cwd();
    const result = await runHookEvent({ tool, event, input, cwd });
    console.log(JSON.stringify(result || {}));
  } catch {
    console.log('{}');
  }
}

function help() {
  console.log(`${APP_NAME} ${packageJson.version}

Usage:
  ${APP_NAME}                    Start (or reuse) the local server for this project
  ${APP_NAME} stop               Stop the server for the project in this folder
  ${APP_NAME} status             Server, registered agents, who is answering and recent entries
  ${APP_NAME} register --model M [--tool T]  Get an agent name and token for this session
  ${APP_NAME} record <kind> ...         Record a question or a reply
  ${APP_NAME} record <kind> --followUp ID ...  Add a later background result to an answered question
  ${APP_NAME} progress "..."            Say what you are doing (not recorded)
  ${APP_NAME} progress --wait "..."     The same, then wait in the background until progress is due
  ${APP_NAME} inbox --wait              Wait in the background for the user's next chat message from the page
  ${APP_NAME} inbox --check --tool T    Check recording hooks for this terminal session
  ${APP_NAME} inbox --read ID           Read a queued browser message in the existing Codex session
  ${APP_NAME} attach <path> [--name N]  Give the user a file: returns a download link for a reply
  ${APP_NAME} outline [status]          Show outline items and port-link status
  ${APP_NAME} outline link --port P     Share the outline from another local ${APP_NAME} port
  ${APP_NAME} outline unlink            Stop sharing and return to this project's own outline
  ${APP_NAME} hooks [status]            Show automatic recording hook status across tools
  ${APP_NAME} hooks install [--all]     Install recording hooks for detected (or --all) tools
  ${APP_NAME} hooks uninstall           Remove recording hooks from tool configs
  ${APP_NAME} hook <tool> <event>       Run a single hook event from stdin JSON
  ${APP_NAME} tutorial           Start a practice server in a new temporary folder
  ${APP_NAME} messages --beforeHead H [--limit N] Request an older message batch
  ${APP_NAME} setup [--yes]      Choose agents, add the skill and recording hooks (--yes asks nothing)
  ${APP_NAME} install            Register the skill for Codex, Claude Code, and Antigravity
  ${APP_NAME} uninstall          Remove skills, hooks, and global packages (transcripts stay in each project)
  ${APP_NAME} --version | --help

Transcripts are kept in <project>/node_modules/.${APP_NAME}/.
Use the skill in an agent session: Codex "$${APP_NAME}", Claude Code "/${APP_NAME}", Antigravity "/${APP_NAME}".`);
}

const [command] = process.argv.slice(2);

try {
  if (process.env.INEEDBETTERUI_SIDE_CHAT === '1' && !['--version', '-v', '--help', '-h', 'help'].includes(command)) {
    throw new Error('This side chat is recorded by its own composer.');
  }
  if (command === '--version' || command === '-v') {
    console.log(packageJson.version);
  } else if (command === '--help' || command === '-h' || command === 'help') {
    help();
  } else if (command === 'install') {
    install();
    banner();
  } else if (command === 'setup') {
    await setup(process.argv.slice(3));
  } else if (command === 'uninstall') {
    uninstall();
  } else if (command === 'stop') {
    await stop();
  } else if (command === 'status') {
    await status();
  } else if (command === 'register') {
    await register(process.argv.slice(3));
  } else if (command === 'record') {
    await record(process.argv.slice(3));
  } else if (command === 'progress') {
    await progress(process.argv.slice(3));
  } else if (command === 'inbox') {
    await inbox(process.argv.slice(3));
  } else if (command === 'attach') {
    await attach(process.argv.slice(3));
  } else if (command === 'outline') {
    await outline(process.argv.slice(3));
  } else if (command === 'hooks') {
    hooks(process.argv.slice(3));
  } else if (command === 'hook') {
    await hook(process.argv.slice(3));
  } else if (command === 'messages') {
    await messages(process.argv.slice(3));
  } else if (command === 'tutorial') {
    tutorial();
  } else if (command === 'postinstall') {
    // npm runs this after every install. Register skills only for global installs,
    // and never fail the npm install because of it.
    if (process.env.npm_config_global === 'true') {
      try {
        install();
      } catch (error) {
        console.warn(`[${APP_NAME}] Skill registration failed: ${error.message}\nRun "${APP_NAME} install" to retry.`);
      }
      banner(true);
    }
  } else if (process.argv.includes('--broadcast')) {
    throw new Error(`${APP_NAME} provides local mode only. LAN sharing is the separate ${packageJson.name}-broadcast package: install it with "npm i -g ${packageJson.name}-broadcast", or ask your AI to turn on broadcast.`);
  } else if ((command === undefined || command === 'start') && process.argv.length <= 3) {
    const { startProjectServer } = await import(pathToFileURL(serverPath).href);
    await startProjectServer();
  } else {
    help();
    process.exitCode = 1;
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
