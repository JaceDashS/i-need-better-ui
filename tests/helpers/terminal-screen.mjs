// A small terminal: keeps the lines a program drew, following the few cursor
// and erase codes the setup screen uses, and answers where the cursor is.
import { PassThrough } from 'node:stream';

const WIDE = /[\uac00-\ud7a3]/;

export function createScreen({ columns = 80, symbolWidth = 1, answersCursor = true, onChange = () => {} } = {}) {
  const input = new PassThrough();
  const output = new PassThrough();
  const rows = [''];
  let [row, column, raw, cursorShown] = [0, 0, false, true];
  Object.assign(input, { isTTY: true, setRawMode: on => { raw = on; } });
  Object.assign(output, { isTTY: true, columns });
  const put = char => {
    const width = char.charCodeAt(0) >= 0x2190 && !WIDE.test(char) ? symbolWidth : WIDE.test(char) ? 2 : 1;
    if (column + width > columns) { row += 1; column = 0; rows[row] ??= ''; }
    rows[row] = rows[row].slice(0, column).padEnd(column) + char + rows[row].slice(column + 1);
    column += width;
  };
  output.on('data', chunk => {
    for (const [part, code, letter] of String(chunk).matchAll(/\u001b\[(\??\d*)([A-Za-z])|[^\u001b]/gu)) {
      if (!letter) {
        if (part === '\n') { row += 1; column = 0; rows[row] ??= ''; } else if (part === '\r') column = 0; else put(part);
      } else if (letter === 'A') row = Math.max(0, row - Number(code || 1));
      else if (letter === 'J') { rows[row] = rows[row].slice(0, column); rows.length = row + 1; }
      else if (letter === 'K') rows[row] = rows[row].slice(0, column);
      else if (letter === 'n' && answersCursor) setImmediate(() => input.write(`\u001b[1;${column + 1}R`));
      else if (code === '?25') cursorShown = letter === 'h';
    }
    onChange();
  });
  return { input, output, text: () => rows.join('\n'), state: () => ({ raw, cursorShown }) };
}
