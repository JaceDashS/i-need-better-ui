// "ineedbetterui setup": asks which agents to use and whether to add the
// recording hooks and LAN sharing, shows what will change, then installs it.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { detectTools, hookTargets, installHooks, installedHookFiles, uninstallHooks } from './hooks.mjs';
import { APP_NAME } from './paths.mjs';
import { readSetupChoice, TOOL_NAMES, writeSetupChoice } from './setup-choice.mjs';
import { installSkillTargets, uninstallSkillTargets } from './skill-install.mjs';
import { createPrompts, PromptCancelled } from './terminal-prompts.mjs';

const PACKAGE = '@jace-s/ineedbetterui';
const BROADCAST_NAME = 'ineedbetterui-broadcast';
const BROADCAST_PACKAGE = `@jace-s/${BROADCAST_NAME}`;
const TOOLS = Object.keys(TOOL_NAMES);
const USAGE = `Usage: ${APP_NAME} setup [--yes] [--tools ${TOOLS.join(',')}] [--hooks | --no-hooks] [--broadcast | --no-broadcast]`;

const names = tools => new Intl.ListFormat('en').format(tools.map(tool => TOOL_NAMES[tool]));
const toolOf = target => TOOLS.find(tool => TOOL_NAMES[tool] === target.tool);

// Folders another tool installed or linked are not ours to remove.
function isOwnCopy({ dir }) {
  return fs.existsSync(path.join(dir, '.ineedbetterui-install.json')) && !fs.lstatSync(dir).isSymbolicLink();
}

function shortPath(file) {
  const relative = path.relative(os.homedir(), file);
  return relative.startsWith('..') || path.isAbsolute(relative) ? file : `~/${relative.split(path.sep).join('/')}`;
}

export function parseSetupOptions({ flags, rest }) {
  const known = new Set(['yes', 'tools', 'hooks', 'no-hooks', 'broadcast', 'no-broadcast']);
  const unknown = [...Object.keys(flags).filter(name => !known.has(name)).map(name => `--${name}`), ...rest.filter(arg => arg !== '-y')];
  if (unknown.length) throw new Error(`Unknown setup option ${unknown[0]}.\n${USAGE}`);
  for (const name of known) {
    if (name !== 'tools' && flags[name] !== undefined && flags[name] !== true) throw new Error(`--${name} takes no value.\n${USAGE}`);
  }
  const choice = name => {
    if (flags[name] && flags[`no-${name}`]) throw new Error(`Give either --${name} or --no-${name}.\n${USAGE}`);
    return flags[name] ? true : flags[`no-${name}`] ? false : undefined;
  };
  let tools;
  if (flags.tools !== undefined) {
    const wanted = typeof flags.tools === 'string' ? flags.tools.split(',').map(name => name.trim()).filter(Boolean) : [];
    const wrong = wanted.find(name => !TOOLS.includes(name));
    if (!wanted.length || wrong) throw new Error(`--tools takes one or more of ${TOOLS.join(', ')}, separated by commas${wrong ? `; "${wrong}" is not one of them` : ''}.\n${USAGE}`);
    tools = TOOLS.filter(tool => wanted.includes(tool));
  }
  return { yes: Boolean(flags.yes) || rest.includes('-y'), tools, hooks: choice('hooks'), broadcast: choice('broadcast') };
}

function readVersion(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version || null; } catch { return null; }
}

function isOlder(version, other) {
  const [a, b] = [version, other].map(value => value.split(/[.-]/).slice(0, 3).map(Number));
  const index = a.findIndex((part, i) => part !== b[i]);
  return index >= 0 && a[index] < b[index];
}

