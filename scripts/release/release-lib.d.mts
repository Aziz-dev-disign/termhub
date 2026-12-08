// Types for release-lib.mjs (consumed by tests/unit/release-tools.test.ts).
export declare const GITHUB_REPO: string;
export declare const RELEASE_ARCHS: readonly ['arm64', 'x64'];
export declare function assertReleaseVersion(version: string): string;
export declare function releaseTag(version: string): string;
export declare function assetName(version: string, arch: 'arm64' | 'x64'): string;
export declare function assetUrl(version: string, arch: 'arm64' | 'x64'): string;
export declare function renderCask(input: { version: string; sha256: { arm64: string; x64: string } }): string;
export declare function renderReleaseNotes(input: {
  version: string;
  sha256: { arm64: string; x64: string };
  signing: string;
}): string;
