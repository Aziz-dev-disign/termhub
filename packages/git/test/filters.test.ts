import { describe, expect, it } from 'vitest';
import { filterNeutralizationArgs, GIT_FIXED_ENV, MAX_FILTER_DRIVERS, parseFilterDrivers } from '../src';

describe('parseFilterDrivers', () => {
  it('extracts distinct driver names (case and dots preserved) from -z output', () => {
    const out =
      'filter.lfs.clean\ngit-lfs clean -- %f\0' +
      'filter.lfs.process\ngit-lfs filter-process\0' +
      'filter.lfs.required\ntrue\0' +
      'filter.Ev.Il.smudge\ncat\0' +
      'filter.novalue.clean\0' +
      'filter.orphan\nx\0';
    expect(parseFilterDrivers(out)).toEqual({ ok: true, names: ['lfs', 'Ev.Il', 'novalue'] });
  });

  it('empty output -> no driver', () => {
    expect(parseFilterDrivers('')).toEqual({ ok: true, names: [] });
  });

  it('a name containing "=" or a control character is unsafe (fail closed)', () => {
    expect(parseFilterDrivers('filter.a=b.clean\nx\0')).toEqual({ ok: false, reason: 'unsafe-name' });
    expect(parseFilterDrivers('filter.a\tb.clean\nx\0')).toEqual({ ok: false, reason: 'unsafe-name' });
  });

  it('too many drivers -> refused (bounded argv)', () => {
    const out = Array.from({ length: MAX_FILTER_DRIVERS + 1 }, (_, i) => `filter.d${i}.clean\nx\0`).join('');
    expect(parseFilterDrivers(out)).toEqual({ ok: false, reason: 'too-many' });
  });
});

describe('filterNeutralizationArgs', () => {
  it('empties clean/smudge/process and clears required for every driver', () => {
    expect(filterNeutralizationArgs(['lfs'])).toEqual([
      '-c', 'filter.lfs.clean=',
      '-c', 'filter.lfs.smudge=',
      '-c', 'filter.lfs.process=',
      '-c', 'filter.lfs.required=false',
    ]);
    expect(filterNeutralizationArgs([])).toEqual([]);
  });
});

describe('GIT_FIXED_ENV', () => {
  it('forbids every transport and lazy fetching', () => {
    expect(GIT_FIXED_ENV.GIT_ALLOW_PROTOCOL).toBe('');
    expect(GIT_FIXED_ENV.GIT_NO_LAZY_FETCH).toBe('1');
  });
});
