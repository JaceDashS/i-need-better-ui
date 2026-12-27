// "ineedbetterui setup": asks which agents to use and whether to add the
// recording hooks and LAN sharing, shows what will change, then installs it.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { detectTools, hookTargets, installHooks, installedHookFiles, uninstallHooks } from './hooks.mjs';
import { APP_NAME } from './paths.mjs';
import { readSetupChoice, TOOL_NAMES, writeSetupChoice } from './setup-choice.mjs';
import { installSkillTargets, uninstallSkillTargets } from './skill-install.mjs';

const PACKAGE = '@jace-s/ineedbetterui';
const BROADCAST_NAME = 'ineedbetterui-broadcast';
const BROADCAST_PACKAGE = `@jace-s/${BROADCAST_NAME}`;
const TOOLS = Object.keys(TOOL_NAMES);
const USAGE = `Usage: ${APP_NAME} setup [--yes] [--tools ${TOOLS.join(',')}] [--hooks | --no-hooks] [--broadcast | --no-broadcast]`;

class SetupCancelled extends Error {}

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

function createPrompt(input, output) {
  const rl = readline.createInterface({ input, output });
  // Ctrl+C or the end of input closes the reader without answering.
  const closed = new Promise((resolve, reject) => rl.once('close', () => reject(new SetupCancelled('\nSetup cancelled. Nothing was changed.'))));
  closed.catch(() => {});
  const ask = text => Promise.race([rl.question(text), closed]).then(answer => answer.trim());
  return {
    close: () => rl.close(),
    async yesNo(question, preset) {
      for (;;) {
        const answer = (await ask(`${question} [${preset ? 'Y/n' : 'y/N'}] `)).toLowerCase();
        if (!answer) return preset;
        if (['y', 'yes'].includes(answer)) return true;
        if (['n', 'no'].includes(answer)) return false;
        output.write('Please answer y or n.\n');
      }
    },
    async tools(detected, preset) {
      output.write('\nWhich agents do you use?\n');
      TOOLS.forEach((tool, index) => output.write(`  ${index + 1}. ${TOOL_NAMES[tool].padEnd(12)} ${detected.includes(tool) ? 'found on this computer' : 'not found'}\n`));
      const shown = preset.map(tool => TOOLS.indexOf(tool) + 1).join(',');
      for (;;) {
        const answer = await ask(`Numbers separated by commas${shown ? ` [${shown}]` : ''}: `);
        if (!answer && preset.length) return preset;
        const numbers = answer.split(/[\s,]+/).filter(Boolean).map(Number);
        if (numbers.length && numbers.every(number => Number.isInteger(number) && number >= 1 && number <= TOOLS.length)) {
          return TOOLS.filter((tool, index) => numbers.includes(index + 1));
        }
        output.write(`Please enter numbers from 1 to ${TOOLS.length}, such as 1,2.\n`);
      }
    }
  };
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
  return lines.map(line => (line.startsWith('    ') ? `  ${line}` : `  - ${line}`)).join('\n');
}

function nextSteps({ tools, hooks }, skills) {
  const steps = [`Restart ${names(tools)} so the skill${hooks ? ' and hooks load' : ' loads'}.`];
  if (hooks && tools.includes('codex')) steps.push('In Codex, review and approve the hooks when it asks. Nothing is recorded there until you do.');
  if (!hooks) steps.push(`Recording needs the hooks. Add them later with "${APP_NAME} setup" or from the page.`);
  steps.push(`Open a project and call the skill: ${skills.filter(target => tools.includes(toolOf(target))).map(target => `${target.tool} "${target.usage}"`).join(', ')}.`);
  return `Next:\n${steps.map((step, index) => `  ${index + 1}. ${step}`).join('\n')}\n`;
}

function npmFailure(what, result) {
  return `Could not ${what}. npm said:\n${`${result.stdout || ''}${result.stderr || ''}`.trim().split(/\r?\n/).slice(-8).join('\n') || result.error?.message || 'nothing'}\n`;
}

// Each part is tried even when an earlier one fails, and every failure is named.
function applySetup(answers, context) {
  const { packageRoot, version, skills, broadcastSkills, broadcastDir, npm, output } = context;
  const { tools, hooks, broadcast } = answers;
  const others = TOOLS.filter(tool => !tools.includes(tool));
  const failures = [];
  const attempt = (what, work) => {
    try { work(); } catch (error) { failures.push(`Could not ${what}: ${error.message}`); }
  };
  const present = targets => targets.filter(target => others.includes(toolOf(target)) && isOwnCopy(target));

  attempt('save your choices', () => writeSetupChoice({ tools, hooks }));
  attempt('add the skill', () => installSkillTargets(skills.filter(target => tools.includes(toolOf(target))), { owner: APP_NAME, version, coreRoot: packageRoot }));
  attempt('remove the skill from the other agents', () => {
    uninstallSkillTargets(present(skills), APP_NAME);
    uninstallSkillTargets(present(broadcastSkills), BROADCAST_NAME);
  });
  if (hooks) {
    // One settings file that cannot be read must not keep the others from working.
    for (const tool of tools) {
      attempt(`add the ${TOOL_NAMES[tool]} hooks`, () => {
        for (const { path: file } of installHooks({ tools: [tool], cliPath: path.join(packageRoot, 'bin', `${APP_NAME}.mjs`) })) output.write(`${TOOL_NAMES[tool]}: added hooks to ${file}\n`);
      });
    }
  }
  for (const tool of hooks ? others : TOOLS) {
    attempt(`remove the ${TOOL_NAMES[tool]} hooks`, () => {
      for (const { path: file } of uninstallHooks({ tools: [tool] }).filter(result => result.removed)) output.write(`${TOOL_NAMES[tool]}: removed hooks from ${file}\n`);
    });
  }
  if (broadcast) {
    attempt('install the LAN sharing package', () => {
      if (readVersion(broadcastDir()) !== version) {
        output.write('Installing the LAN sharing package...\n');
        const result = npm(['install', '-g', '--ignore-scripts', '--no-audit', '--no-fund', `${BROADCAST_PACKAGE}@${version}`]);
        if (result.status !== 0) throw new Error(npmFailure('run npm', result).trimEnd());
      }
      // Its install script was skipped above; this registers the skill for the chosen agents.
      const result = spawnSync(process.execPath, [path.join(broadcastDir(), `${APP_NAME}.mjs`), 'install'], { encoding: 'utf8', windowsHide: true });
      if (result.status !== 0) throw new Error((result.stderr || 'its skill was not registered').trim());
      output.write(result.stdout);
    });
  }
  return failures;
}

