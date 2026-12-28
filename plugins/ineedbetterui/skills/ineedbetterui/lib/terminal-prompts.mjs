// Questions drawn in the terminal: a guide line down the left, lists moved
// through with the arrow keys, and each answered step folded to one line.
import readline from 'node:readline';

const UNICODE = {
  start: '┌', bar: '│', end: '└', active: '◆', done: '◇', failed: '■', pointer: '❯',
  on: '●', off: '○', checked: '◼', unchecked: '◻', line: '─', corner: '╮', joint: '├', close: '╯',
  dot: '·', upDown: '↑↓', leftRight: '←→', spin: ['◒', '◐', '◓', '◑']
};
const ASCII = {
  start: '+', bar: '|', end: '+', active: '*', done: 'o', failed: 'x', pointer: '>',
  on: '(*)', off: '( )', checked: '[x]', unchecked: '[ ]', line: '-', corner: '+', joint: '+', close: '+',
  dot: '-', upDown: 'up/down', leftRight: 'left/right', spin: ['-', '\\', '|', '/']
};
const SAMPLE = '│└◆◇■❯●○◼◻─╮·↑←◒█╗';
const MEASURE_TIMEOUT_MS = 300;
const COLOURS = { cyan: 36, green: 32, red: 31, yellow: 33, gray: 90, dim: 2, bold: 1 };
const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]|[\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]/u;

export class PromptCancelled extends Error {}

const charWidth = char => (WIDE.test(char) ? 2 : 1);
const textWidth = text => [...text].reduce((width, char) => width + charWidth(char), 0);