// npx and its relatives run a package from a cache they later delete, and a
// project's node_modules goes with the project. Hooks need a path that stays.
export function isTemporaryPackage(packageRoot, cwd = process.cwd()) {
  const root = packageRoot.split(path.sep).join('/');
  if (/\/(_npx|dlx(-[^/]*)?|bunx-[^/]*)\//.test(root)) return true;
  for (let dir = path.resolve(cwd); ; dir = path.dirname(dir)) {
    if (path.resolve(packageRoot) === path.join(dir, 'node_modules', '@jace-s', APP_NAME)) return true;
    if (dir === path.dirname(dir)) return false;
  }
}

// Runs a program without blocking, so the screen can show that work goes on.
export function runCommand(command, args, options = {}) {
  return new Promise(resolve => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, ...options });
    const result = { status: null, stdout: '', stderr: '' };
    for (const name of ['stdout', 'stderr']) child[name].setEncoding('utf8').on('data', chunk => { result[name] += chunk; });
    child.on('error', error => resolve({ ...result, error }));
    child.on('close', status => resolve({ ...result, status }));
  });
}

// The changes an answer makes, in the order they are made.
function describePlan({ tools, hooks, broadcast }, { installCommand, version, broadcastVersion, skills }) {
  const lines = [];
  const others = TOOLS.filter(tool => !tools.includes(tool));
  const removed = new Set([
    ...skills.filter(target => others.includes(toolOf(target)) && isOwnCopy(target)).map(toolOf),
    ...installedHookFiles().filter(({ tool }) => others.includes(tool)).map(({ tool }) => tool)
  ]);
  if (installCommand) lines.push(`Install the ${APP_NAME} ${version} command with npm`);
  lines.push(`Add the skill to ${names(tools)}`);
  if (hooks) lines.push('Add recording hooks to these files, keeping everything else in them:', ...hookTargets({ tools }).map(({ path: file }) => `    ${shortPath(file)}`));
  else {
    const files = installedHookFiles().filter(({ tool }) => tools.includes(tool));
    if (files.length) lines.push('Remove the recording hooks from:', ...files.map(({ path: file }) => `    ${shortPath(file)}`));
  }
  if (removed.size) lines.push(`Remove the skill and hooks from ${names(TOOLS.filter(tool => removed.has(tool)))}`);
  if (broadcast && broadcastVersion !== version) lines.push(`${broadcastVersion ? 'Update' : 'Install'} the LAN sharing package with npm`);
  return lines.map(line => (line.startsWith('    ') ? line : `- ${line}`));
}

function nextSteps({ tools, hooks }, skills) {
  const steps = [`Restart ${names(tools)} so the skill${hooks ? ' and hooks load' : ' loads'}.`];
  if (hooks && tools.includes('codex')) steps.push('In Codex, review and approve the hooks when it asks. Nothing is recorded there until you do.');
  if (!hooks) steps.push(`Recording needs the hooks. Add them later with "${APP_NAME} setup" or from the page.`);
  steps.push(`Open a project and call the skill: ${skills.filter(target => tools.includes(toolOf(target))).map(target => `${target.tool} "${target.usage}"`).join(', ')}.`);
  return steps.map((step, index) => `${index + 1}. ${step}`);
}

function npmFailure(what, result) {
  return `Could not ${what}. npm said:\n${`${result.stdout || ''}${result.stderr || ''}`.trim().split(/\r?\n/).slice(-8).join('\n') || result.error?.message || 'nothing'}\n`;
}

