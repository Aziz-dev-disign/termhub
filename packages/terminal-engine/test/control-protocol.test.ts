import { describe, expect, it } from 'vitest';
import {
  ControlModeParser,
  buildSendKeysCommands,
  decodeOutputValue,
  dropDuplicateTerminalReplies,
  type ControlBlock,
} from '../src/control-protocol';

function collect() {
  const outputs: Array<[string, Buffer]> = [];
  const blocks: ControlBlock[] = [];
  const notes: string[] = [];
  const exits: Array<string | null> = [];
  const parser = new ControlModeParser({
    onOutput: (p, d) => outputs.push([p, d]),
    onBlock: (b) => blocks.push(b),
    onExit: (r) => exits.push(r),
    onNotification: (n) => notes.push(n),
  });
  return { parser, outputs, blocks, notes, exits };
}

describe('control mode protocol', () => {
  it('decodes octal escapes and keeps raw UTF-8 bytes', () => {
    const value = Buffer.concat([Buffer.from('a\\033[31m\\134x'), Buffer.from('é', 'utf8'), Buffer.from('\\015\\012')]);
    expect(decodeOutputValue(value).toString('utf8')).toBe('a\x1b[31m\\xé\r\n');
  });

  it('parses blocks, output and notifications across arbitrary chunk boundaries', () => {
    const stream = Buffer.from(
      [
        '%begin 1 10 0',
        '%end 1 10 0',
        '%session-changed $0 s',
        '%begin 2 11 1',
        'line one',
        '%end 9 99 1',
        'é line',
        '%end 2 11 1',
        '%output %3 hi\\015\\012',
        '%begin 3 12 1',
        'bad',
        '%error 3 12 1',
        '%exit detached',
        '',
      ].join('\n'),
      'utf8',
    );
    const c = collect();
    // Feed byte by byte (worst case splitting, including inside UTF-8).
    for (let i = 0; i < stream.length; i++) c.parser.feed(stream.subarray(i, i + 1));
    expect(c.blocks.map((b) => [b.number, b.error, b.text])).toEqual([
      [10, false, ''],
      [11, false, 'line one\n%end 9 99 1\né line'],
      [12, true, 'bad'],
    ]);
    expect(c.outputs.map(([p, d]) => [p, d.toString()])).toEqual([['%3', 'hi\r\n']]);
    expect(c.notes).toEqual(['%session-changed $0 s']);
    expect(c.exits).toEqual(['detached']);
  });

  it('builds hex send-keys commands in bounded chunks', () => {
    const cmds = buildSendKeysCommands('%1', Buffer.from('A\x02é'), 2);
    expect(cmds).toEqual(['send-keys -H -t %1 41 02', 'send-keys -H -t %1 c3 a9']);
  });

  it('drops only chunks made entirely of replies tmux already answers', () => {
    expect(dropDuplicateTerminalReplies('\x1b[?1;2c')).toBe('');
    expect(dropDuplicateTerminalReplies('\x1b[>0;276;0c\x1b[24;1R')).toBe('');
    expect(dropDuplicateTerminalReplies('\x1bP>|xterm.js(6.0.0)\x1b\\')).toBe('');
    expect(dropDuplicateTerminalReplies('\x1b[?2004;2$y')).toBe('');
    // User input and ambiguous keys pass through untouched.
    expect(dropDuplicateTerminalReplies('\x1b[1;5R')).toBe('\x1b[1;5R'); // Ctrl+F3
    expect(dropDuplicateTerminalReplies('\x1b[A')).toBe('\x1b[A');
    expect(dropDuplicateTerminalReplies('ls\r')).toBe('ls\r');
    expect(dropDuplicateTerminalReplies('\x1b]11;rgb:0000/0000/0000\x1b\\')).toBe('\x1b]11;rgb:0000/0000/0000\x1b\\');
    expect(dropDuplicateTerminalReplies('\x1b[?1;2cX')).toBe('\x1b[?1;2cX');
  });
});
