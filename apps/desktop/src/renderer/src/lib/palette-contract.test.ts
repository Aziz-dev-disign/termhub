import { describe, expect, it } from 'vitest';
import { COMMAND_AVAILABILITIES, DOC_STATUSES, IN_SESSION_KINDS } from '@termhub/shared/commands';
import {
  IN_SESSION_COMMAND_KINDS,
  PALETTE_KIND_CAPS,
  PALETTE_KIND_ORDER,
  PALETTE_SOURCES,
  PALETTE_TOTAL_LIMIT,
  PALETTE_VERIFICATIONS,
  loadStateOf,
  parsePaletteQuery,
  shouldLoad,
  sourceOfCommand,
  verificationOf,
} from './palette-contract';

describe('palette contract', () => {
  it('verification: five distinct states, removed never grouped with unverified', () => {
    expect(PALETTE_VERIFICATIONS).toEqual(['verified', 'unverified', 'version-unconfirmed', 'removed', 'requires-newer', 'not-applicable']);
    const seen = new Set<string>();
    for (const availability of COMMAND_AVAILABILITIES) {
      for (const docStatus of DOC_STATUSES) seen.add(verificationOf({ availability, docStatus }));
    }
    for (const v of ['verified', 'unverified', 'version-unconfirmed', 'removed', 'requires-newer']) expect(seen.has(v), v).toBe(true);
    expect(seen.has('not-applicable')).toBe(false);
  });

  it('verification precedence', () => {
    expect(verificationOf({ availability: 'removed', docStatus: 'removed' })).toBe('removed');
    expect(verificationOf({ availability: 'removed', docStatus: 'documented' })).toBe('removed');
    expect(verificationOf({ availability: 'requires-newer', docStatus: 'documented' })).toBe('requires-newer');
    expect(verificationOf({ availability: 'version-unconfirmed', docStatus: 'documented' })).toBe('version-unconfirmed');
    expect(verificationOf({ availability: 'detected-undocumented', docStatus: 'not-documented' })).toBe('unverified');
    expect(verificationOf({ availability: 'documented-detected', docStatus: 'unknown' })).toBe('unverified');
    expect(verificationOf({ availability: 'documented-detected', docStatus: 'documented' })).toBe('verified');
    // Not detected locally never means unverified or unavailable (Phase 3).
    expect(verificationOf({ availability: 'documented-not-detected', docStatus: 'documented' })).toBe('verified');
    expect(verificationOf({ availability: 'agent-unavailable', docStatus: 'documented' })).toBe('verified');
    expect(verificationOf({ availability: 'documented', docStatus: 'documented' })).toBe('verified');
  });

  it('sources', () => {
    expect(PALETTE_SOURCES).toEqual(['termhub', 'tmux', 'official-docs', 'local-help', 'local-file']);
    expect(sourceOfCommand({ docStatus: 'documented' })).toBe('official-docs');
    expect(sourceOfCommand({ docStatus: 'removed' })).toBe('official-docs');
    expect(sourceOfCommand({ docStatus: 'not-documented' })).toBe('local-help');
    expect(sourceOfCommand({ docStatus: 'unknown' })).toBe('local-help');
  });

  it('load states keep idle, loading, loaded (even empty) and error apart', () => {
    expect(loadStateOf('idle')).toBe('idle');
    expect(loadStateOf('loading')).toBe('loading');
    expect(loadStateOf('ready')).toBe('loaded');
    expect(loadStateOf('error')).toBe('error');
  });

  it('shouldLoad: only idle, and an error once per opening', () => {
    expect(shouldLoad('idle', false)).toBe(true);
    expect(shouldLoad('loading', false)).toBe(false);
    expect(shouldLoad('loaded', false)).toBe(false);
    expect(shouldLoad('error', false)).toBe(true);
    expect(shouldLoad('error', true)).toBe(false);
  });

  it('prefixes are removed before ranking and only when leading', () => {
    expect(parsePaletteQuery('/compact')).toEqual({ scope: 'in-session', text: 'compact' });
    expect(parsePaletteQuery('  /compact ')).toEqual({ scope: 'in-session', text: 'compact' });
    expect(parsePaletteQuery('/')).toEqual({ scope: 'in-session', text: '' });
    expect(parsePaletteQuery('--add-dir')).toEqual({ scope: 'options', text: 'add-dir' });
    expect(parsePaletteQuery('-p')).toEqual({ scope: 'options', text: 'p' });
    expect(parsePaletteQuery('-')).toEqual({ scope: 'options', text: '' });
    expect(parsePaletteQuery('compact')).toEqual({ scope: 'all', text: 'compact' });
    expect(parsePaletteQuery('a/b')).toEqual({ scope: 'all', text: 'a/b' });
    expect(parsePaletteQuery('x-y')).toEqual({ scope: 'all', text: 'x-y' });
    expect(parsePaletteQuery('')).toEqual({ scope: 'all', text: '' });
  });

  it('caps and limit', () => {
    expect(PALETTE_TOTAL_LIMIT).toBe(50);
    expect(PALETTE_KIND_CAPS).toEqual({ 'agent-command': 6, skill: 6 });
    expect(Object.keys(PALETTE_KIND_ORDER).length).toBe(7);
    expect(PALETTE_KIND_ORDER.action).toBeLessThan(PALETTE_KIND_ORDER['agent-command']);
  });

  it('in-session kinds match the Phase 3 vocabulary', () => {
    expect([...IN_SESSION_COMMAND_KINDS].sort()).toEqual([...IN_SESSION_KINDS].sort());
  });
});
