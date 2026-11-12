#!/usr/bin/env node
// Command-line entry of the @jace-s/ineedbetterui-broadcast npm package: starts the
// bundled ineedbetterui core with LAN sharing available.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createBroadcastFeature } from './lib/network.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const manifest = JSON.parse(fs.readFileSync(path.join(here, 'package.json'), 'utf8'));
// npm package names are scoped; the command, skill and installed folder names are not.
const CORE_NAME = 'ineedbetterui';
const CORE_PACKAGE = '@jace-s/ineedbetterui';
const COMMAND = 'ineedbetterui-broadcast';

function readCore(dir) {
  try {
    const core = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    return core.name === CORE_PACKAGE ? { root: dir, version: core.version } : null;
  } catch {
    return null;
  }
}

// Source development uses the checkout. Installed packages use their bundled
// core, with a sibling package as a compatibility fallback; --core overrides it.
export function findCore(explicit) {
  if (explicit) {
    const root = path.resolve(explicit);
    const core = readCore(root);
    if (!core) throw new Error(`${root} is not an ${CORE_NAME} package directory.`);
    return core;
  }
  for (const dir of [path.resolve(here, '..', '..'), path.join(here, 'core'), path.resolve(here, '..', CORE_NAME)]) {
    const core = readCore(dir);
    if (core) return core;
  }
  throw new Error(`${COMMAND} needs ${CORE_NAME} ${manifest.ineedbetteruiCoreVersion} in its core bundle. Reinstall "npm i -g ${manifest.name}", or pass --core <${CORE_NAME} package directory>.`);
}

export async function startBroadcastServer(coreRoot, { enabled = false } = {}) {
  const core = findCore(coreRoot);
  if (core.version !== manifest.ineedbetteruiCoreVersion) {
    throw new Error(`${COMMAND} ${manifest.version} requires ${CORE_NAME} ${manifest.ineedbetteruiCoreVersion}; found ${CORE_NAME} ${core.version}. Install matching versions: "npm i -g ${CORE_PACKAGE}@${manifest.ineedbetteruiCoreVersion} ${manifest.name}@${manifest.version}".`);
  }
  const skill = path.join(core.root, 'plugins/ineedbetterui/skills/ineedbetterui');
  const { startProjectServer } = await import(pathToFileURL(path.join(skill, 'ineedbetterui.mjs')).href);
  const { createServerRuntime } = await import(pathToFileURL(path.join(skill, 'lib/server-runtime.mjs')).href);
  const ui = name => fs.readFileSync(path.join(here, 'ui', name), 'utf8');
  await startProjectServer(createBroadcastFeature(createServerRuntime, {
    enabled,
    ui: { settingsHtml: ui('settings.html'), css: ui('page.css'), script: ui('page.js') }
  }));
}

async function manageSkills(remove = false) {
  const core = findCore();
  const { installSkillTargets, uninstallSkillTargets } = await import(pathToFileURL(path.join(core.root, 'plugins/ineedbetterui/skills/ineedbetterui/lib/skill-install.mjs')).href);
  const source = path.join(here, 'skills', COMMAND);
  const targets = [
    { tool: 'Codex', dir: path.join(os.homedir(), '.agents/skills', COMMAND), source, usage: `$${COMMAND}` },
    { tool: 'Claude Code', dir: path.join(os.homedir(), '.claude/skills', COMMAND), source, usage: `/${COMMAND}` },
    { tool: 'Antigravity', dir: path.join(os.homedir(), '.gemini/config/skills', COMMAND), source, usage: `/${COMMAND}` }
  ];
  if (remove) uninstallSkillTargets(targets, COMMAND);
  else installSkillTargets(targets, { owner: COMMAND, version: manifest.version, coreRoot: core.root });
}

function help() {
  console.log(`${COMMAND} ${manifest.version}

Run from the project folder whose conversation ${CORE_NAME} records:

  ${COMMAND}               start with LAN sharing off; turn it on in the page settings
  ${COMMAND} --broadcast   start with LAN sharing already on
  ${COMMAND} --core <dir>  use the ${CORE_NAME} package in <dir>

Starting this mode automatically switches the project server.

  ${COMMAND} install      register the broadcast skill
  ${COMMAND} uninstall    remove its skill registration
  ${COMMAND} stop         stop the project server`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(path.resolve(process.argv[1]))).href) {
  const args = process.argv.slice(2);
  const coreIndex = args.indexOf('--core');
  if (args[0] === 'postinstall') {
    if (process.env.npm_config_global === 'true') {
      try { await manageSkills(); } catch (error) { console.warn(`Skill registration failed: ${error.message}. Run ineedbetterui-broadcast install to retry.`); }
    }
  } else if (args[0] === 'install' || args[0] === 'uninstall') {
    await manageSkills(args[0] === 'uninstall');
  } else if (['stop', 'status', 'register', 'record', 'progress', 'attach', 'messages', 'tutorial'].includes(args[0])) {
    const core = findCore();
    const { spawnSync } = await import('node:child_process');
    const result = spawnSync(process.execPath, [path.join(core.root, 'bin/ineedbetterui.mjs'), ...args], { stdio: 'inherit', windowsHide: true });
    process.exitCode = result.status ?? 1;
  } else if (args.includes('--version') || args.includes('-v')) {
    console.log(manifest.version);
  } else if (args.includes('--help') || args.includes('-h')) {
    help();
  } else if (coreIndex >= 0 && (!args[coreIndex + 1] || args[coreIndex + 1].startsWith('--'))) {
    console.error(`Usage: ${COMMAND} [--core <${CORE_NAME} package directory>] [--broadcast]`);
    process.exitCode = 1;
  } else if (args.some((arg, index) => arg !== '--broadcast' && arg !== '--core' && !(coreIndex >= 0 && index === coreIndex + 1))) {
    // An option this command does not know is refused rather than ignored.
    help();
    process.exitCode = 1;
  } else {
    startBroadcastServer(coreIndex >= 0 ? args[coreIndex + 1] : undefined, { enabled: args.includes('--broadcast') })
      .catch(error => { console.error(error.message); process.exitCode = 1; });
  }
}
