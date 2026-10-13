import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const broadcast = path.join(root, 'packages/broadcast');
const target = path.join(broadcast, 'core');
const manifest = JSON.parse(fs.readFileSync(path.join(broadcast, 'package.json'), 'utf8'));
const core = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
if (manifest.ineedbetteruiCoreVersion !== core.version) throw new Error('Broadcast and bundled core versions must match.');
if (path.resolve(target) !== path.resolve(broadcast, 'core') || fs.realpathSync(broadcast) !== path.resolve(broadcast)) throw new Error('Unexpected bundle destination.');
if (fs.existsSync(target) && fs.lstatSync(target).isSymbolicLink()) throw new Error('Refusing to replace a linked core bundle.');
const npmCli = process.env.npm_execpath || path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
const result = spawnSync(process.execPath, [npmCli, 'pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: root, encoding: 'utf8' });
if (result.status !== 0) throw new Error(result.stderr || 'Could not list core package files.');
const files = JSON.parse(result.stdout)[0].files;
fs.rmSync(target, { recursive: true, force: true });
for (const { path: file } of files) {
  const destination = path.resolve(target, file);
  if (!destination.startsWith(target + path.sep) || /\.private\./.test(file)) throw new Error('Unsafe bundle member.');
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.copyFileSync(path.join(root, file), destination);
}
console.error(`Prepared broadcast runtime with core ${core.version}.`);
