// What the user chose in "ineedbetterui setup", kept in the home folder so an
// npm update installs into the same agents again.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const TOOL_NAMES = { codex: 'Codex', claude: 'Claude Code', antigravity: 'Antigravity' };

const choiceFile = () => path.join(os.homedir(), '.ineedbetterui', 'setup.json');

// null when setup never ran or its file cannot be used: every agent then
// counts as chosen, which is how an install without setup behaves.
export function readSetupChoice() {
  try {
    const { tools, hooks } = JSON.parse(fs.readFileSync(choiceFile(), 'utf8'));
    const known = Object.keys(TOOL_NAMES).filter(tool => tools.includes(tool));
    return known.length ? { tools: known, hooks: hooks !== false } : null;
  } catch {
    return null;
  }
}

export function writeSetupChoice({ tools, hooks }) {
  fs.mkdirSync(path.dirname(choiceFile()), { recursive: true });
  fs.writeFileSync(choiceFile(), `${JSON.stringify({ tools, hooks }, null, 2)}\n`, 'utf8');
}

export function removeSetupChoice() {
  fs.rmSync(choiceFile(), { force: true });
  try { fs.rmdirSync(path.dirname(choiceFile())); } catch {}
}
