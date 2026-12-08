import { z } from 'zod';
import type { UpdateRelease } from '@termhub/shared';

/**
 * Pure helpers of the "new version available" notice: version comparison and
 * validation of the GitHub "latest release" response. No I/O here.
 */

/** GitHub REST endpoint of the latest published release (never a draft or a pre-release). */
export const GITHUB_LATEST_RELEASE_URL = 'https://api.github.com/repos/Aziz-dev-disign/termhub/releases/latest';
/** Every release page shown to the user must start with this (compared case-insensitively: GitHub owner/repo names are). */
export const RELEASE_PAGE_PREFIX = 'https://github.com/Aziz-dev-disign/termhub/releases/';
/** Shown (copy only), never run by TermHub. */
export const UPGRADE_COMMAND = 'brew upgrade --cask termhub';

const MAX_URL_LENGTH = 512;

export interface SemVer {
  major: number;
  minor: number;
  patch: number;
}

/** Plain `X.Y.Z` (no leading zeros, at most 9 digits per part), optionally prefixed with `v` when `allowV`. */
export function parseSemver(text: string, allowV = false): SemVer | null {
  const match = /^(v)?(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.exec(text);
  if (!match || (match[1] !== undefined && !allowV)) return null;
  return { major: Number(match[2]), minor: Number(match[3]), patch: Number(match[4]) };
}

export function compareSemver(a: SemVer, b: SemVer): number {
  return a.major - b.major || a.minor - b.minor || a.patch - b.patch;
}

export function formatSemver(v: SemVer): string {
  return `${v.major}.${v.minor}.${v.patch}`;
}

/**
 * Normalized release page URL, or null unless it is an https page of the
 * TermHub repository's releases (no credentials, no port, bounded length).
 */
export function validateReleasePageUrl(raw: string): string | null {
  if (raw.length > MAX_URL_LENGTH) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.port !== '') return null;
  const href = url.href;
  if (href.length > MAX_URL_LENGTH) return null;
  return href.toLowerCase().startsWith(RELEASE_PAGE_PREFIX.toLowerCase()) ? href : null;
}

/** Only the fields TermHub uses; everything else in GitHub's answer is ignored. */
const LatestReleaseSchema = z.object({
  tag_name: z.string().max(64),
  html_url: z.string().max(MAX_URL_LENGTH),
  published_at: z.string().max(64).nullable().optional(),
  draft: z.boolean(),
  prerelease: z.boolean(),
});

export type ReleaseEvaluation =
  /** A newer, valid release. */
  | { kind: 'available'; release: UpdateRelease }
  /** Nothing newer to tell the user (`reason` is for logs only). */
  | { kind: 'up-to-date'; reason: 'not-newer' | 'draft-or-prerelease' | 'not-semver' | 'bad-url' }
  | { kind: 'invalid' };

/**
 * Evaluates the parsed JSON body of the "latest release" endpoint against the
 * running version. Malformed shape -> invalid; draft / pre-release /
 * non-`vX.Y.Z` tag / foreign page URL -> ignored (up-to-date).
 */
export function evaluateLatestRelease(body: unknown, currentVersion: string): ReleaseEvaluation {
  const parsed = LatestReleaseSchema.safeParse(body);
  if (!parsed.success) return { kind: 'invalid' };
  const release = parsed.data;
  if (release.draft || release.prerelease) return { kind: 'up-to-date', reason: 'draft-or-prerelease' };
  const latest = parseSemver(release.tag_name, true);
  const current = parseSemver(currentVersion);
  if (!latest || !current) return { kind: 'up-to-date', reason: 'not-semver' };
  if (compareSemver(latest, current) <= 0) return { kind: 'up-to-date', reason: 'not-newer' };
  const url = validateReleasePageUrl(release.html_url);
  if (!url) return { kind: 'up-to-date', reason: 'bad-url' };
  const publishedAt =
    typeof release.published_at === 'string' && !Number.isNaN(Date.parse(release.published_at))
      ? new Date(release.published_at).toISOString()
      : null;
  return { kind: 'available', release: { version: formatSemver(latest), url, publishedAt } };
}
