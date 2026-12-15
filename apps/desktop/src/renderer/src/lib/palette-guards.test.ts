import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { PALETTE_SOURCES, PALETTE_VERIFICATIONS } from './palette-contract';
import { PALETTE_KIND_ORDER } from './palette-search';
import { describe, expect, it } from 'vitest';

import { MESSAGES } from './i18n/messages';

const here = dirname(fileURLToPath(import.meta.url));
const read = (relative: string): string => readFileSync(join(here, relative), 'utf8');

describe('Phase 5 palette: static security guard', () => {
  const files = ['palette-sources.ts', 'palette-loading.ts', 'palette-run.ts', '../components/search/CommandPalette.tsx'];
  const forbidden = ['termhub.terminal', 'typeText', 'sessions.create', '.restart(', 'openExternal', 'dangerouslySetInnerHTML', 'sessions.stop', 'sessions.delete', 'console.'];
  for (const file of files) {
    it(`${file} never runs, types, opens or logs`, () => {
      const source = read(file);
      for (const token of forbidden) expect(source.includes(token), `${file} contains ${token}`).toBe(false);
      expect(/\bterminal\.(write|input|send)/.test(source)).toBe(false);
    });
  }
});

describe('Phase 5 palette: i18n', () => {
  const kinds = Object.keys(PALETTE_KIND_ORDER);
  for (const language of ['en', 'fr'] as const) {
    const t = MESSAGES[language].search.palette;
    it(`${language}: every kind, source and verification has a label`, () => {
      for (const kind of kinds) expect((t.kind as Record<string, string>)[kind], kind).toBeTruthy();
      for (const source of PALETTE_SOURCES) expect(t.source[source], source).toBeTruthy();
      for (const verification of PALETTE_VERIFICATIONS) expect(t.verification[verification], verification).toBeTruthy();
      for (const kind of ['cli-command', 'cli-option', 'slash-command', 'skill', 'workflow'] as const) {
        expect(t.commandCategory[kind]('Claude Code')).toContain('Claude Code');
      }
      expect(t.neverRuns).toBeTruthy();
      expect(t.hiddenMore(2)).toContain('2');
    });
  }

  it('fr and en have the same palette keys', () => {
    const keys = (value: unknown, path = ''): string[] =>
      typeof value === 'object' && value !== null
        ? Object.entries(value).flatMap(([k, v]) => keys(v, `${path}.${k}`))
        : [path];
    expect(keys(MESSAGES.fr.search.palette).sort()).toEqual(keys(MESSAGES.en.search.palette).sort());
  });

  it('wording: required labels', () => {
    const en = MESSAGES.en.search.palette;
    expect(en.source['official-docs']).toBe('Official documentation');
    expect(en.source['local-help']).toBe('Local help');
    expect(en.source['local-file']).toBe('Local file');
    expect(en.verification.unverified).toBe('Not verified');
    expect(en.verification['version-unconfirmed']).toBe('Version not confirmed');
    expect(en.verification['requires-newer']).toBe('Needs a newer version');
    expect(en.inSessionHint).toBe('Type it inside the agent session');
    expect(en.neverRuns).toBe('Selecting never runs a command');
  });
});
