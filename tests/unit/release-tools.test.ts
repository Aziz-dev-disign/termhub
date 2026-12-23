import { describe, expect, it } from 'vitest';
import { parseFindIdentity, pickIdentity, resolveSigningMode } from '../../scripts/packaging/signing.mjs';
import { foreignPrebuilds, parseBuildArch, parseBuildPlatform } from '../../scripts/packaging/stage-lib.mjs';
import {
  assertReleaseVersion,
  assetName,
  assetUrl,
  releaseTag,
  renderCask,
  renderReleaseNotes,
} from '../../scripts/release/release-lib.mjs';

const SHA_ARM = 'a'.repeat(64);
const SHA_INTEL = 'b'.repeat(64);

describe('build platform', () => {
  it('knows darwin, win32 and linux, and filters prebuilds per platform', () => {
    expect(parseBuildPlatform('darwin')).toBe('darwin');
    expect(parseBuildPlatform('win32')).toBe('win32');
    expect(parseBuildPlatform('linux')).toBe('linux');
    expect(() => parseBuildPlatform('freebsd')).toThrow(/unsupported build platform/);
    const files = ['darwin-x64.node', 'win32-x64.node', 'win32-arm64.node', 'linux-x64.node'];
    expect(foreignPrebuilds(files, 'x64', 'win32')).toEqual(['darwin-x64.node', 'linux-x64.node', 'win32-arm64.node']);
    expect(foreignPrebuilds(files, 'x64', 'linux')).toEqual(['darwin-x64.node', 'win32-arm64.node', 'win32-x64.node']);
    expect(foreignPrebuilds(files, 'x64')).toEqual(['linux-x64.node', 'win32-arm64.node', 'win32-x64.node']);
  });
});

describe('build architecture', () => {
  it('accepts arm64 and x64 only', () => {
    expect(parseBuildArch('arm64')).toBe('arm64');
    expect(parseBuildArch('x64')).toBe('x64');
    expect(() => parseBuildArch('universal')).toThrow(/unsupported build architecture/);
    expect(() => parseBuildArch('')).toThrow();
  });

  it('keeps only the darwin prebuild of the target architecture', () => {
    const files = ['darwin-arm64.node', 'darwin-x64.node', 'linux-x64.node', 'win32-arm64.node'];
    expect(foreignPrebuilds(files, 'x64')).toEqual(['darwin-arm64.node', 'linux-x64.node', 'win32-arm64.node']);
    expect(foreignPrebuilds(files, 'arm64')).toEqual(['darwin-x64.node', 'linux-x64.node', 'win32-arm64.node']);
  });
});

describe('signing mode', () => {
  it('defaults to ad-hoc', () => {
    expect(resolveSigningMode({})).toEqual({ mode: 'ad-hoc', identity: '-', keychain: null, notarize: false });
    expect(resolveSigningMode({ TERMHUB_SIGNING_IDENTITY: '  ' }).mode).toBe('ad-hoc');
  });

  it('selects the stable self-signed identity', () => {
    expect(resolveSigningMode({ TERMHUB_SIGNING_IDENTITY: 'TermHub Self-Signed Code Signing', TERMHUB_SIGNING_KEYCHAIN: '/k.keychain-db' })).toEqual({
      mode: 'self-signed',
      identity: 'TermHub Self-Signed Code Signing',
      keychain: '/k.keychain-db',
      notarize: false,
    });
  });

  it('keeps the Developer ID path unchanged', () => {
    expect(resolveSigningMode({ CSC_NAME: 'Jane Doe (TEAMID1234)' })).toMatchObject({ mode: 'developer-id', notarize: false });
    expect(resolveSigningMode({ CSC_LINK: '/cert.p12', APPLE_KEYCHAIN_PROFILE: 'p' })).toMatchObject({ mode: 'developer-id', notarize: true });
  });

  it('refuses ambiguous or inconsistent configurations', () => {
    expect(() => resolveSigningMode({ CSC_NAME: 'x', TERMHUB_SIGNING_IDENTITY: 'y' })).toThrow(/cannot be combined/);
    expect(() => resolveSigningMode({ TERMHUB_SIGNING_KEYCHAIN: '/k' })).toThrow(/only used with/);
    expect(() => resolveSigningMode({ APPLE_KEYCHAIN_PROFILE: 'p' })).toThrow(/notarization requires Developer ID/);
    expect(() => resolveSigningMode({ TERMHUB_SIGNING_IDENTITY: 'y', APPLE_KEYCHAIN_PROFILE: 'p' })).toThrow(/notarization requires/);
  });

  const OUTPUT = [
    'Policy: Code Signing',
    '  Matching identities',
    '  1) 0243302435266A49BB429B15E64C17603B34A44E "TermHub Self-Signed Code Signing" (CSSMERR_TP_NOT_TRUSTED)',
    '  2) 1111111111111111111111111111111111111111 "Developer ID Application: Jane Doe (TEAMID1234)"',
    '  3) 2222222222222222222222222222222222222222 "Old Cert" (CSSMERR_TP_CERT_EXPIRED)',
    '     3 identities found',
    '',
    '  Valid identities only',
    '  1) 1111111111111111111111111111111111111111 "Developer ID Application: Jane Doe (TEAMID1234)"',
    '     1 valid identities found',
  ].join('\n');

  it('parses find-identity output, untrusted identities included, without duplicates', () => {
    const ids = parseFindIdentity(OUTPUT);
    expect(ids).toHaveLength(3);
    expect(ids[0]).toEqual({ sha1: '0243302435266A49BB429B15E64C17603B34A44E', name: 'TermHub Self-Signed Code Signing', status: 'CSSMERR_TP_NOT_TRUSTED' });
    expect(ids[1]?.status).toBeNull();
  });

  it('picks one identity by exact name or SHA-1', () => {
    const ids = parseFindIdentity(OUTPUT);
    expect(pickIdentity(ids, 'TermHub Self-Signed Code Signing').sha1).toBe('0243302435266A49BB429B15E64C17603B34A44E');
    expect(pickIdentity(ids, '0243302435266a49bb429b15e64c17603b34a44e').name).toBe('TermHub Self-Signed Code Signing');
    expect(() => pickIdentity(ids, 'TermHub')).toThrow(/no code signing identity/);
    expect(() => pickIdentity(ids, 'Old Cert')).toThrow(/not usable/);
    const twice = [...ids, { sha1: '3'.repeat(40), name: 'TermHub Self-Signed Code Signing', status: null }];
    expect(() => pickIdentity(twice, 'TermHub Self-Signed Code Signing')).toThrow(/several/);
  });
});

