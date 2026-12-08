import { describe, expect, it } from 'vitest';
import {
  compareSemver,
  evaluateLatestRelease,
  parseSemver,
  RELEASE_PAGE_PREFIX,
  validateReleasePageUrl,
} from './update-release';

const release = (over: Record<string, unknown> = {}) => ({
  tag_name: 'v0.2.0',
  html_url: `${RELEASE_PAGE_PREFIX}tag/v0.2.0`,
  published_at: '2026-12-01T10:00:00Z',
  draft: false,
  prerelease: false,
  // Unused GitHub fields are ignored.
  body: 'notes',
  assets: [{ name: 'TermHub-0.2.0-arm64.dmg' }],
  ...over,
});

describe('semver (own comparator)', () => {
  it('parses plain X.Y.Z; `v` only when allowed', () => {
    expect(parseSemver('0.1.1')).toEqual({ major: 0, minor: 1, patch: 1 });
    expect(parseSemver('v10.20.30', true)).toEqual({ major: 10, minor: 20, patch: 30 });
    expect(parseSemver('v1.2.3')).toBeNull();
  });

  it('rejects anything else', () => {
    for (const bad of ['1.2', '1.2.3.4', '01.2.3', '1.02.3', '1.2.3-beta.1', '1.2.3+build', ' 1.2.3', 'V1.2.3', 'vv1.2.3', '1234567890.0.0', '', 'latest']) {
      expect(parseSemver(bad, true), bad).toBeNull();
    }
  });

  it('compares numerically, not lexically', () => {
    const v = (s: string) => parseSemver(s)!;
    expect(compareSemver(v('0.10.0'), v('0.9.9'))).toBeGreaterThan(0);
    expect(compareSemver(v('1.0.0'), v('0.99.99'))).toBeGreaterThan(0);
    expect(compareSemver(v('0.1.2'), v('0.1.10'))).toBeLessThan(0);
    expect(compareSemver(v('2.3.4'), v('2.3.4'))).toBe(0);
  });
});

describe('validateReleasePageUrl', () => {
  it('accepts release pages of the TermHub repository only', () => {
    expect(validateReleasePageUrl(`${RELEASE_PAGE_PREFIX}tag/v0.2.0`)).toBe(`${RELEASE_PAGE_PREFIX}tag/v0.2.0`);
    // GitHub owner/repo names are case-insensitive.
    expect(validateReleasePageUrl('https://github.com/aziz-dev-disign/TermHub/releases/tag/v1.0.0')).not.toBeNull();
  });

  it('rejects other hosts, schemes, repos, credentials, ports and path tricks', () => {
    for (const bad of [
      'http://github.com/Aziz-dev-disign/termhub/releases/tag/v0.2.0',
      'https://github.com.evil.example/Aziz-dev-disign/termhub/releases/tag/v0.2.0',
      'https://evil.example/https://github.com/Aziz-dev-disign/termhub/releases/',
      'https://github.com/Aziz-dev-disign/termhub-evil/releases/tag/v0.2.0',
      'https://github.com/someone/termhub/releases/tag/v0.2.0',
      'https://github.com/Aziz-dev-disign/termhub/releases/../../../someone/x/releases/',
      'https://user@github.com/Aziz-dev-disign/termhub/releases/tag/v0.2.0',
      'https://github.com:444/Aziz-dev-disign/termhub/releases/tag/v0.2.0',
      'javascript:alert(1)',
      `${RELEASE_PAGE_PREFIX}${'a'.repeat(600)}`,
      'not a url',
    ]) {
      expect(validateReleasePageUrl(bad), bad).toBeNull();
    }
  });
});

describe('evaluateLatestRelease', () => {
  it('a newer vX.Y.Z release is available (version without v, normalized date)', () => {
    expect(evaluateLatestRelease(release(), '0.1.1')).toEqual({
      kind: 'available',
      release: { version: '0.2.0', url: `${RELEASE_PAGE_PREFIX}tag/v0.2.0`, publishedAt: '2026-12-01T10:00:00.000Z' },
    });
  });

  it('same or older version -> up-to-date', () => {
    expect(evaluateLatestRelease(release({ tag_name: 'v0.1.1' }), '0.1.1')).toEqual({ kind: 'up-to-date', reason: 'not-newer' });
    expect(evaluateLatestRelease(release({ tag_name: 'v0.1.0' }), '0.1.1')).toMatchObject({ kind: 'up-to-date' });
  });

  it('drafts, pre-releases, non-semver tags and foreign URLs are ignored', () => {
    expect(evaluateLatestRelease(release({ draft: true }), '0.1.1')).toEqual({ kind: 'up-to-date', reason: 'draft-or-prerelease' });
    expect(evaluateLatestRelease(release({ prerelease: true }), '0.1.1')).toEqual({ kind: 'up-to-date', reason: 'draft-or-prerelease' });
    expect(evaluateLatestRelease(release({ tag_name: 'v0.2.0-beta.1' }), '0.1.1')).toEqual({ kind: 'up-to-date', reason: 'not-semver' });
    expect(evaluateLatestRelease(release({ tag_name: 'nightly' }), '0.1.1')).toEqual({ kind: 'up-to-date', reason: 'not-semver' });
    expect(evaluateLatestRelease(release(), 'dev')).toEqual({ kind: 'up-to-date', reason: 'not-semver' });
    expect(evaluateLatestRelease(release({ html_url: 'https://evil.example/termhub' }), '0.1.1')).toEqual({ kind: 'up-to-date', reason: 'bad-url' });
  });

  it('missing / null / unparseable published_at -> null', () => {
    expect(evaluateLatestRelease(release({ published_at: null }), '0.1.1')).toMatchObject({ release: { publishedAt: null } });
    expect(evaluateLatestRelease(release({ published_at: undefined }), '0.1.1')).toMatchObject({ release: { publishedAt: null } });
    expect(evaluateLatestRelease(release({ published_at: 'yesterday' }), '0.1.1')).toMatchObject({ release: { publishedAt: null } });
  });

  it('a malformed body is invalid', () => {
    for (const bad of [null, [], 'v0.2.0', {}, release({ tag_name: 2 }), release({ draft: 'no' }), release({ html_url: undefined }), release({ tag_name: 'v'.repeat(100) })]) {
      expect(evaluateLatestRelease(bad, '0.1.1'), JSON.stringify(bad)).toEqual({ kind: 'invalid' });
    }
  });
});
