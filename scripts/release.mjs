import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const broadcast = path.join(root, 'packages/broadcast');
const read = dir => JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
const core = read(root);
const manifest = read(broadcast);
if (manifest.version !== core.version || manifest.ineedbetteruiCoreVersion !== core.version) {
  console.error(`Versions differ: core ${core.version}, broadcast ${manifest.version}, broadcast core ${manifest.ineedbetteruiCoreVersion}.`);
  process.exit(1);
}

const npmCli = process.env.npm_execpath || path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
const args = process.argv.slice(2);
for (const [name, dir] of [[core.name, root], [manifest.name, broadcast]]) {
  console.error(`Publishing ${name}@${core.version}${args.length ? ` (${args.join(' ')})` : ''}`);
  const result = spawnSync(process.execPath, [npmCli, 'publish', ...args], { cwd: dir, stdio: 'inherit' });
  if (result.status !== 0) {
    console.error(`${name} was not published; stopping.`);
    process.exit(result.status || 1);
  }
}
