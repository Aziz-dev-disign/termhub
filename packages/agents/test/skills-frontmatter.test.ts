import { describe, expect, it } from 'vitest';
import { SKILL_FRONTMATTER_MAX_BYTES } from '@termhub/shared/constants';
import { parseFrontmatter, splitFrontmatter } from '../src/skills/frontmatter';
import { describeSkill } from '../src/skills/describe';

describe('skills frontmatter', () => {
  it('parses a first-line block and lists its keys', () => {
    const result = parseFrontmatter('---\nname: deploy\ndescription: Ship it\nhooks:\n  pre: ./x.sh\n---\n# Body\n');
    expect(result.kind).toBe('ok');
    expect(result.name).toBe('deploy');
    expect(result.description).toBe('Ship it');
    expect(result.fields).toEqual(['name', 'description', 'hooks']);
    expect(result.body).toBe('# Body\n');
    expect(result.raw).toBe('name: deploy\ndescription: Ship it\nhooks:\n  pre: ./x.sh');
  });

  it('reports a missing frontmatter', () => {
    const result = parseFrontmatter('# Just markdown\n\nText');
    expect(result.kind).toBe('none');
    expect(result.notFirstLine).toBe(false);
    expect(result.body).toBe('# Just markdown\n\nText');
  });

  it('ignores a block that is not on the first line and flags it', () => {
    const result = parseFrontmatter('\n---\nname: x\n---\nbody');
    expect(result.kind).toBe('none');
    expect(result.notFirstLine).toBe(true);
    expect(result.fields).toEqual([]);
  });

  it('does not flag markdown horizontal rules as a misplaced frontmatter', () => {
    expect(parseFrontmatter('# T\n\n---\n\nText\n\n---\n').notFirstLine).toBe(false);
  });

  it('strips a BOM and handles CRLF', () => {
    const result = parseFrontmatter('﻿---\r\nname: crlf\r\ndescription: d\r\n---\r\nline1\r\nline2');
    expect(result.kind).toBe('ok');
    expect(result.name).toBe('crlf');
    expect(result.body).toBe('line1\nline2');
  });

  it('treats an unclosed block as no frontmatter', () => {
    expect(parseFrontmatter('---\nname: x\nno closing').kind).toBe('none');
  });

  it('rejects invalid YAML', () => {
    expect(parseFrontmatter('---\nname: [unclosed\n---\n').kind).toBe('invalid');
    expect(parseFrontmatter('---\n: : :\n  - bad\n---\n').kind).toBe('invalid');
  });

  it('rejects duplicate keys', () => {
    expect(parseFrontmatter('---\nname: a\nname: b\n---\n').kind).toBe('invalid');
  });

  it('rejects an alias bomb (billion laughs) quickly', () => {
    const lines = ['a: &a ["x","x","x","x","x","x","x","x","x"]'];
    const letters = 'bcdefghij';
    let previous = 'a';
    for (const letter of letters) {
      lines.push(`${letter}: &${letter} [${Array(9).fill(`*${previous}`).join(',')}]`);
      previous = letter;
    }
    const started = Date.now();
    const result = parseFrontmatter(`---\n${lines.join('\n')}\n---\n`);
    expect(result.kind).toBe('invalid');
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('refuses a block larger than the cap without parsing it', () => {
    const exact = `---\nd: "${'x'.repeat(SKILL_FRONTMATTER_MAX_BYTES - 5)}"\n---\n`;
    expect(Buffer.byteLength(splitFrontmatter(exact).raw ?? '')).toBe(SKILL_FRONTMATTER_MAX_BYTES);
    expect(parseFrontmatter(exact).kind).toBe('ok');
    const over = `---\nd: "${'x'.repeat(SKILL_FRONTMATTER_MAX_BYTES - 4)}"\n---\n`;
    expect(parseFrontmatter(over).kind).toBe('too-large');
  });

  it('keeps non-mapping documents out', () => {
    expect(parseFrontmatter('---\n- a\n- b\n---\n').kind).toBe('invalid');
    expect(parseFrontmatter('---\njust a string\n---\n').kind).toBe('invalid');
    expect(parseFrontmatter('---\n---\nbody').kind).toBe('ok');
  });

  it('does not resolve custom tags into anything but data', () => {
    const result = parseFrontmatter('---\nname: !!js/function "x"\n---\n');
    // Unknown tag: either refused or kept as a plain value, never executed.
    expect(['ok', 'invalid']).toContain(result.kind);
    if (result.kind === 'ok') expect(typeof result.name === 'string' || result.name === undefined).toBe(true);
  });
});

describe('skills describe (frontmatter -> metadata)', () => {
  const base = { scope: 'user' as const, partial: false, checkReservedSynced: false };
  const data = (text: string) => Buffer.from(text, 'utf8');

  it('treats a non-string name as absent and warns', () => {
    const described = describeSkill({ ...base, format: 'claude-skill', baseName: 'folder', data: data('---\nname: 42\ndescription: d\n---\n') });
    expect(described.name).toBe('folder');
    expect(described.nameOrigin).toBe('directory');
    expect(described.warnings).toContainEqual({ code: 'name-missing', detail: 'not-a-string' });
  });

  it('loads a Claude skill with invalid YAML using its folder name (malformed)', () => {
    const described = describeSkill({ ...base, format: 'claude-skill', baseName: 'broken', data: data('---\nname: [\n---\nbody') });
    expect(described.state).toBe('malformed');
    expect(described.name).toBe('broken');
    expect(described.fields).toEqual([]);
    expect(described.warnings.map((w) => w.code)).toContain('yaml-invalid');
  });

  it('flags frontmatter-too-large / not-first-line / missing', () => {
    const big = describeSkill({ ...base, format: 'claude-skill', baseName: 'b', data: data(`---\nd: "${'x'.repeat(20_000)}"\n---\n`) });
    expect(big.warnings.map((w) => w.code)).toContain('frontmatter-too-large');
    expect(big.state).toBe('malformed');
    const later = describeSkill({ ...base, format: 'claude-skill', baseName: 'l', data: data('# t\n---\nname: x\n---\n') });
    expect(later.warnings.map((w) => w.code)).toContain('frontmatter-not-first-line');
    const none = describeSkill({ ...base, format: 'claude-skill', baseName: 'n', data: data('# t') });
    expect(none.warnings.map((w) => w.code)).toEqual(['frontmatter-missing', 'description-missing']);
  });

  it('cuts a long description', () => {
    const described = describeSkill({ ...base, format: 'claude-skill', baseName: 'x', data: data(`---\ndescription: ${'d'.repeat(2000)}\n---\n`) });
    expect(described.description).toHaveLength(1024);
    expect(described.warnings.map((w) => w.code)).toContain('description-too-long');
  });

  it('flags invalid UTF-8 and more than 500 lines', () => {
    const bytes = Buffer.concat([data('---\ndescription: d\n---\n'), Buffer.from([0xc3, 0x28]), data('\n'.repeat(600))]);
    const described = describeSkill({ ...base, format: 'claude-skill', baseName: 'x', data: bytes });
    expect(described.warnings.map((w) => w.code)).toEqual(expect.arrayContaining(['invalid-utf8', 'skill-md-too-long']));
  });

  it('does not flag a UTF-8 sequence cut by the bounded read', () => {
    const full = data('---\ndescription: é\n---\n');
    const cut = full.subarray(0, full.indexOf(0xa9)); // drops the 2nd byte of "é"
    const described = describeSkill({ ...base, format: 'claude-skill', baseName: 'x', data: cut, partial: true });
    expect(described.warnings.map((w) => w.code)).not.toContain('invalid-utf8');
  });

  it('marks NUL bytes as binary', () => {
    const described = describeSkill({ ...base, format: 'claude-skill', baseName: 'x', data: Buffer.from([0x2d, 0, 0x2d]) });
    expect(described.state).toBe('binary');
  });

  it('never takes a legacy command name from the frontmatter and lists `name` as unknown', () => {
    const described = describeSkill({
      ...base,
      format: 'claude-command',
      baseName: 'deploy',
      commandDirs: ['ops', 'prod'],
      data: data('---\nname: other\ndescription: d\n---\n'),
    });
    expect(described.name).toBe('deploy');
    expect(described.nameOrigin).toBe('file');
    expect(described.invocation).toBe('/ops:prod:deploy');
    expect(described.warnings).toContainEqual({ code: 'unknown-fields', detail: 'name' });
  });
});
