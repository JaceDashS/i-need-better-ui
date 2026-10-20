#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
if (args.some(arg => arg !== '--dev-only')) throw new Error('Usage: node scripts/install-ineedbetterui-dev.mjs [--dev-only]');
const devOnly = args.includes('--dev-only');

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
for (const { skillName, sourceRelative, parents } of [
  { skillName: 'ineedbetterui-dev', sourceRelative: '.agents/skills/ineedbetterui-dev', parents: ['.claude'] },
  { skillName: 'ineedbetterui-broadcast', sourceRelative: 'packages/broadcast/skills/ineedbetterui-broadcast', parents: ['.agents', '.claude'] }
]) {
  if (devOnly && skillName !== 'ineedbetterui-dev') continue;
  for (const parent of parents) {
    const source = path.join(repositoryRoot, sourceRelative);
    const targetParent = path.join(repositoryRoot, parent, 'skills');
    const target = path.join(targetParent, skillName);
    const markerName = `.${skillName}-install.json`;
    const markerPath = path.join(target, markerName);
    const expectedTarget = path.resolve(repositoryRoot, parent, 'skills', skillName);
    const toolDirectory = path.join(repositoryRoot, parent);

    if (path.resolve(target) !== expectedTarget || path.dirname(expectedTarget) !== path.resolve(targetParent)) {
      throw new Error('Refusing to install outside the repository skills folder.');
    }
    if (!fs.existsSync(path.join(source, 'SKILL.md'))) {
      throw new Error(`The canonical skill was not found at ${source}`);
    }

    for (const directory of [toolDirectory, targetParent]) {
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
      if (marker.app !== skillName || marker.source !== sourceRelative) {
        throw new Error(`Refusing to replace a skill directory owned by another installer: ${target}`);
      }
    }

    fs.mkdirSync(targetParent, { recursive: true });
    const realRepositoryRoot = fs.realpathSync(repositoryRoot);
    const realTargetParent = fs.realpathSync(targetParent);
    const relativeTargetParent = path.relative(realRepositoryRoot, realTargetParent);
    if (relativeTargetParent === '..' || relativeTargetParent.startsWith(`..${path.sep}`) || path.isAbsolute(relativeTargetParent)) {
      throw new Error('Refusing to install outside the repository skills folder.');
    }
    if (fs.existsSync(target)) fs.rmSync(target, { recursive: true, force: true });
    fs.cpSync(source, target, {
      recursive: true,
      filter: sourcePath => !/\.private\./.test(path.basename(sourcePath))
    });
    if (skillName !== 'ineedbetterui-dev') {
      const product = path.join(repositoryRoot, 'plugins/ineedbetterui/skills/ineedbetterui/SKILL.md').split(path.sep).join('/');
      const cli = path.join(repositoryRoot, 'bin/ineedbetterui.mjs').split(path.sep).join('/');
      fs.mkdirSync(path.join(target, 'references'), { recursive: true });
      fs.writeFileSync(path.join(target, 'references/product.md'), `# Product workflow\n\nRead [I Need Better UI](<${product}>). Resolve references under that product skill folder. For recording and management use \`node "${cli}" <arguments>\`.\n`, 'utf8');
    }
    fs.writeFileSync(markerPath, `${JSON.stringify({
      app: skillName,
      source: sourceRelative,
      installedAt: new Date().toISOString()
    }, null, 2)}\n`, 'utf8');

    console.log(`Installed ${skillName}: ${target}`);
  }
}
// The tutorial is part of the product skill now; drop copies made by older runs.
for (const parent of ['.agents', '.claude']) {
  const legacy = path.join(repositoryRoot, parent, 'skills', 'ineedbetterui-tutorial');
  if (!fs.existsSync(path.join(legacy, '.ineedbetterui-tutorial-install.json')) || fs.lstatSync(legacy).isSymbolicLink()) continue;
  fs.rmSync(legacy, { recursive: true, force: true });
  console.log(`Removed the old tutorial copy: ${legacy}`);
}
console.log('Start a new session to load the refreshed skills.');
