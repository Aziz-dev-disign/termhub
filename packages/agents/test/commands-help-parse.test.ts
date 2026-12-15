import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  HELP_DESCRIPTION_MAX,
  HELP_PARSE_MAX_BYTES,
  HELP_PARSE_MAX_ITEMS,
  HELP_PARSE_MAX_LINE_CHARS,
  HELP_PARSE_MAX_LINES,
} from '@termhub/shared/constants';
import { parseHelp, sanitizeHelpText } from '../src/commands';

const fixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/commands/${name}`, import.meta.url), 'utf8');
const CLAUDE = fixture('claude-help-2.1.345.txt');
const CODEX = fixture('codex-help-0.174.0-alpha.17.txt');

describe('sanitizeHelpText', () => {
  it('strips ANSI, control characters and bidi controls; keeps \\n and \\t; normalizes CR', () => {
    expect(sanitizeHelpText('\u001b[1m--x\u001b[0m\r\n\tok\u0007\u0000‮evil⁦‏\rnext\u009b')).toBe(
      '--x\n\tokevil\nnext',
    );
    expect(sanitizeHelpText('\u001b]8;;https://x\u0007link\u001b]8;;\u0007')).toBe('link');
  });
});

describe('parseHelp: real fixtures', () => {
  it('Claude Code 2.1.345 (commander): 67 options, 19 subcommands', () => {
    const help = parseHelp(CLAUDE);
    expect(help.state).toBe('ok');
    expect(help.options).toHaveLength(67);
    expect(help.subcommands).toHaveLength(19);
    expect(help.options[0]).toEqual({
      long: '--add-dir',
      short: null,
      argument: '<directories...>',
      description: 'More directories Claude can access',
    });
    expect(help.options.find((o) => o.long === '--resume')).toEqual({
      long: '--resume',
      short: '-r',
      argument: '[value]',
      description: 'Resume a conversation by session ID or name, or pick from a list (optionally with a search term)',
    });
    // Two long spellings: the last is canonical, the first is kept as the alternative.
    expect(help.options.find((o) => o.long === '--allowed-tools')).toMatchObject({
      short: '--allowedTools',
      argument: '<tools...>',
      description: 'Comma or space-separated list of tool names to allow (e.g. "Bash(git *) Edit")',
    });
    expect(help.options.find((o) => o.long === '--background')?.short).toBe('--bg');
    // First sentence of a wrapped description.
    expect(help.options.find((o) => o.long === '--agent')?.description).toBe('Agent for the current session.');
    expect(help.options.find((o) => o.long === '--version')?.short).toBe('-v');
    // Continuation lines starting with "--" are not options.
    expect(help.options.some((o) => o.long.startsWith('--system-prompt['))).toBe(false);
    for (const option of help.options) expect(option.description.length).toBeLessThanOrEqual(HELP_DESCRIPTION_MAX);

    expect(help.subcommands.find((s) => s.name === 'plugin')).toEqual({
      name: 'plugin',
      aliases: ['plugins'],
      argument: null,
      description: 'Manage Claude Code plugins',
      experimental: false,
    });
    expect(help.subcommands.find((s) => s.name === 'attach')?.argument).toBe('<id|name>');
    expect(help.subcommands.find((s) => s.name === 'stop')).toMatchObject({ aliases: ['kill'], argument: '<id>' });
    expect(help.subcommands.find((s) => s.name === 'update')?.aliases).toEqual(['upgrade']);
    expect(help.subcommands.find((s) => s.name === 'mcp')?.argument).toBeNull();
    expect(help.subcommands.find((s) => s.name === 'import')?.argument).toBe('[options] [source]');
  });

  it('Codex 0.174.0-alpha.17 (clap): 26 options, 28 subcommands (help included)', () => {
    const help = parseHelp(CODEX);
    expect(help.state).toBe('ok');
    expect(help.options).toHaveLength(26);
    expect(help.subcommands).toHaveLength(28);
    expect(help.subcommands.map((s) => s.name)).toContain('help');
    expect(help.subcommands.find((s) => s.name === 'exec')).toEqual({
      name: 'exec',
      aliases: ['e'],
      argument: null,
      description: 'Run Codex non-interactively',
      experimental: false,
    });
    // Alias on a wrapped continuation line.
    expect(help.subcommands.find((s) => s.name === 'apply')).toMatchObject({
      aliases: ['a'],
      description: 'Apply the latest diff produced by Codex agent as a `git apply` to your local working tree',
    });
    expect(help.subcommands.find((s) => s.name === 'app-server')).toMatchObject({
      experimental: true,
      description: 'Run the app server or related tooling',
    });
    expect(help.subcommands.find((s) => s.name === 'cloud')?.experimental).toBe(true);
    expect(help.subcommands.filter((s) => s.experimental).map((s) => s.name)).toEqual([
      'app-server',
      'remote-control',
      'migrate-nfs-db',
      'cloud',
      'exec-server',
    ]);
    expect(help.options[0]).toEqual({
      long: '--config',
      short: '-c',
      argument: '<key=value>',
      description: 'Override a configuration value that would otherwise be loaded from `~/.codex/config.toml`.',
    });
    expect(help.options.find((o) => o.long === '--image')?.argument).toBe('<FILE>...');
    // Only the first paragraph; "Possible values" lines are not options.
    expect(help.options.find((o) => o.long === '--ask-for-approval')).toEqual({
      long: '--ask-for-approval',
      short: '-a',
      argument: '<APPROVAL_POLICY>',
      description: 'Configure when the model requires human approval before executing a command',
    });
    expect(help.options.find((o) => o.long === '--help')?.short).toBe('-h');
    expect(help.options.find((o) => o.long === '--version')?.short).toBe('-V');
    expect(help.options.find((o) => o.long === '--enable')?.short).toBeNull();
  });

  it('ANSI colors and CRLF give the same result', () => {
    const colored = CODEX.replace(/^( {2})(exec)\b/m, '$1\u001b[1m$2\u001b[0m').replace(/\n/g, '\r\n');
    expect(parseHelp(colored)).toEqual(parseHelp(CODEX));
  });
});

describe('parseHelp: states and limits', () => {
  it('null → unavailable; empty / prose / sections without items → unparsed', () => {
    expect(parseHelp(null)).toEqual({ state: 'unavailable', options: [], subcommands: [] });
    expect(parseHelp('')).toEqual({ state: 'unparsed', options: [], subcommands: [] });
    expect(parseHelp('Usage: tool\n\nJust some prose.\n  --not-an-option here')).toMatchObject({ state: 'unparsed' });
    expect(parseHelp('Options:\n\nCommands:\n')).toMatchObject({ state: 'unparsed' });
  });

  it('binary-like input → unparsed', () => {
    expect(parseHelp(`Options:\n  --a  x\u0000`)).toEqual({ state: 'unparsed', options: [], subcommands: [] });
    const noisy = `Options:\n  --a  x\n${'\u0001\u0002\u0003\u0004\u0005'.repeat(20)}`;
    expect(parseHelp(noisy).state).toBe('unparsed');
  });

  it('control characters inside descriptions are removed', () => {
    const help = parseHelp('Options:\n  --a  hello\u0007 ‮world\n');
    expect(help.options[0]?.description).toBe('hello world');
  });

  it('over HELP_PARSE_MAX_BYTES → truncated, the kept prefix is parsed', () => {
    const filler = `${'  x'.padEnd(80, 'y')}\n`.repeat(Math.ceil(HELP_PARSE_MAX_BYTES / 81) + 10);
    const help = parseHelp(`Options:\n  --first  First\n${filler}  --last  Last\n`);
    expect(help.state).toBe('truncated');
    expect(help.options.map((o) => o.long)).toEqual(['--first']);
  });

  it('over HELP_PARSE_MAX_LINES → truncated', () => {
    const lines = Array.from({ length: HELP_PARSE_MAX_LINES + 5 }, (_, i) => `          continuation ${i}`);
    const help = parseHelp(`Options:\n  --first  First\n${lines.join('\n')}\n  --last  Last`);
    expect(help.state).toBe('truncated');
    expect(help.options.map((o) => o.long)).toEqual(['--first']);
  });

  it('lines longer than HELP_PARSE_MAX_LINE_CHARS are ignored', () => {
    const long = `  --huge  ${'z'.repeat(HELP_PARSE_MAX_LINE_CHARS)}`;
    const help = parseHelp(`Options:\n  --a  A\n${long}\n  --b  B`);
    expect(help.state).toBe('ok');
    expect(help.options.map((o) => o.long)).toEqual(['--a', '--b']);
  });

  it('more than HELP_PARSE_MAX_ITEMS items → truncated at the limit', () => {
    const options = Array.from({ length: HELP_PARSE_MAX_ITEMS + 20 }, (_, i) => `  --opt-${i}  Option ${i}`);
    const help = parseHelp(`Options:\n${options.join('\n')}\n\nCommands:\n  late  Late command`);
    expect(help.state).toBe('truncated');
    expect(help.options).toHaveLength(HELP_PARSE_MAX_ITEMS);
    expect(help.subcommands).toHaveLength(0);
  });

  it('long descriptions are clipped to HELP_DESCRIPTION_MAX', () => {
    const words = Array.from({ length: 30 }, () => 'lorem ipsum dolor').join(' ');
    const lines = words.match(/.{1,60}(\s|$)/g)!.map((line) => `            ${line.trim()}`);
    const help = parseHelp(`Options:\n  --a  ${lines.join('\n')}`);
    expect(help.options[0]!.description.length).toBe(HELP_DESCRIPTION_MAX);
    expect(help.options[0]!.description.endsWith('…')).toBe(true);
  });

  it('duplicates are kept once; other sections are ignored', () => {
    const help = parseHelp('Arguments:\n  [PROMPT]  The prompt\n\nOptions:\n  --a  First\n  --a  Again\n\nCommands:\n  run  Run\n  run  Again');
    expect(help.options).toEqual([{ long: '--a', short: null, argument: null, description: 'First' }]);
    expect(help.subcommands).toHaveLength(1);
  });

  it('a short-only option keeps its short form as long', () => {
    expect(parseHelp('Options:\n  -x  Short only').options[0]).toMatchObject({ long: '-x', short: null });
  });

  it('never throws on random input', () => {
    let seed = 42;
    const random = (): number => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed / 2 ** 31;
    };
    const alphabet = ['Options:\n', 'Commands:\n', '  ', '--', '-', '|', '<', '[', ']', '>', '\n', ' ', 'a', 'Z', '.', '\t', '\r'];
    for (let round = 0; round < 300; round += 1) {
      const bytes = Buffer.from(Array.from({ length: 200 + Math.floor(random() * 800) }, () => Math.floor(random() * 256)));
      expect(() => parseHelp(bytes.toString('utf8'))).not.toThrow();
      expect(() => parseHelp(bytes.toString('latin1'))).not.toThrow();
      const tokens = Array.from({ length: 300 }, () => alphabet[Math.floor(random() * alphabet.length)]).join('');
      const result = parseHelp(tokens);
      expect(['ok', 'truncated', 'unparsed']).toContain(result.state);
    }
  });
});
