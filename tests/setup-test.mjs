// "ineedbetterui setup": the questions, the choices it keeps, and a run through
// npx against a local npm registry, in throwaway home folders.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createResults } from './helpers/results.mjs';
import { removeTemp } from './helpers/temp.mjs';
import { createScreen } from './helpers/terminal-screen.mjs';
import { readSetupChoice, removeSetupChoice } from '../plugins/ineedbetterui/skills/ineedbetterui/lib/setup-choice.mjs';
import { isTemporaryPackage, parseSetupOptions, runSetup } from '../plugins/ineedbetterui/skills/ineedbetterui/lib/setup.mjs';
import { installSkillTargets } from '../plugins/ineedbetterui/skills/ineedbetterui/lib/skill-install.mjs';
import { wrapText } from '../plugins/ineedbetterui/skills/ineedbetterui/lib/terminal-prompts.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const isWindows = process.platform === 'win32';
const { version } = JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8'));
const { check, finish } = createResults({ jsonDetails: true });
const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'inbu-setup-')));
const usualHome = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };

function useHome(name, folders = []) {
  const home = path.join(tmp, name);
  for (const folder of ['', ...folders]) fs.mkdirSync(path.join(home, folder), { recursive: true });
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  return home;
}

const skillSource = path.join(repo, 'plugins/ineedbetterui/skills/ineedbetterui');
const skillFolders = { Codex: '.agents/skills', 'Claude Code': '.claude/skills', Antigravity: '.gemini/config/skills' };
const targets = (home, name) => Object.entries(skillFolders).map(([tool, dir]) => ({ tool, dir: path.join(home, dir, name), usage: `/${name}`, source: skillSource }));
const hasSkill = (home, tool) => fs.existsSync(path.join(home, skillFolders[tool], 'ineedbetterui', 'SKILL.md'));
const hookFiles = { codex: '.codex/hooks.json', claude: '.claude/settings.json', antigravity: '.gemini/config/hooks.json' };
const hasHooks = (home, tool) => fs.existsSync(path.join(home, hookFiles[tool])) && fs.readFileSync(path.join(home, hookFiles[tool]), 'utf8').includes('ineedbetterui.mjs');

const [ENTER, UP, DOWN, RIGHT, SPACE, CTRL_C, ESC] = ['\r', '\u001b[A', '\u001b[B', '\u001b[C', ' ', '\u0003', '\u001b'];

// answers: the keys for each question, pressed one by one when it appears; null ends the input.
async function setup(home, { answers, args = {}, modules = path.join(tmp, 'empty-modules'), npm, terminal } = {}) {
  const npmCalls = [];
  const pending = [...(answers || [])];
  const seen = [];
  let text = '';
  let asked = '';
  let keys = [];
  const press = () => {
    if (!keys.length) return;
    const key = keys.shift();
    if (key === null) screen.input.end(); else screen.input.write(key);
    setImmediate(press);
  };
  const screen = createScreen({
    ...terminal,
    onChange: () => {
      const now = screen.text();
      if (seen.at(-1) !== now) seen.push(now);
      const question = now.match(/^[◆*] {2}(.+)$/m)?.[1];
      if (!question || question === asked) return;
      asked = question;
      keys = [...(pending.shift() || [])];
      setImmediate(press);
    }
  });
  const log = console.log;
  console.log = line => { text += `${line}\n`; };
  let code;
  let error = '';
  try {
    code = await runSetup({
      options: parseSetupOptions({ flags: args, rest: [] }), packageRoot: repo, version,
      skills: targets(home, 'ineedbetterui'), broadcastSkills: targets(home, 'ineedbetterui-broadcast'),
      input: screen.input, output: screen.output, interactive: Boolean(answers), logo: (unicode, columns) => [`logo ${unicode} ${columns}`],
      npm: call => {
        npmCalls.push(call);
        if (call[0] === 'root') return { status: 0, stdout: `${modules}\n`, stderr: '' };
        return npm ? npm(call) : { status: 1, stdout: '', stderr: 'no network' };
      }
    });
  } catch (caught) { error = caught.message; } finally { console.log = log; }
  const { raw, cursorShown } = screen.state();
  return { code, error, text: text + screen.text(), seen: seen.join('\n=====\n'), npmCalls, left: pending.length, restored: !raw && cursorShown };
}