// Each part is tried even when an earlier one fails, and every failure is named.
async function applySetup(answers, context) {
  const { packageRoot, version, skills, broadcastSkills, broadcastDir, npm, log } = context;
  const { tools, hooks, broadcast } = answers;
  const others = TOOLS.filter(tool => !tools.includes(tool));
  const failures = [];
  const attempt = async (what, work) => {
    try { await work(); } catch (error) { failures.push(`Could not ${what}: ${error.message}`); }
  };
  const present = targets => targets.filter(target => others.includes(toolOf(target)) && isOwnCopy(target));

  await attempt('save your choices', () => writeSetupChoice({ tools, hooks }));
  await attempt('add the skill', () => installSkillTargets(skills.filter(target => tools.includes(toolOf(target))), { owner: APP_NAME, version, coreRoot: packageRoot, log }));
  await attempt('remove the skill from the other agents', () => {
    uninstallSkillTargets(present(skills), APP_NAME, log);
    uninstallSkillTargets(present(broadcastSkills), BROADCAST_NAME, log);
  });
  if (hooks) {
    // One settings file that cannot be read must not keep the others from working.
    for (const tool of tools) {
      await attempt(`add the ${TOOL_NAMES[tool]} hooks`, () => {
        for (const { path: file } of installHooks({ tools: [tool], cliPath: path.join(packageRoot, 'bin', `${APP_NAME}.mjs`) })) log(`${TOOL_NAMES[tool]}: added hooks to ${file}`);
      });
    }
  }
  for (const tool of hooks ? others : TOOLS) {
    await attempt(`remove the ${TOOL_NAMES[tool]} hooks`, () => {
      for (const { path: file } of uninstallHooks({ tools: [tool] }).filter(result => result.removed)) log(`${TOOL_NAMES[tool]}: removed hooks from ${file}`);
    });
  }
  if (broadcast) {
    await attempt('install the LAN sharing package', async () => {
      if (readVersion(broadcastDir) !== version) {
        log('Installing the LAN sharing package...');
        const result = await npm(['install', '-g', '--ignore-scripts', '--no-audit', '--no-fund', `${BROADCAST_PACKAGE}@${version}`]);
        if (result.status !== 0) throw new Error(npmFailure('run npm', result).trimEnd());
      }
      // Its install script was skipped above; this registers the skill for the chosen agents.
      const result = await runCommand(process.execPath, [path.join(broadcastDir, `${APP_NAME}.mjs`), 'install']);
      if (result.status !== 0) throw new Error((result.stderr || 'its skill was not registered').trim());
      log(result.stdout.trimEnd());
    });
  }
  return failures;
}

// The questions, each with the answer it starts from. Options already given are not asked.
async function askSetup(ui, answers, { options, detected, broadcastVersion, plan }) {
  if (!options.tools) {
    answers.tools = await ui.multiselect({
      message: 'Which agents do you use?',
      options: TOOLS.map(tool => ({ value: tool, label: TOOL_NAMES[tool], hint: detected.includes(tool) ? 'found on this computer' : 'not found' })),
      initial: answers.tools,
      required: 'Select at least one agent with the space bar.'
    });
  }
  if (options.hooks === undefined) {
    answers.hooks = await ui.confirm({
      message: 'Install the recording hooks?',
      detail: 'They let the page follow each session and remind the agent to record. Without them nothing is recorded.',
      initial: answers.hooks
    });
  }
  if (options.broadcast === undefined && !broadcastVersion) {
    answers.broadcast = await ui.confirm({
      message: 'Install LAN sharing?',
      detail: 'It opens the page on your phone or another device in your network. It is a separate package, and you can add it later.',
      initial: false
    });
  }
  ui.note('Setup will', plan());
  if (!await ui.confirm({ message: 'Continue?' })) throw new PromptCancelled('Declined.');
}