describe('release helpers', () => {
  it('validates plain X.Y.Z versions', () => {
    expect(assertReleaseVersion('0.1.2')).toBe('0.1.2');
    expect(releaseTag('1.10.0')).toBe('v1.10.0');
    for (const bad of ['v0.1.2', '0.1', '0.1.2-beta.1', '01.2.3', '0.1.2 ']) expect(() => assertReleaseVersion(bad)).toThrow();
  });

  it('names assets like electron-builder (dmg.artifactName)', () => {
    expect(assetName('0.1.2', 'arm64')).toBe('TermHub-0.1.2-arm64.dmg');
    expect(assetName('0.1.2', 'x64')).toBe('TermHub-0.1.2-x64.dmg');
    expect(assetUrl('0.1.2', 'x64')).toBe('https://github.com/Aziz-dev-disign/termhub/releases/download/v0.1.2/TermHub-0.1.2-x64.dmg');
  });

  it('renders the cask with both architectures', () => {
    const cask = renderCask({ version: '0.1.2', sha256: { arm64: SHA_ARM, x64: SHA_INTEL } });
    expect(cask).toContain('cask "termhub" do');
    expect(cask).toContain('arch arm: "arm64", intel: "x64"');
    expect(cask).toContain('version "0.1.2"');
    expect(cask).toContain(`sha256 arm:   "${SHA_ARM}",\n         intel: "${SHA_INTEL}"`);
    expect(cask).toContain('url "https://github.com/Aziz-dev-disign/termhub/releases/download/v#{version}/TermHub-#{version}-#{arch}.dmg"');
    expect(cask).toContain('depends_on formula: "tmux"');
    expect(cask).toContain('depends_on macos: :ventura');
    expect(cask).toContain('app "TermHub.app"');
    expect(cask).toContain('strategy :github_latest');
    expect(cask).toContain('"~/Library/Application Support/TermHub"');
    // Homebrew never removes quarantine and never stops tmux sessions.
    expect(cask).not.toMatch(/xattr|quarantine|kill-server"/);
    expect(cask.endsWith('end\n')).toBe(true);
  });

  it('refuses invalid checksums', () => {
    expect(() => renderCask({ version: '0.1.2', sha256: { arm64: 'xyz', x64: SHA_INTEL } })).toThrow(/invalid sha256/);
    expect(() => renderCask({ version: '0.1.2', sha256: { arm64: SHA_ARM.toUpperCase(), x64: SHA_INTEL } })).toThrow();
  });

  it('renders release notes with both checksums', () => {
    const notes = renderReleaseNotes({ version: '0.1.2', sha256: { arm64: SHA_ARM, x64: SHA_INTEL }, signing: 'stable self-signed identity' });
    expect(notes).toContain('## TermHub 0.1.2');
    expect(notes).toContain(`\`TermHub-0.1.2-arm64.dmg\` | \`${SHA_ARM}\``);
    expect(notes).toContain(`\`TermHub-0.1.2-x64.dmg\` | \`${SHA_INTEL}\``);
    expect(notes).toContain('brew upgrade --cask termhub');
  });
});