// The registry answers inside this process, so commands must not block it.
function run(command, args, options) {
  return new Promise(resolve => {
    const quote = value => (/[\s"]/.test(value) ? `"${value.replace(/"/g, '\\"')}"` : value);
    const child = isWindows
      ? spawn([`${command}.cmd`, ...args].map(quote).join(' '), { shell: true, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], ...options })
      : spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], ...options });
    let out = '';
    child.stdout.on('data', chunk => { out += chunk; });
    child.stderr.on('data', chunk => { out += chunk; });
    child.on('close', code => resolve({ code, out }));
  });
}

let registry = null;
try {
  // ---------- options ----------
  const refused = (flags, rest = []) => { try { parseSetupOptions({ flags, rest }); return ''; } catch (error) { return error.message; } };
  check('setup refuses options it does not know and contradictory ones',
    /Unknown/.test(refused({ all: true })) && /Unknown/.test(refused({}, ['codex'])) && /"cursor"/.test(refused({ tools: 'codex,cursor' })) &&
    /--tools takes/.test(refused({ tools: true })) && /either/.test(refused({ hooks: true, 'no-hooks': true })) && /no value/.test(refused({ yes: 'codex' })));
  const npx = path.join(tmp, 'cache', '_npx', 'abc', 'node_modules', '@jace-s', 'ineedbetterui');
  check('a copy run by npx or found in the project is temporary, a global one is not',
    isTemporaryPackage(npx, tmp) && isTemporaryPackage(path.join(tmp, 'app/node_modules/@jace-s/ineedbetterui'), path.join(tmp, 'app/src')) &&
    !isTemporaryPackage(path.join(tmp, 'prefix/node_modules/@jace-s/ineedbetterui'), path.join(tmp, 'app')) && !isTemporaryPackage(repo, repo));

  // ---------- the questions ----------
  {
    const home = useHome('defaults', ['.codex', '.claude']);
    fs.writeFileSync(path.join(home, hookFiles.claude), JSON.stringify({ theme: 'dark', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo other-app' }] }] } }));
    const first = await setup(home, { answers: [[ENTER], [ENTER], [ENTER], [ENTER]] });
    check('Enter on every question sets up the agents found on this computer with hooks',
      first.code === 0 && first.left === 0 && hasSkill(home, 'Codex') && hasSkill(home, 'Claude Code') && !hasSkill(home, 'Antigravity') &&
      hasHooks(home, 'codex') && hasHooks(home, 'claude') && !hasHooks(home, 'antigravity'), first);
    check('LAN sharing is not installed unless asked for', !first.npmCalls.some(call => call[0] === 'install'), first.npmCalls);
    const settings = fs.readFileSync(path.join(home, hookFiles.claude), 'utf8');
    check('setup keeps other settings and hooks', settings.includes('"dark"') && settings.includes('echo other-app'), settings);
    check('the plan names the files before asking to continue', first.text.indexOf('~/.claude/settings.json') > 0 && first.text.indexOf('~/.claude/settings.json') < first.text.indexOf('Continue?'), first.text);
    check('setup ends with the restart and the Codex approval', /Restart Codex and Claude Code/.test(first.text) && /approve the hooks/.test(first.text), first.text);

    check('an answered question folds to its answer and nothing of the open one is left', /◇ {2}Which agents do you use\?\n│ {2}Codex, Claude Code\n│\n◇ {2}Install the recording hooks\?\n│ {2}Yes\n│\n◇ {2}Install LAN sharing\?\n│ {2}No\n/.test(first.text) &&
      !/enter confirm|[◆❯]/.test(first.text), first.text);
    check('the terminal gets its cursor and normal keys back', first.restored, first);

    // From Codex and Claude Code: clear all, try to go on, then pick Codex and Antigravity.
    const second = await setup(home, { answers: [['a', 'a', ENTER, SPACE, UP, SPACE, DOWN, DOWN, SPACE, SPACE, ENTER], ['x', RIGHT, ENTER], [ENTER], ['y']] });
    check('the list needs one agent, and other keys do nothing', second.left === 0 && /Select at least one agent/.test(second.seen) && /Codex, Antigravity/.test(second.text), second);
    check('running setup again moves to the new choice', second.code === 0 && hasSkill(home, 'Codex') && hasSkill(home, 'Antigravity') && !hasSkill(home, 'Claude Code') &&
      !hasHooks(home, 'codex') && !hasHooks(home, 'claude') && !hasHooks(home, 'antigravity') &&
      fs.readFileSync(path.join(home, hookFiles.claude), 'utf8').includes('echo other-app'), second);
    check('the plan says what a new choice removes', /Remove the skill and hooks from Claude Code/.test(second.text), second.text);

    const log = console.log;
    const lines = [];
    console.log = line => lines.push(line);
    try { installSkillTargets(targets(home, 'ineedbetterui'), { owner: 'ineedbetterui', version, coreRoot: repo }); } finally { console.log = log; }
    check('an update installs only into the chosen agents', !hasSkill(home, 'Claude Code') && lines.some(line => /Claude Code: skipped, not chosen/.test(line)), lines);
    removeSetupChoice();
    check('without a choice every agent counts as chosen', readSetupChoice() === null && !fs.existsSync(path.join(home, '.ineedbetterui')));
  }

  // ---------- nothing changes without consent ----------
  for (const [name, answers] of [
    ['declined', [[ENTER], [ENTER], [ENTER], ['n']]], ['stopped with Ctrl+C', [[ENTER], [CTRL_C]]],
    ['stopped with Esc', [[ESC]]], ['cut off from its input', [[ENTER], [ENTER], [null]]]
  ]) {
    const home = useHome(`cancel-${name}`, ['.claude']);
    const cancelled = await setup(home, { answers });
    check(`nothing changes when setup is ${name}`, cancelled.code === 1 && /Nothing was changed/.test(cancelled.text) && cancelled.restored && !hasSkill(home, 'Claude Code') && !hasHooks(home, 'claude') && !readSetupChoice(), cancelled);
  }
  {
    const home = useHome('no-terminal', ['.claude']);
    const planned = await setup(home);
    check('without a terminal or --yes setup only shows the plan', /This would:/.test(planned.text) && /Add --yes/.test(planned.error) && !hasSkill(home, 'Claude Code') && !hasHooks(home, 'claude'), planned);
    const accepted = await setup(home, { args: { yes: true, tools: 'antigravity,codex', 'no-hooks': true } });
    check('--yes with options sets up exactly those', accepted.code === 0 && hasSkill(home, 'Codex') && hasSkill(home, 'Antigravity') && !hasSkill(home, 'Claude Code') && !hasHooks(home, 'codex') &&
      JSON.stringify(readSetupChoice()) === JSON.stringify({ tools: ['codex', 'antigravity'], hooks: false }), accepted);
    const emptyHome = useHome('no-agents');
    check('--yes with no agent on the computer asks for --tools', /--tools/.test((await setup(emptyHome, { args: { yes: true } })).error));
  }

  // ---------- the screen ----------
  {
    const home = useHome('사용자-narrow', ['.codex', '.claude']);
    const enter = [[ENTER], [RIGHT, RIGHT, ENTER], [ENTER], [ENTER]];
    const narrow = await setup(home, { answers: enter, terminal: { columns: 44 } });
    const lines = narrow.text.split('\n');
    check('a narrow terminal is redrawn without leftovers', narrow.code === 0 && lines.filter(line => line.includes('Install the recording hooks?')).length === 1 &&
      !/[◆❯]/.test(narrow.text) && lines.every(line => line.length <= 44), narrow.text);
    const wide = await setup(home, { answers: enter, terminal: { symbolWidth: 2 } });
    check('a console that draws the symbols too wide gets plain ASCII', wide.code === 0 && /logo false/.test(wide.text) && /> \[x\] Codex/.test(wide.seen) &&
      /\(\*\) Yes/.test(wide.seen) && !/[^\x00-\x7f\uac00-\ud7a3]/.test(wide.text.replace(/.*logo false/s, 'logo false')), wide.text);
    const silent = await setup(home, { answers: enter, terminal: { answersCursor: false } });
    check('a terminal that does not say where its cursor is still gets the questions', silent.code === 0 && silent.left === 0, silent.text);
    check('long lines break at spaces, keep their indent and never pass the width',
      JSON.stringify(wrapText('  one two three', 9)) === JSON.stringify(['  one two', '  three']) && JSON.stringify(wrapText('a/bcdefgh', 4)) === JSON.stringify(['a/bc', 'defg', 'h']) &&
      JSON.stringify(wrapText('가나다', 4)) === JSON.stringify(['가나', '다']) && JSON.stringify(wrapText('', 5)) === JSON.stringify(['']));
  }

  // ---------- failures ----------
  {
    const home = useHome('broken', ['.codex', '.claude']);
    fs.writeFileSync(path.join(home, hookFiles.codex), '{ not json');
    const partial = await setup(home, { args: { yes: true, broadcast: true } });
    check('one unreadable settings file and a failed npm install are named, and the rest is done',
      partial.code === 1 && /Could not add the Codex hooks/.test(partial.text) && /Could not install the LAN sharing package/.test(partial.text) && /no network/.test(partial.text) &&
      hasHooks(home, 'claude') && fs.readFileSync(path.join(home, hookFiles.codex), 'utf8') === '{ not json', partial);
    const shown = await setup(home, { answers: [[ENTER], [ENTER], ['y'], [ENTER]] });
    check('the screen names what failed as well', shown.code === 1 && /Setup is not complete/.test(shown.text) && /Could not add the Codex hooks/.test(shown.text) && /no network/.test(shown.text) && shown.restored, shown.text);
    const linked = useHome('linked', ['.claude/skills', '.codex']);
    fs.mkdirSync(path.join(linked, '.claude/skills/ineedbetterui'));
    fs.writeFileSync(path.join(linked, '.claude/skills/ineedbetterui/SKILL.md'), 'copied by npx skills');
    const kept = await setup(linked, { args: { yes: true } });
    check('a skill copied by another tool is kept and still gets the hooks', kept.code === 0 && hasHooks(linked, 'claude') &&
      fs.readFileSync(path.join(linked, '.claude/skills/ineedbetterui/SKILL.md'), 'utf8') === 'copied by npx skills', kept);
  }

  // ---------- npx, as a new user runs it ----------
  {
    const home = useHome('npx', ['.claude', '.codex']);
    const prefix = path.join(tmp, 'prefix');
    const project = path.join(tmp, 'project');
    const stub = path.join(tmp, 'stub');
    for (const dir of [prefix, project, stub]) fs.mkdirSync(dir);
    const stubPackage = { name: '@jace-s/ineedbetterui-broadcast', version, type: 'module' };
    fs.writeFileSync(path.join(stub, 'package.json'), JSON.stringify(stubPackage));
    fs.writeFileSync(path.join(stub, 'ineedbetterui.mjs'), 'console.log(`stub broadcast ${process.argv[2]}`);\n');
    const inherited = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^npm_config_/i.test(key)));
    const env = { ...inherited, npm_config_cache: path.join(tmp, 'npm-cache'), npm_config_update_notifier: 'false', npm_config_audit: 'false', npm_config_fund: 'false', npm_config_prefix: prefix };
    const packed = await Promise.all([repo, stub].map(cwd => run('npm', ['pack', '--silent', '--pack-destination', tmp], { cwd, env })));
    const packages = [JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8')), stubPackage]
      .map((manifest, index) => ({ manifest, file: packed[index].out.trim().split(/\r?\n/).pop() }));
    registry = http.createServer((req, res) => {
      const base = `http://127.0.0.1:${registry.address().port}`;
      const tarball = packages.find(({ file }) => req.url === `/${file}`);
      if (tarball) return fs.createReadStream(path.join(tmp, tarball.file)).pipe(res);
      const found = packages.find(({ manifest }) => decodeURIComponent(req.url) === `/${manifest.name}`);
      res.statusCode = found ? 200 : 404;
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify(found
        ? { name: found.manifest.name, 'dist-tags': { latest: version }, versions: { [version]: { ...found.manifest, dist: { tarball: `${base}/${found.file}` } } } }
        : { error: 'not found' }));
    });
    await new Promise(resolve => registry.listen(0, '127.0.0.1', resolve));
    env.npm_config_registry = `http://127.0.0.1:${registry.address().port}/`;

    const result = await run('npx', ['-y', '@jace-s/ineedbetterui@latest', 'setup', '--yes', '--broadcast'], { cwd: project, env });
    const modules = path.join(prefix, ...(isWindows ? [] : ['lib']), 'node_modules', '@jace-s');
    const settings = fs.existsSync(path.join(home, hookFiles.claude)) ? JSON.parse(fs.readFileSync(path.join(home, hookFiles.claude), 'utf8')) : {};
    const command = settings.hooks?.Stop?.[0]?.hooks?.[0]?.command || '';
    check('npx setup installs the command, the skill and the hooks in one go', result.code === 0 && fs.existsSync(path.join(modules, 'ineedbetterui', 'package.json')) &&
      hasSkill(home, 'Claude Code') && hasSkill(home, 'Codex') && !hasSkill(home, 'Antigravity') && hasHooks(home, 'codex'), result.out);
    check('the hooks run the installed copy, not the npx cache', command.includes(path.join(modules, 'ineedbetterui', 'bin', 'ineedbetterui.mjs')) && !command.includes('_npx'), command);
    check('npx setup installs LAN sharing when asked', result.out.includes('stub broadcast install') && fs.existsSync(path.join(modules, 'ineedbetterui-broadcast', 'package.json')), result.out);
  }
} finally {
  registry?.closeAllConnections();
  registry?.close();
  for (const [name, value] of Object.entries(usualHome)) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
  await removeTemp(tmp);
}
finish();