export async function runSetup({
  options, packageRoot, version, skills, broadcastSkills, npm,
  input = process.stdin, output = process.stdout, cwd = process.cwd(),
  interactive = Boolean(input.isTTY && output.isTTY) && !options.yes
}) {
  const temporary = isTemporaryPackage(packageRoot, cwd);
  let globalModules;
  const globalDir = name => {
    if (!globalModules) {
      const result = npm(['root', '-g']);
      if (result.status !== 0) throw new Error(npmFailure('find the global npm folder', result).trimEnd());
      globalModules = result.stdout.trim().split(/\r?\n/).pop();
    }
    return path.join(globalModules, '@jace-s', name);
  };
  // A stable global package already sits beside the LAN sharing package.
  const installedGlobally = !temporary && path.basename(path.dirname(packageRoot)) === '@jace-s';
  const broadcastDir = () => (installedGlobally ? path.join(path.dirname(packageRoot), BROADCAST_NAME) : globalDir(BROADCAST_NAME));

  const saved = readSetupChoice();
  const detected = TOOLS.filter(tool => detectTools().includes(tool));
  const preset = saved?.tools ?? detected;
  const broadcastVersion = readVersion(broadcastDir());
  const answers = {
    tools: options.tools ?? preset,
    hooks: options.hooks ?? saved?.hooks ?? true,
    // An installed package must match this version, so it is updated along.
    broadcast: options.broadcast ?? Boolean(broadcastVersion)
  };
  const globalVersion = temporary ? readVersion(globalDir(APP_NAME)) : null;
  const installCommand = temporary && (!globalVersion || isOlder(globalVersion, version));
  const plan = () => describePlan(answers, { installCommand, version, broadcastVersion, skills });

  output.write(`${APP_NAME} ${version} setup\n`);
  if (interactive) {
    const prompt = createPrompt(input, output);
    try {
      if (!options.tools) answers.tools = await prompt.tools(detected, preset);
      if (options.hooks === undefined) {
        output.write('\nRecording hooks let the page follow each session and remind the agent to record.\nWithout them nothing is recorded.\n');
        answers.hooks = await prompt.yesNo('Install the recording hooks?', answers.hooks);
      }
      if (options.broadcast === undefined && !broadcastVersion) {
        output.write('\nLAN sharing opens the page on your phone or another device in your network.\nIt is a separate package, and you can add it later.\n');
        answers.broadcast = await prompt.yesNo('Install LAN sharing?', false);
      }
      output.write(`\nThis will:\n${plan()}\n\n`);
      if (!await prompt.yesNo('Continue?', true)) throw new SetupCancelled('Setup cancelled. Nothing was changed.');
    } finally {
      prompt.close();
    }
  } else {
    if (!answers.tools.length) throw new Error(`No supported agent was found on this computer. Name the ones to set up with --tools.\n${USAGE}`);
    if (!options.yes) {
      output.write(`\nThis would:\n${plan()}\n\n`);
      throw new Error(`Nothing was changed: there is no terminal to ask in. Add --yes to accept this, or change it with the options.\n${USAGE}`);
    }
  }

  if (temporary) {
    if (installCommand) {
      output.write(`Installing the ${APP_NAME} command...\n`);
      const result = npm(['install', '-g', '--ignore-scripts', '--no-audit', '--no-fund', `${PACKAGE}@${version}`]);
      if (result.status !== 0) throw new Error(npmFailure(`install the ${APP_NAME} command, so nothing else was changed`, result).trimEnd());
    }
    // The installed copy does the rest, so every path it writes is its own.
    const args = ['setup', '--yes', '--tools', answers.tools.join(','), answers.hooks ? '--hooks' : '--no-hooks', answers.broadcast ? '--broadcast' : '--no-broadcast'];
    const child = spawnSync(process.execPath, [path.join(globalDir(APP_NAME), 'bin', `${APP_NAME}.mjs`), ...args], { encoding: 'utf8', windowsHide: true });
    output.write(`${child.stdout || ''}${child.stderr || ''}`);
    return child.status ?? 1;
  }

  const failures = applySetup(answers, { packageRoot, version, skills, broadcastSkills, broadcastDir, npm, output });
  if (failures.length) {
    output.write(`\nSetup is not complete:\n${failures.map(failure => `  - ${failure}`).join('\n')}\nFix this and run "${APP_NAME} setup" again.\n`);
    return 1;
  }
  output.write(`\nSetup is complete.\n${nextSteps(answers, skills)}`);
  return 0;
}
