import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readSetupChoice, TOOL_NAMES } from './setup-choice.mjs';

const MARKER = '.ineedbetterui-install.json';
const OWNERS = new Set(['ineedbetterui', 'ineedbetterui-broadcast']);

function readMarker(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, MARKER), 'utf8')); } catch { return null; }
}

function ownership(marker) {
  if (!marker || !OWNERS.has(marker.app)) return null;
  return marker.owners || { [marker.app]: { source: marker.source, coreRoot: marker.coreRoot || (marker.source ? path.resolve(marker.source, '../../../..') : undefined), version: marker.version } };
}

function copySkill(dir, source, coreRoot, owners, version) {
  const parent = path.dirname(dir);
  if (fs.existsSync(dir) && (fs.lstatSync(dir).isSymbolicLink() || !fs.lstatSync(dir).isDirectory())) throw new Error(`Refusing to replace ${dir}.`);
  fs.mkdirSync(parent, { recursive: true });
  const realParent = fs.realpathSync(parent);
  const home = fs.realpathSync(os.homedir());
  const relative = path.relative(home, realParent);
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('Skill destination must stay inside the home folder.');
  if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
  fs.cpSync(source, dir, { recursive: true, filter: file => !/\.private\./.test(path.basename(file)) });
  if (path.basename(dir) === 'ineedbetterui-broadcast') {
    const product = path.join(coreRoot, 'plugins/ineedbetterui/skills/ineedbetterui/SKILL.md').split(path.sep).join('/');
    const cli = path.join(coreRoot, 'bin/ineedbetterui.mjs').split(path.sep).join('/');
    fs.mkdirSync(path.join(dir, 'references'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'references/product.md'), `# Product workflow\n\nRead [I Need Better UI](<${product}>). Resolve its linked references against that file's folder.\n\nFor recording and management commands use:\n\n\`\`\`text\nnode "${cli}" <arguments>\n\`\`\`\n`, 'utf8');
  }
  fs.writeFileSync(path.join(dir, MARKER), JSON.stringify({ app: Object.keys(owners)[0], version, source, coreRoot, owners, installedAt: new Date().toISOString() }, null, 2) + '\n', 'utf8');
}

export function installSkillTargets(targets, { owner, version, coreRoot }) {
  const chosen = readSetupChoice()?.tools.map(tool => TOOL_NAMES[tool]);
  for (const target of targets) {
    if (chosen && !chosen.includes(target.tool)) { console.log(`${target.tool}: skipped, not chosen in setup`); continue; }
    const previous = fs.existsSync(target.dir) ? ownership(readMarker(target.dir)) : {};
    if (!previous) { console.log(`${target.tool}: skipped, ${target.dir} is not an owned installation. Update it with the tool that installed it, such as "npx skills update"`); continue; }
    const owners = { ...previous, [owner]: { source: target.source, coreRoot, version } };
    copySkill(target.dir, target.source, coreRoot, owners, version);
    console.log(`${target.tool}: installed ${target.dir} (use ${target.usage})`);
  }
}

function expectedSkillDir(tool, name) {
  if (tool === 'Codex') return path.join(os.homedir(), '.agents', 'skills', name);
  if (tool === 'Antigravity' || tool === 'Gemini Antigravity') return path.join(os.homedir(), '.gemini', 'config', 'skills', name);
  return path.join(os.homedir(), '.claude', 'skills', name);
}

export function uninstallSkillTargets(targets, owner) {
  for (const target of targets) {
    if (!fs.existsSync(target.dir)) { console.log(`${target.tool}: not installed`); continue; }
    const marker = readMarker(target.dir);
    const owners = ownership(marker);
    if (!owners || !owners[owner]) { console.log(`${target.tool}: skipped, ${target.dir} belongs to another installation`); continue; }
    delete owners[owner];
    const remaining = Object.values(owners).find(value => value.source && fs.existsSync(value.source));
    if (remaining) {
      copySkill(target.dir, remaining.source, remaining.coreRoot || marker.coreRoot, owners, remaining.version || marker.version);
      console.log(`${target.tool}: kept shared ${target.dir}`);
    } else if (Object.keys(owners).length) {
      fs.writeFileSync(path.join(target.dir, MARKER), JSON.stringify({ ...marker, owners }, null, 2) + '\n');
      console.log(`${target.tool}: kept shared ${target.dir}`);
    } else {
      const expected = expectedSkillDir(target.tool, path.basename(target.dir));
      if (path.resolve(target.dir) !== path.resolve(expected) || fs.lstatSync(target.dir).isSymbolicLink()) throw new Error('Unexpected skill removal path.');
      fs.rmSync(target.dir, { recursive: true, force: true });
      console.log(`${target.tool}: removed ${target.dir}`);
    }
  }
}