// Cuts a coloured line to the terminal, since a wrapped line cannot be redrawn.
function fit(line, columns) {
  let width = 0;
  let result = '';
  for (const part of line.split(/(\u001b\[\d+m)/)) {
    if (part.startsWith('\u001b')) { result += part; continue; }
    for (const char of part) {
      width += charWidth(char);
      if (width < columns) result += char;
    }
  }
  return result;
}

// Breaks at spaces where it can, and keeps the indent on the lines that follow.
export function wrapText(text, columns) {
  const indent = text.match(/^\s*/)[0];
  const lines = [];
  let line = indent;
  for (let word of text.trim().split(' ')) {
    const joined = line === indent ? line + word : `${line} ${word}`;
    if (textWidth(joined) <= columns) { line = joined; continue; }
    if (line !== indent) { lines.push(line); line = indent; }
    while (textWidth(line + word) > columns) {
      let head = '';
      for (const char of word) {
        if (head && textWidth(line + head + char) > columns) break;
        head += char;
      }
      if (head === word) break;
      lines.push(line + head);
      word = word.slice(head.length);
    }
    line += word;
  }
  return [...lines, line];
}

// Some consoles that read a legacy code page draw these symbols two cells wide,
// which breaks every line. The terminal is asked where the cursor ended up.
export function drawsSymbols(input, output, fallback) {
  if (!input.isTTY || !output.isTTY) return Promise.resolve(fallback);
  return new Promise(resolve => {
    let reply = '';
    const finish = result => {
      clearTimeout(timer);
      input.removeListener('data', read);
      output.write('\r\u001b[K');
      resolve(result);
    };
    const read = chunk => {
      reply += chunk;
      const column = reply.match(/\u001b\[\d+;(\d+)R/)?.[1];
      if (column) finish(Number(column) === [...SAMPLE].length + 1);
    };
    const timer = setTimeout(() => finish(fallback), MEASURE_TIMEOUT_MS);
    input.on('data', read);
    output.write(`\r${SAMPLE}\u001b[6n`);
  });
}

export async function createPrompts({ input, output, unicode = true, colour = true }) {
  const raw = on => { if (input.isTTY) input.setRawMode(on); };
  const columns = () => output.columns || 80;
  const paint = (name, text) => (colour && text ? `\u001b[${COLOURS[name]}m${text}\u001b[0m` : text);
  const write = lines => output.write(`${lines.map(line => fit(line, columns())).join('\n')}\n`);
  let listener = null;
  let ended = false;
  const onKey = (text, key = {}) => listener?.(key.ctrl && key.name === 'c' ? 'cancel' : key.name === 'escape' ? 'cancel' : key.name || text, text);
  const onEnd = () => { ended = true; listener?.('cancel'); };

  readline.emitKeypressEvents(input);
  raw(true);
  input.on('keypress', onKey);
  input.once('end', onEnd);
  input.resume();
  const symbols = await drawsSymbols(input, output, unicode) ? UNICODE : ASCII;
  const bar = paint('gray', symbols.bar);
  output.write('\u001b[?25l');

  // One question. render() returns its lines while it is open; handle() returns
  // the answer to finish with, or undefined to stay open.
  function question(message, { render, handle, summary }) {
    return new Promise((resolve, reject) => {
      let drawn = 0;
      const draw = lines => {
        if (drawn) output.write(`\u001b[${drawn}A\r\u001b[0J`);
        write(lines);
        drawn = lines.length;
      };
      const open = () => {
        const edge = paint('cyan', symbols.bar);
        draw([bar, `${paint('cyan', symbols.active)}  ${paint('bold', message)}`, ...render().map(line => `${edge}${line}`), paint('cyan', symbols.end)]);
      };
      const close = (mark, note) => {
        listener = null;
        draw([bar, `${mark}  ${message}`, `${bar}  ${paint('dim', note)}`]);
      };
      listener = (key, text) => {
        if (key === 'cancel') {
          close(paint('red', symbols.failed), 'Cancelled');
          reject(new PromptCancelled('Cancelled.'));
          return;
        }
        const answer = handle(key, text);
        if (answer === undefined) { open(); return; }
        close(paint('green', symbols.done), summary(answer));
        resolve(answer);
      };
      open();
      if (ended) listener('cancel');
    });
  }

  const help = parts => `  ${paint('dim', parts.join(` ${symbols.dot} `))}`;
  const explain = detail => (detail ? wrapText(detail, columns() - 5).map(line => `  ${paint('dim', line)}`) : []);

  return {
    symbols: symbols === UNICODE ? 'unicode' : 'ascii',
    start(title) { write([`${paint('gray', symbols.start)}  ${title}`]); },
    finish(text) { write([bar, ...wrapText(text, columns() - 5).map((line, index) => `${index ? ' ' : paint('gray', symbols.end)}  ${line}`)]); },
    // A framed block of text, for what the user should read before going on.
    note(title, lines) {
      const room = Math.max(20, columns() - 7);
      const body = lines.flatMap(line => wrapText(line, room));
      const inner = Math.max(textWidth(title) + 1, ...body.map(textWidth)) + 4;
      const row = text => `${bar}  ${text}${' '.repeat(inner - 2 - textWidth(text))}${bar}`;
      write([
        bar,
        `${paint('green', symbols.done)}  ${title} ${paint('gray', symbols.line.repeat(inner - 3 - textWidth(title)) + symbols.corner)}`,
        row(''), ...body.map(row), row(''),
        paint('gray', `${symbols.joint}${symbols.line.repeat(inner)}${symbols.close}`)
      ]);
    },
    // options: { value, label, hint }. Resolves to the chosen values in their given order.
    multiselect({ message, options, initial = [], required = '' }) {
      const chosen = new Set(initial);
      let index = 0;
      let problem = '';
      const width = Math.max(...options.map(option => textWidth(option.label)));
      const picked = () => options.filter(option => chosen.has(option.value));
      return question(message, {
        render: () => [
          ...options.map((option, i) => {
            const here = i === index;
            const box = chosen.has(option.value) ? paint('green', symbols.checked) : paint('dim', symbols.unchecked);
            const label = option.label + ' '.repeat(width - textWidth(option.label));
            return ` ${here ? paint('cyan', symbols.pointer) : ' '} ${box} ${here ? paint('cyan', label) : label}  ${paint('dim', option.hint || '')}`;
          }),
          '',
          problem ? `  ${paint('yellow', problem)}` : help([`${symbols.upDown} move`, 'space select', 'a all', 'enter confirm'])
        ],
        handle: key => {
          problem = '';
          if (key === 'up' || key === 'k') index = (index + options.length - 1) % options.length;
          else if (key === 'down' || key === 'j') index = (index + 1) % options.length;
          else if (key === 'space') {
            const { value } = options[index];
            if (!chosen.delete(value)) chosen.add(value);
          } else if (key === 'a') {
            const all = picked().length === options.length;
            for (const { value } of options) { if (all) chosen.delete(value); else chosen.add(value); }
          } else if (key === 'return' || key === 'enter') {
            if (picked().length || !required) return picked().map(option => option.value);
            problem = required;
          }
          return undefined;
        },
        summary: () => picked().map(option => option.label).join(', ') || 'none'
      });
    },
    confirm({ message, detail = '', initial = true }) {
      let yes = initial;
      const choice = (label, on) => (on ? `${paint('green', symbols.on)} ${label}` : paint('dim', `${symbols.off} ${label}`));
      return question(message, {
        render: () => [...explain(detail), `  ${choice('Yes', yes)} ${paint('dim', '/')} ${choice('No', !yes)}`, '', help([`${symbols.leftRight} change`, 'y/n answer', 'enter confirm'])],
        handle: key => {
          if (key === 'y') { yes = true; return yes; }
          if (key === 'n') { yes = false; return yes; }
          if (key === 'return' || key === 'enter') return yes;
          if (['left', 'right', 'up', 'down', 'tab', 'space', 'h', 'l'].includes(key)) yes = !yes;
          return undefined;
        },
        summary: answer => (answer ? 'Yes' : 'No')
      });
    },
    // Shows that work is going on. work() returns the lines to leave under the step.
    async task(label, doneLabel, work) {
      let frame = 0;
      const show = mark => output.write(`\r\u001b[K${fit(`${mark}  ${label}`, columns())}`);
      const spin = () => show(paint('cyan', symbols.spin[frame++ % symbols.spin.length]));
      const interrupted = () => {
        output.write(`\r\u001b[K\u001b[?25h${paint('red', symbols.failed)}  Interrupted. Run setup again to finish it.\n`);
        process.exit(130);
      };
      // Ctrl+C must reach the programs being run, so the keys are the terminal's again.
      raw(false);
      process.once('SIGINT', interrupted);
      write([bar]);
      spin();
      const timer = setInterval(spin, 100);
      try {
        const lines = await work();
        output.write('\r\u001b[K');
        write([`${paint('green', symbols.done)}  ${doneLabel}`, ...lines.flatMap(line => wrapText(line, columns() - 5)).map(line => `${bar}  ${paint('dim', line)}`)]);
      } catch (error) {
        show(paint('red', symbols.failed));
        output.write('\n');
        throw error;
      } finally {
        clearInterval(timer);
        process.removeListener('SIGINT', interrupted);
        raw(true);
      }
    },
    close() {
      input.removeListener('keypress', onKey);
      input.removeListener('end', onEnd);
      raw(false);
      input.pause();
      output.write('\u001b[?25h');
    }
  };
}
