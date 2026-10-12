import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const core = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const source = path.join(root, 'packages/broadcast');
const extension = JSON.parse(fs.readFileSync(path.join(source, 'package.json'), 'utf8'));
if (extension.version !== core.version || extension.ineedbetteruiCoreVersion !== core.version) {
  throw new Error('Core and broadcast release versions must match.');
}
const tag = `v${core.version}`;
const archiveName = `ineedbetterui-broadcast-${core.version}.tar.gz`;
const releaseBase = `https://github.com/JaceDashS/ineedbetterui/releases/download/${tag}`;
if (core.broadcastSource?.archive !== `${releaseBase}/${archiveName}` || core.broadcastSource?.manifest !== `${releaseBase}/broadcast-release.json` || core.broadcastSource?.release !== `https://github.com/JaceDashS/ineedbetterui/releases/tag/${tag}`) {
  throw new Error('broadcastSource must point to the matching versioned GitHub release.');
}
const output = path.resolve(process.argv[2] || path.join(root, 'dist'));
fs.mkdirSync(output, { recursive: true });
const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'inbu-broadcast-release-'));
try {
  fs.cpSync(source, path.join(stage, 'broadcast'), {
    recursive: true,
    filter: file => !/\.private\./.test(path.basename(file)) && !['node_modules', '.git'].includes(path.basename(file))
  });
  const archive = path.join(output, archiveName);
  execFileSync('tar', ['-czf', archive, '-C', stage, 'broadcast'], { stdio: 'pipe' });
  const bytes = fs.readFileSync(archive);
  const manifest = {
    version: extension.version,
    coreVersion: extension.ineedbetteruiCoreVersion,
    archive: archiveName,
    sha256: createHash('sha256').update(bytes).digest('hex')
  };
  fs.writeFileSync(path.join(output, 'broadcast-release.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log(JSON.stringify({ archive, manifest }, null, 2));
} finally {
  fs.rmSync(stage, { recursive: true, force: true });
}
