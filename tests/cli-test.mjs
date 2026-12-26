// End-to-end check of the npm package: pack, global install into a temporary
// prefix, skill registration, start/stop and uninstall.
// Every user folder is redirected to a temporary directory.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createResults } from './helpers/results.mjs';
import { removeTemp } from './helpers/temp.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const isWindows = process.platform === 'win32';
const version = JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8')).version;
const { check, finish } = createResults({ jsonDetails: true });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'inbu-cli-')));
const dirs = Object.fromEntries(['home', 'home2', 'home3', 'codex', 'prefix', 'project', 'project2'].map(name => [name, path.join(tmp, name)]));
for (const dir of Object.values(dirs)) fs.mkdirSync(dir, { recursive: true });

// npm publish passes its options, such as --dry-run, to scripts as npm_config_*; the test's own npm runs must not inherit them.
const inherited = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^npm_config_/i.test(key)));
// A fresh npm cache makes npm check for a newer npm; when that check wins the
// race it prints a notice after the JSON of `npm pack --json`, which then fails to parse.
const baseEnv = { ...inherited, USERPROFILE: dirs.home, HOME: dirs.home, CODEX_HOME: dirs.codex, npm_config_cache: path.join(tmp, 'npm-cache'), npm_config_update_notifier: 'false' };
// A token from the shell running the tests would make every "no token" case pass as an agent.
delete baseEnv.INEEDBETTERUI_TOKEN;
const quote = value => (/[\s"]/.test(value) ? `"${value.replace(/"/g, '\\"')}"` : value);

function run(command, args, options = {}) {
  const result = isWindows
    ? spawnSync([command, ...args].map(quote).join(' '), { encoding: 'utf8', shell: true, env: baseEnv, ...options })
    : spawnSync(command, args, { encoding: 'utf8', env: baseEnv, ...options });
  return { code: result.status, out: `${result.stdout || ''}${result.stderr || ''}` };
}

const projectRecords = path.join(dirs.project, 'node_modules', '.ineedbetterui');
const codexSkill = home => path.join(home, '.agents', 'skills', 'ineedbetterui');
const claudeSkill = home => path.join(home, '.claude', 'skills', 'ineedbetterui');
const antigravitySkill = home => path.join(home, '.gemini', 'config', 'skills', 'ineedbetterui');
const bin = isWindows ? path.join(dirs.prefix, 'ineedbetterui.cmd') : path.join(dirs.prefix, 'bin', 'ineedbetterui');
let server = null;

try {
  // ---------- package contents ----------
  // A private file is placed in the skill folder so the exclusion is tested
  // even where no *.private.* file happens to exist.
  const probe = path.join(repo, 'plugins', 'ineedbetterui', 'skills', 'ineedbetterui', 'references', 'probe.ko.private.md');
  fs.writeFileSync(probe, 'private probe\n');
  const dryRun = run('npm', ['pack', '--dry-run', '--json'], { cwd: repo });
  fs.rmSync(probe, { force: true });
  let packed = [];
  try { packed = JSON.parse(dryRun.out.slice(dryRun.out.indexOf('['))) [0].files.map(file => file.path.replace(/\\/g, '/')); } catch {}
  const required = ['plugins/ineedbetterui/skills/ineedbetterui/tutorial.mjs', 'plugins/ineedbetterui/skills/ineedbetterui/references/tutorial.md', 'package.json', 'LICENSE', 'bin/ineedbetterui.mjs', 'plugins/ineedbetterui/skills/ineedbetterui/SKILL.md', 'plugins/ineedbetterui/skills/ineedbetterui/ineedbetterui.mjs', 'plugins/ineedbetterui/skills/ineedbetterui/references/reference.md', 'plugins/ineedbetterui/skills/ineedbetterui/references/broadcast.md', 'plugins/ineedbetterui/skills/ineedbetterui/lib/paths.mjs', 'plugins/ineedbetterui/skills/ineedbetterui/ui/page.html', 'plugins/ineedbetterui/skills/ineedbetterui/ui/page.css', 'plugins/ineedbetterui/skills/ineedbetterui/ui/markdown.js', 'plugins/ineedbetterui/skills/ineedbetterui/ui/entries.js', 'plugins/ineedbetterui/skills/ineedbetterui/ui/settings.js', 'plugins/ineedbetterui/skills/ineedbetterui/ui/layout.js', 'plugins/ineedbetterui/skills/ineedbetterui/ui/transcript.js', 'plugins/ineedbetterui/skills/ineedbetterui/ui/page.js'];
  check('package includes bin, skill, server and reference', required.every(file => packed.includes(file)), packed);
  check('package excludes tests, tester, broadcast source and private files', !packed.some(file => /^(tests|tester|packages|scripts|dist|\.github)\/|\.private\./.test(file)), packed);
  check('npm includes only the product skill', JSON.stringify([...new Set(packed.filter(file => file.startsWith('plugins/ineedbetterui/skills/')).map(file => file.split('/')[3]))].sort()) === JSON.stringify(['ineedbetterui']) && !packed.some(file => file.startsWith('.agents/') || file.startsWith('.claude/') || file.includes('ineedbetterui-dev')), packed);
  check('npm includes skill UI metadata', packed.includes('plugins/ineedbetterui/skills/ineedbetterui/agents/openai.yaml'), packed);
  check('npm package has no QR encoder', !packed.some(file => file.endsWith('/qr.mjs')), packed);

  const pack = run('npm', ['pack', '--pack-destination', tmp, '--silent'], { cwd: repo });
  const tgz = path.join(tmp, pack.out.trim().split(/\r?\n/).pop());
  check('npm pack creates a tarball', fs.existsSync(tgz), pack.out);

  // ---------- global install runs postinstall ----------
  const install = run('npm', ['install', '-g', '--prefix', dirs.prefix, tgz, '--no-audit', '--no-fund']);
  check('global install succeeds and creates the command', install.code === 0 && fs.existsSync(bin), install.out);
  check('postinstall registers the skill for Codex', fs.existsSync(path.join(codexSkill(dirs.home), 'SKILL.md')) && fs.existsSync(path.join(codexSkill(dirs.home), 'ineedbetterui.mjs')) && fs.existsSync(path.join(codexSkill(dirs.home), '.ineedbetterui-install.json')), install.out);
  check('postinstall registers the skill for Claude Code', fs.existsSync(path.join(claudeSkill(dirs.home), 'SKILL.md')) && fs.existsSync(path.join(claudeSkill(dirs.home), 'references', 'reference.md')), install.out);
  check('postinstall registers the skill for Antigravity', fs.existsSync(path.join(antigravitySkill(dirs.home), 'SKILL.md')) && fs.existsSync(path.join(antigravitySkill(dirs.home), 'references', 'reference.md')) && fs.existsSync(path.join(antigravitySkill(dirs.home), '.ineedbetterui-install.json')), install.out);
  check('global install ships the tutorial inside the product skill', fs.existsSync(path.join(codexSkill(dirs.home), 'tutorial.mjs')) && fs.existsSync(path.join(claudeSkill(dirs.home), 'references', 'tutorial.md')), install.out);
  check('global install copies UI metadata and excludes the development skill', ['.agents', '.claude'].every(tool => fs.existsSync(path.join(dirs.home, tool, 'skills', 'ineedbetterui', 'agents', 'openai.yaml')) && !fs.existsSync(path.join(dirs.home, tool, 'skills', 'ineedbetterui-dev'))), install.out);
  check('postinstall does not touch the Codex config', !fs.existsSync(path.join(dirs.codex, 'config.toml')));

  const versionOut = run(bin, ['--version']);
  check('ineedbetterui --version prints the package version', versionOut.out.trim() === version, versionOut.out);

  const unavailable = run(bin, ['--broadcast'], { cwd: dirs.project });
  check('npm CLI refuses broadcast and gives the broadcast package install command', unavailable.code === 1 && unavailable.out.includes('npm i -g @jace-s/ineedbetterui-broadcast'), unavailable.out);

  // ---------- a folder we did not create is never overwritten ----------
  const foreign = claudeSkill(dirs.home2);
  fs.mkdirSync(foreign, { recursive: true });
  fs.writeFileSync(path.join(foreign, 'SKILL.md'), 'user content');
  const skip = run(bin, ['install'], { env: { ...baseEnv, USERPROFILE: dirs.home2, HOME: dirs.home2 } });
  check('install skips a same-named skill folder it did not create', fs.readFileSync(path.join(foreign, 'SKILL.md'), 'utf8') === 'user content' && /skipped/.test(skip.out), skip.out);

  // ---------- the banner points at the manual ----------
  const homepage = JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8')).homepage;
  // Block lettering on a UTF-8 console, the framed ASCII one anywhere else.
  check('install ends with a banner that links the manual', skip.out.includes(homepage) && /█|\+-{10}/.test(skip.out), skip.out);

  // ---------- status before anything is recorded ----------
  const cold = JSON.parse(run(bin, ['status'], { cwd: dirs.project }).out);
  check('status with no server says so instead of failing', cold.server.running === false && /Start it with/.test(cold.next), cold);
  const noAgent = run(bin, ['record', 'report', '--text', 'x'], { cwd: dirs.project });
  check('recording with no agent registered says to register first', noAgent.code !== 0 && /register --model/.test(noAgent.out), noAgent.out);
  const unknownOption = run(bin, ['--no-broadcast'], { cwd: dirs.project });
  check('starting with an unknown option prints the help and fails', unknownOption.code !== 0 && /Usage:/.test(unknownOption.out) && !/listening on/.test(unknownOption.out), unknownOption.out);

  // ---------- start and stop through the command ----------
  let output = '';
  server = isWindows
    ? spawn(quote(bin), { cwd: dirs.project, env: baseEnv, shell: true })
    : spawn(bin, [], { cwd: dirs.project, env: baseEnv });
  server.stdout.on('data', chunk => { output += chunk; });
  server.stderr.on('data', chunk => { output += chunk; });
  for (let attempt = 0; attempt < 100 && !/listening on http:\/\/127\.0\.0\.1:\d+/.test(output); attempt += 1) await sleep(100);
  const port = Number(/listening on http:\/\/127\.0\.0\.1:(\d+)/.exec(output)?.[1]);
  const health = port ? await (await fetch(`http://127.0.0.1:${port}/api/health`)).json() : null;
  check('ineedbetterui starts the server for the current folder', health?.app === 'ineedbetterui', output);
  const ignoreFile = path.join(projectRecords, '.gitignore');
  check('records go to node_modules/.ineedbetterui with a .gitignore', fs.existsSync(ignoreFile) && fs.readFileSync(ignoreFile, 'utf8') === '*\n' && fs.existsSync(path.join(projectRecords, 'project.json')), output);

  // ---------- recording through the command ----------
  // What an agent used to spend on a URL, a header, JSON quoting and, on
  // Windows, an encoding trap: the point is that awkward text survives it.
  const registered = JSON.parse(run(bin, ['register', '--model', 'claude-opus-5'], { cwd: dirs.project }).out);
  check('register gives a name from the model and a token', /^claude-[a-z]+$/.test(registered.agent) && typeof registered.token === 'string', registered);
  const withToken = { cwd: dirs.project, env: { ...baseEnv, INEEDBETTERUI_TOKEN: registered.token } };
  const awkward = 'C:\\Users\\"a b"\\x.txt 경로와 "따옴표"';
  // Text a shell would mangle goes in a file, which is why the flags take one.
  const questionFile = path.join(dirs.project, 'question.txt');
  fs.writeFileSync(questionFile, awkward, 'utf8');
  const asked = JSON.parse(run(bin, ['record', 'question', '--rawFile', questionFile, '--cleaned', 'Asking about the path.'], withToken).out);
  check('record question from a file keeps quotes, backslashes and non-ASCII exactly', asked.entry?.body === 'Asking about the path.' && fs.readFileSync(path.join(dirs.project, 'node_modules', '.ineedbetterui', 'transcript.jsonl'), 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)).some(event => event.rawBody === awkward), asked.entry);
  const replyFile = path.join(dirs.project, 'reply.md');
  const replyText = '한 줄\n\n```js\nconst re = /a\\b//;\n```\n';
  fs.writeFileSync(replyFile, replyText, 'utf8');
  check('progress is sent for the open answer and not recorded', JSON.parse(run(bin, ['progress', '읽는 중입니다'], withToken).out).written === false);
  // A shell that re-encoded an argument leaves U+FFFD (or a lone surrogate on
  // Windows); the command says so instead of showing the user a broken line.
  const brokenProgress = run(bin, ['progress', '�� 중입니다'], withToken);
  check('progress with a broken argument sends nothing and says to use --file -', brokenProgress.code !== 0 && /arrived broken \(U\+FFFD U\+FFFD/.test(brokenProgress.out) && /--file -/.test(brokenProgress.out), brokenProgress.out);
  const pipedProgress = run(bin, ['progress', '--file', '-'], { ...withToken, input: '테스트 실행 중' });
  check('progress from standard input keeps non-ASCII exactly', JSON.parse(pipedProgress.out).state?.answering?.progress === '테스트 실행 중', pipedProgress.out);
  const replied = JSON.parse(run(bin, ['record', 'report', '--file', replyFile], withToken).out);
  check('record report takes the body from a file, unchanged', replied.entry?.body === replyText, replied.entry);
  const attachedOut = run(bin, ['attach', replyFile, '--name', '결과.md'], withToken);
  const attachedFile = JSON.parse(attachedOut.out).file || {};
  check('attach uploads a file and returns its download link', attachedOut.code === 0 && attachedFile.name === '결과.md' && attachedFile.markdown?.startsWith('[결과.md](/api/files/'), attachedOut.out);
  check('the attached file downloads unchanged', (await (await fetch(`http://127.0.0.1:${port}${attachedFile.url}`)).text()) === replyText);
  check('attach refuses a path that is not a file', run(bin, ['attach', dirs.project], withToken).code !== 0);
  const olderMessages =JSON.parse(run(bin, ['messages', '--beforeHead', replied.sync.head], withToken).out);
  check('messages CLI fetches earlier text entries by head hash', olderMessages.batch?.count === 1 && olderMessages.batch.messages[0].id === asked.entry.id && olderMessages.batch.messages[0].kind === 'question', olderMessages.batch);
  const unknownFlag = run(bin, ['record', 'question', '--turn', '7', '--raw', 'old style', '--cleaned', 'Old style.'], withToken);
  check('record refuses an option it does not take and saves nothing', unknownFlag.code !== 0 && /--turn/.test(unknownFlag.out), unknownFlag.out);
  run(bin, ['record', 'question', '--raw', 'old style', '--cleaned', 'Old style.'], withToken);
  run(bin, ['record', 'report', '--text', 'old style answer'], withToken);
  const refusedReply = run(bin, ['record', 'report', '--text', 'second'], withToken);
  check('a reply with no question waiting is refused with a non-zero exit code', refusedReply.code !== 0 && /No question is waiting/.test(refusedReply.out), refusedReply.out);
  // Without a token nothing is guessed, even with a single agent: a new
  // conversation would otherwise be recorded under that agent's name.
  run(bin, ['record', 'question', '--raw', 'next', '--cleaned', 'Next question.'], withToken);
  const noToken = run(bin, ['record', 'report', '--text', 'answer'], { cwd: dirs.project });
  check('without a token the write is refused even with one agent, and says how to get one', noToken.code !== 0 && /register --model/.test(noToken.out) && /status/.test(noToken.out), noToken.out);
  const named = run(bin, ['record', 'report', '--text', 'answer', '--agent', registered.agent], { cwd: dirs.project });
  check('--agent names an agent explicitly and is recorded as it', named.code === 0 && JSON.parse(named.out).entry?.agent === registered.agent && JSON.parse(named.out).identity === undefined, named.out);
  const wrongAgent = run(bin, ['record', 'report', '--text', 'x', '--agent', 'nobody-here'], { cwd: dirs.project });
  check('an unknown --agent name is refused and points at status', wrongAgent.code !== 0 && /status/.test(wrongAgent.out), wrongAgent.out);

  const state = JSON.parse(run(bin, ['status'], { cwd: dirs.project }).out);
  check('status gives back the token, the name and how far the agent got', state.agents[0]?.token === registered.token && state.agents[0].name === registered.agent && state.agents[0].questions === 3 && state.agents[0].lastTurn === undefined, state.agents);
  check('status says the server is running and that nobody is answering', state.server.running === true && state.answering.open === false && state.turn === undefined && /Record every user message/.test(state.next) && !/turn/i.test(state.next), { server: state.server, next: state.next });
  check('status shows the last entries with their bodies', state.recent.at(-1)?.kind === 'report' && state.recent.length >= 3 && state.recent.every(entry => typeof entry.body === 'string'), state.recent);

  const second = JSON.parse(run(bin, ['register', '--model', 'gpt-5-codex'], { cwd: dirs.project }).out);
  check('a second agent of another model gets its own name', second.agent !== registered.agent && /^gpt-[a-z]+$/.test(second.agent), second);
  const stuck = run(bin, ['record', 'report', '--text', 'x'], { cwd: dirs.project });
  check('with several agents the write without a token is refused too', stuck.code !== 0 && /No token/.test(stuck.out), stuck.out);
  run(bin, ['record', 'question', '--raw', 'q3', '--cleaned', 'Q3.'], withToken);
  const unnamedReply = run(bin, ['record', 'report', '--text', 'answer 3'], { cwd: dirs.project });
  check('an unidentified reply is not given to the agent answering', unnamedReply.code !== 0 && /No token/.test(unnamedReply.out), unnamedReply.out);
  run(bin, ['record', 'report', '--text', 'answer 3'], withToken);

  // Heads pile up one per token; the tokens of forgotten agents are cleared
  // once the file has grown, so a long-lived project does not keep them for good.
  const headsFile = path.join(projectRecords, 'cli-heads.json');
  const stale = Object.fromEntries(Array.from({ length: 120 }, (unused, index) => [`gone-token-${index}`, 'a'.repeat(16)]));
  fs.writeFileSync(headsFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(headsFile, 'utf8')), ...stale }), 'utf8');
  run(bin, ['record', 'question', '--raw', 'q4', '--cleaned', 'Q4.'], withToken);
  const heads = JSON.parse(fs.readFileSync(headsFile, 'utf8'));
  check('heads of forgotten agents are cleared once the file has grown', Object.keys(heads).every(token => token === registered.token || token === second.token) && heads[registered.token], Object.keys(heads).length);

  const stopOut = run(bin, ['stop'], { cwd: dirs.project });
  await sleep(500);
  let stillUp = true;
  try { await fetch(`http://127.0.0.1:${port}/api/health`); } catch { stillUp = false; }
  const recordFiles = fs.existsSync(projectRecords) ? fs.readdirSync(projectRecords) : [];
  const projectInfo = JSON.parse(fs.readFileSync(path.join(projectRecords, 'project.json'), 'utf8'));
  check('ineedbetterui stop stops it and clears the server entry and open.html', /Stopped/.test(stopOut.out) && !stillUp && projectInfo.server === undefined && !recordFiles.includes('open.html') && !recordFiles.some(name => name.startsWith('server-')), { out: stopOut.out, projectInfo, recordFiles });
  check('ineedbetterui stop with no server says so', /No running/.test(run(bin, ['stop'], { cwd: dirs.project }).out));

  // ---------- a project-local install does not register skills ----------
  run('npm', ['init', '-y'], { cwd: dirs.project2 });
  const local = run('npm', ['install', tgz, '--no-audit', '--no-fund'], { cwd: dirs.project2, env: { ...baseEnv, USERPROFILE: dirs.home3, HOME: dirs.home3 } });
  check('project-local install does not register skills', local.code === 0 && !fs.existsSync(claudeSkill(dirs.home3)) && !fs.existsSync(codexSkill(dirs.home3)) && !fs.existsSync(antigravitySkill(dirs.home3)), local.out);

  // ---------- uninstall ----------
  // CODEX_HOME names the folder Codex reads, so its hooks belong there.
  const codexHooks = () => fs.readFileSync(path.join(dirs.codex, 'hooks.json'), 'utf8');
  const hooksInstall = run(bin, ['hooks', 'install', '--all']);
  check('hooks install writes to the folder CODEX_HOME names', codexHooks().includes('hook codex Stop') && !fs.existsSync(path.join(dirs.home, '.codex')), hooksInstall.out);
  const remove = run(bin, ['uninstall']);
  check('uninstall removes all skill folders', !fs.existsSync(codexSkill(dirs.home)) && !fs.existsSync(claudeSkill(dirs.home)) && !fs.existsSync(antigravitySkill(dirs.home)), remove.out);
  check('uninstall removes installed hooks', !fs.readFileSync(path.join(dirs.home, '.claude', 'settings.json'), 'utf8').includes('ineedbetterui') && !codexHooks().includes('ineedbetterui') && !fs.readFileSync(path.join(dirs.home, '.gemini', 'config', 'hooks.json'), 'utf8').includes('ineedbetterui'), remove.out);
  check('uninstall removes the global command', remove.code === 0 && !fs.existsSync(bin), remove.out);
  check('uninstall keeps the project records', fs.existsSync(path.join(projectRecords, 'project.json')), remove.out);
} finally {
  if (server && server.exitCode === null) server.kill();
  await sleep(400);
  await removeTemp(tmp);
}

finish();
