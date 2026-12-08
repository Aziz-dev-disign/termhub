// Code signing mode of the packaged app (used by
// apps/desktop/electron-builder.config.mjs; pure parts unit tested in
// tests/unit/release-tools.test.ts).
//
// Three modes, chosen from the environment only (never from the repository):
//   - 'developer-id': CSC_NAME or CSC_LINK. electron-builder resolves the
//     Developer ID identity itself; hardened runtime + notarization possible.
//   - 'self-signed' : TERMHUB_SIGNING_IDENTITY names a self-signed code
//     signing identity (created once by scripts/release/create-signing-identity.sh).
//     A STABLE identity: the designated requirement of every build is
//     `identifier "…" and certificate leaf = H"<sha1>"`, so macOS (TCC) and
//     Homebrew recognise an update as the same app. Not hardened: library
//     validation needs a Team ID, which only Apple-issued certificates carry
//     (same reason as ad-hoc, docs/SECURITY.md §18b).
//   - 'ad-hoc'      : default. A new code identity (cdhash) at every build.
import { execFileSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';

/** Common Name used by scripts/release/create-signing-identity.sh. */
export const DEFAULT_SELF_SIGNED_NAME = 'TermHub Self-Signed Code Signing';

/**
 * @param {Record<string, string | undefined>} env
 * @returns {{ mode: 'developer-id' | 'self-signed' | 'ad-hoc', identity: string | null, keychain: string | null, notarize: boolean }}
 */
export function resolveSigningMode(env) {
  const developerId = Boolean(nonEmpty(env.CSC_NAME) || nonEmpty(env.CSC_LINK));
  const selfSigned = nonEmpty(env.TERMHUB_SIGNING_IDENTITY);
  const keychain = nonEmpty(env.TERMHUB_SIGNING_KEYCHAIN);
  if (developerId && selfSigned) {
    throw new Error('TERMHUB_SIGNING_IDENTITY cannot be combined with CSC_NAME / CSC_LINK (Developer ID): choose one signing mode.');
  }
  if (keychain && !selfSigned) {
    throw new Error('TERMHUB_SIGNING_KEYCHAIN is only used with TERMHUB_SIGNING_IDENTITY.');
  }
  if (nonEmpty(env.APPLE_KEYCHAIN_PROFILE) && !developerId) {
    throw new Error('APPLE_KEYCHAIN_PROFILE is set but no Developer ID identity (CSC_NAME or CSC_LINK): notarization requires Developer ID signing.');
  }
  if (developerId) return { mode: 'developer-id', identity: null, keychain: null, notarize: Boolean(nonEmpty(env.APPLE_KEYCHAIN_PROFILE)) };
  if (selfSigned) return { mode: 'self-signed', identity: selfSigned, keychain: keychain ?? null, notarize: false };
  return { mode: 'ad-hoc', identity: '-', keychain: null, notarize: false };
}

/**
 * Parses `security find-identity -p codesigning` output (valid AND invalid
 * identities: a self-signed certificate is reported as
 * CSSMERR_TP_NOT_TRUSTED, which codesign accepts).
 *
 * @param {string} output
 * @returns {{ sha1: string, name: string, status: string | null }[]}
 */
export function parseFindIdentity(output) {
  const seen = new Map();
  for (const line of output.split('\n')) {
    const match = /^\s*\d+\)\s+([0-9A-F]{40})\s+"(.*)"(?:\s+\((.+)\))?\s*$/.exec(line);
    if (match === null) continue;
    const [, sha1, name, status] = match;
    if (!seen.has(sha1)) seen.set(sha1, { sha1, name, status: status ?? null });
  }
  return [...seen.values()];
}

/**
 * Picks exactly one identity by SHA-1 (40 hex) or by exact certificate name.
 *
 * @param {{ sha1: string, name: string, status: string | null }[]} identities
 * @param {string} wanted
 */
export function pickIdentity(identities, wanted) {
  const isHash = /^[0-9A-Fa-f]{40}$/.test(wanted);
  const matches = identities.filter((id) => (isHash ? id.sha1 === wanted.toUpperCase() : id.name === wanted));
  if (matches.length === 0) {
    throw new Error(`no code signing identity "${wanted}" found (run scripts/release/create-signing-identity.sh first, see docs/RELEASING.md).`);
  }
  if (matches.length > 1) {
    throw new Error(`several code signing identities are named "${wanted}" (${matches.map((m) => m.sha1).join(', ')}): set TERMHUB_SIGNING_IDENTITY to the SHA-1 of the one to use.`);
  }
  const [identity] = matches;
  if (identity.status !== null && /EXPIRED|REVOKED/i.test(identity.status)) {
    throw new Error(`code signing identity "${wanted}" is not usable: ${identity.status}`);
  }
  return identity;
}

/** Keychains of the user search list (codesign only finds identities there). */
export function searchListKeychains() {
  const out = execFileSync('/usr/bin/security', ['list-keychains', '-d', 'user'], { encoding: 'utf8' });
  return out
    .split('\n')
    .map((l) => l.trim().replace(/^"|"$/g, ''))
    .filter((l) => l !== '');
}

/**
 * Resolves the self-signed identity to its SHA-1 (codesign is given the hash,
 * never an ambiguous name). Fails the build when it cannot be found.
 *
 * @param {string} wanted name or SHA-1
 * @param {string | null} keychain optional keychain file (must be in the search list)
 */
export function resolveSelfSignedIdentity(wanted, keychain) {
  const canonical = (path) => (existsSync(path) ? realpathSync(path) : path);
  if (keychain !== null && !searchListKeychains().map(canonical).includes(canonical(keychain))) {
    throw new Error(
      `TERMHUB_SIGNING_KEYCHAIN ${keychain} is not in the user keychain search list: codesign only finds identities in that list (see docs/RELEASING.md).`,
    );
  }
  const args = ['find-identity', '-p', 'codesigning'];
  if (keychain !== null) args.push(keychain);
  const output = execFileSync('/usr/bin/security', args, { encoding: 'utf8' });
  return pickIdentity(parseFindIdentity(output), wanted);
}

/** @param {string | undefined} value */
function nonEmpty(value) {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}
