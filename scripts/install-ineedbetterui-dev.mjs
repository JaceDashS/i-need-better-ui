#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const skillName = 'ineedbetterui-dev';
const source = path.join(repositoryRoot, '.agents', 'skills', skillName);
const targetParent = path.join(repositoryRoot, '.claude', 'skills');
const target = path.join(targetParent, skillName);
const markerName = '.ineedbetterui-dev-install.json';
const markerPath = path.join(target, markerName);
const expectedTarget = path.resolve(repositoryRoot, '.claude', 'skills', skillName);
const claudeDirectory = path.join(repositoryRoot, '.claude');

if (path.resolve(target) !== expectedTarget || path.dirname(expectedTarget) !== path.resolve(targetParent)) {
  throw new Error('Refusing to install outside the repository Claude skills folder.');
}
if (!fs.existsSync(path.join(source, 'SKILL.md'))) {
  throw new Error(`The canonical development skill was not found at ${source}`);
}

for (const directory of [claudeDirectory, targetParent]) {
  if (!fs.existsSync(directory)) continue;
  const directoryInfo = fs.lstatSync(directory);
  if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink()) {
    throw new Error(`Refusing to install through a non-directory or linked path: ${directory}`);
  }
}

if (fs.existsSync(target)) {
  const targetInfo = fs.lstatSync(target);
  if (!targetInfo.isDirectory() || targetInfo.isSymbolicLink()) {
    throw new Error(`Refusing to replace a non-directory or linked skill path: ${target}`);
  }
  if (!fs.existsSync(markerPath)) {
    throw new Error(`Refusing to replace an unmarked skill directory: ${target}`);
  }

  let marker;
  try {
    marker = JSON.parse(fs.readFileSync(markerPath, 'utf8'));
  } catch {
    throw new Error(`Refusing to replace the skill directory with an invalid install marker: ${markerPath}`);
  }
  if (marker.app !== skillName || marker.source !== '.agents/skills/ineedbetterui-dev') {
    throw new Error(`Refusing to replace a skill directory owned by another installer: ${target}`);
  }
}

fs.mkdirSync(targetParent, { recursive: true });
const realRepositoryRoot = fs.realpathSync(repositoryRoot);
const realTargetParent = fs.realpathSync(targetParent);
const relativeTargetParent = path.relative(realRepositoryRoot, realTargetParent);
if (relativeTargetParent === '..' || relativeTargetParent.startsWith(`..${path.sep}`) || path.isAbsolute(relativeTargetParent)) {
  throw new Error('Refusing to install outside the repository Claude skills folder.');
}
if (fs.existsSync(target)) fs.rmSync(target, { recursive: true, force: true });
fs.cpSync(source, target, {
  recursive: true,
  filter: sourcePath => !/\.private\./.test(path.basename(sourcePath))
});
fs.writeFileSync(markerPath, `${JSON.stringify({
  app: skillName,
  source: '.agents/skills/ineedbetterui-dev',
  installedAt: new Date().toISOString()
}, null, 2)}\n`, 'utf8');

console.log(`Installed ${skillName} for Claude Code: ${target}`);
console.log('Start a new Claude Code session in this repository, then invoke /ineedbetterui-dev.');
