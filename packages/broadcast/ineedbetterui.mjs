#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createBroadcastFeature } from './lib/network.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const manifest = JSON.parse(fs.readFileSync(path.join(here, 'package.json'), 'utf8'));

export async function startBroadcastServer(coreRoot, { enabled = false } = {}) {
  const root = path.resolve(coreRoot);
  const core = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  if (core.name !== 'ineedbetterui' || core.version !== manifest.ineedbetteruiCoreVersion) {
    throw new Error(`Broadcast ${manifest.version} requires ineedbetterui ${manifest.ineedbetteruiCoreVersion}; found ${core.name} ${core.version}.`);
  }
  const skill = path.join(root, 'plugins/ineedbetterui/skills/ineedbetterui');
  const { startProjectServer } = await import(pathToFileURL(path.join(skill, 'ineedbetterui.mjs')).href);
  const { createServerRuntime } = await import(pathToFileURL(path.join(skill, 'lib/server-runtime.mjs')).href);
  const ui = name => fs.readFileSync(path.join(here, 'ui', name), 'utf8');
  await startProjectServer(createBroadcastFeature(createServerRuntime, {
    enabled,
    ui: { settingsHtml: ui('settings.html'), css: ui('page.css'), script: ui('page.js') }
  }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const coreIndex = args.indexOf('--core');
  if (coreIndex < 0 || !args[coreIndex + 1] || args[coreIndex + 1].startsWith('--')) {
    console.error('Usage: node <broadcast>/ineedbetterui.mjs --core <installed npm package directory> [--broadcast]');
    process.exitCode = 1;
  } else {
    startBroadcastServer(args[coreIndex + 1], { enabled: args.includes('--broadcast') })
      .catch(error => { console.error(error.message); process.exitCode = 1; });
  }
}