export async function runSetup({
  options, packageRoot, version, skills, broadcastSkills, npm, logo = () => [], unicode = true,
  input = process.stdin, output = process.stdout, cwd = process.cwd(),
  interactive = Boolean(input.isTTY && output.isTTY) && process.env.TERM !== 'dumb' && !options.yes
}) {
  const temporary = isTemporaryPackage(packageRoot, cwd);
  const ui = interactive ? await createPrompts({ input, output, unicode, colour: !process.env.NO_COLOR }) : null;
  const say = text => output.write(`${text}\n`);
  const work = async (label, doneLabel, run) => {
    const lines = [];
    const log = text => { if (ui) lines.push(...text.split(/\r?\n/).map(line => line.replaceAll(os.homedir(), '~'))); else say(text); };
    if (!ui) return run(log);
    return ui.task(label, doneLabel, async () => { await run(log); return lines; });
  };
  try {
    if (ui) output.write(logo(ui.symbols === 'unicode', output.columns || 80).map(line => `${line}\n`).join(''));
    if (ui) ui.start(`${APP_NAME} ${version} setup`); else say(`${APP_NAME} ${version} setup`);

    // A stable global package already sits beside the LAN sharing package.
    let globalModules = path.dirname(packageRoot);
    if (temporary || path.basename(globalModules) !== '@jace-s') {
      const result = await npm(['root', '-g']);
      if (result.status !== 0) throw new Error(npmFailure('find the global npm folder', result).trimEnd());
      globalModules = path.join(result.stdout.trim().split(/\r?\n/).pop(), '@jace-s');
    }
    const globalDir = path.join(globalModules, APP_NAME);
    const broadcastDir = path.join(globalModules, BROADCAST_NAME);

    const saved = readSetupChoice();
    const detected = TOOLS.filter(tool => detectTools().includes(tool));
    const broadcastVersion = readVersion(broadcastDir);
    const answers = {
      tools: options.tools ?? saved?.tools ?? detected,
      hooks: options.hooks ?? saved?.hooks ?? true,
      // An installed package must match this version, so it is updated along.
      broadcast: options.broadcast ?? Boolean(broadcastVersion)
    };
    const globalVersion = temporary ? readVersion(globalDir) : null;
    const installCommand = temporary && (!globalVersion || isOlder(globalVersion, version));
    const plan = () => describePlan(answers, { installCommand, version, broadcastVersion, skills });

    if (ui) await askSetup(ui, answers, { options, detected, broadcastVersion, plan });
    else {
      if (!answers.tools.length) throw new Error(`No supported agent was found on this computer. Name the ones to set up with --tools.\n${USAGE}`);
      if (!options.yes) {
        say(`\nThis would:\n${plan().map(line => `  ${line}`).join('\n')}\n`);
        throw new Error(`Nothing was changed: there is no terminal to ask in. Add --yes to accept this, or change it with the options.\n${USAGE}`);
      }
    }

    if (installCommand) {
      if (!ui) say(`Installing the ${APP_NAME} command...`);
      await work(`Installing the ${APP_NAME} command`, `Installed the ${APP_NAME} ${version} command`, async () => {
        const result = await npm(['install', '-g', '--ignore-scripts', '--no-audit', '--no-fund', `${PACKAGE}@${version}`]);
        if (result.status !== 0) throw new Error(npmFailure(`install the ${APP_NAME} command, so nothing else was changed`, result).trimEnd());
      });
    }

    const advice = `Fix this and run "${APP_NAME} setup" again.`;
    let problems = [];
    const parts = `the skill${answers.hooks ? ' and hooks' : ''}`;
    await work(`Adding ${parts}`, `Set up ${names(answers.tools)}`, async log => {
      if (!temporary) {
        const failures = await applySetup(answers, { packageRoot, version, skills, broadcastSkills, broadcastDir, npm, log });
        problems = failures.flatMap(failure => `- ${failure}`.split(/\r?\n/));
        return;
      }
      // The installed copy does the rest, so every path it writes is its own.
      const args = ['setup', '--yes', '--tools', answers.tools.join(','), answers.hooks ? '--hooks' : '--no-hooks', answers.broadcast ? '--broadcast' : '--no-broadcast'];
      const child = await runCommand(process.execPath, [path.join(globalDir, 'bin', `${APP_NAME}.mjs`), ...args]);
      // Its first line is the title and its closing advice is given below.
      const [done, rest = ''] = child.stdout.split(/\r?\nSetup is (?:not )?complete[.:]\r?\n/);
      const report = done.split(/\r?\n/).slice(1).join('\n').trimEnd();
      if (report) log(report);
      if (child.status !== 0) {
        const text = rest || child.stderr || child.error?.message || '- The installed command stopped.';
        problems = text.split(/\r?\n/).map(line => line.replace(/^ {2}/, '')).filter(line => line && line !== advice);
      }
    });

    if (problems.length) {
      if (ui) { ui.note('Setup is not complete', problems); ui.finish(advice); }
      else say(`\nSetup is not complete:\n${problems.map(line => `  ${line}`).join('\n')}\n${advice}`);
      return 1;
    }
    const steps = nextSteps(answers, skills);
    if (ui) { ui.note('Next', steps); ui.finish('Setup is complete.'); }
    else say(`\nSetup is complete.\nNext:\n${steps.map(step => `  ${step}`).join('\n')}`);
    return 0;
  } catch (error) {
    if (!(error instanceof PromptCancelled)) throw error;
    ui.finish('Setup cancelled. Nothing was changed.');
    return 1;
  } finally {
    ui?.close();
  }
}
