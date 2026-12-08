// electron-builder configuration for the TermHub macOS app (Phase 10).
//
// Packaged input: the staging directory written by
// scripts/packaging/stage-app.mjs (dist/app: minimal package.json, the
// electron-vite build in out/, and the runtime node_modules only).
// Run through the root scripts (`npm run dist`, `dist:arm64`, `dist:x64`),
// which call scripts/packaging/dist.mjs once per architecture.
//
// Architecture: TERMHUB_BUILD_ARCH = arm64 (default) or x64 (Intel Macs, a
// separate DMG, not universal). Only the better-sqlite3 prebuild of that
// architecture is packaged.
//
// Signing (scripts/packaging/signing.mjs), from the environment only, never
// from secrets in the repository (docs/RELEASING.md, docs/INSTALL.md):
//   - default      : AD-HOC signature (a new code identity at every build).
//   - TERMHUB_SIGNING_IDENTITY (+ optional TERMHUB_SIGNING_KEYCHAIN): stable
//                    self-signed identity created by
//                    scripts/release/create-signing-identity.sh (name or SHA-1).
//   - CSC_NAME     : Developer ID Application identity in the login keychain
//                    (e.g. "Jane Doe (TEAMID1234)"), or CSC_LINK + CSC_KEY_PASSWORD
//                    for a .p12 file.
//   - APPLE_KEYCHAIN_PROFILE (+ optional APPLE_KEYCHAIN): notarytool keychain
//                    profile created with `xcrun notarytool store-credentials`.
//                    Notarization runs only together with a Developer ID identity.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveSelfSignedIdentity, resolveSigningMode } from '../../scripts/packaging/signing.mjs';
import { parseBuildArch } from '../../scripts/packaging/stage-lib.mjs';

const DESKTOP_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(DESKTOP_DIR, '..', '..');
const require = createRequire(import.meta.url);

const electronPackageJson = require.resolve('electron/package.json');
const electronVersion = JSON.parse(readFileSync(electronPackageJson, 'utf8')).version;

const env = process.env;
const arch = parseBuildArch(env.TERMHUB_BUILD_ARCH ?? 'arm64');
const nativeModule = `node_modules/better-sqlite3/prebuilds/darwin-${arch}.node`;
const signing = resolveSigningMode(env);
const developerIdSigning = signing.mode === 'developer-id';
// Resolved to a SHA-1 now, so a missing identity fails before packaging.
const selfSignedIdentity = signing.mode === 'self-signed' ? resolveSelfSignedIdentity(signing.identity ?? '', signing.keychain) : null;

/**
 * Custom signing for the ad-hoc and self-signed modes: the identity is set
 * explicitly instead of letting electron-builder search the keychain (its
 * lookup only lists TRUSTED identities, and for the ad-hoc qualifier "-" it
 * would pick any trusted non-Apple identity whose name contains a hyphen).
 * Developer ID keeps electron-builder's own signing.
 *
 * @param {import('@electron/osx-sign').SignOptions} opts options built by electron-builder
 */
async function signWithExplicitIdentity(opts) {
  const { signAsync } = require('@electron/osx-sign');
  const identity = selfSignedIdentity === null ? '-' : selfSignedIdentity.sha1;
  console.log(`[signing] ${selfSignedIdentity === null ? 'ad-hoc' : `self-signed "${selfSignedIdentity.name}" (${identity})`}: ${opts.app}`);
  await signAsync({
    ...opts,
    identity,
    identityValidation: false,
    keychain: signing.keychain ?? undefined,
  });
}

// Honest TCC prompt texts: macOS attributes to TermHub the accesses made by
// the shells and programs running in its terminal sessions.
const TCC_REASON = 'Terminal sessions started in TermHub run your shell and command-line tools, which may access';

/** @type {import('electron-builder').Configuration} */
const config = {
  appId: 'app.termhub.desktop',
  productName: 'TermHub',
  copyright: 'Copyright © TermHub',
  // Same Electron as development. electron-builder downloads the official
  // release zip once (checksum verified by @electron/get, cached in
  // ~/Library/Caches/electron) and removes default_app.asar from it.
  electronVersion,
  directories: {
    app: join(ROOT_DIR, 'dist', 'app'),
    output: join(ROOT_DIR, 'release'),
    buildResources: join(DESKTOP_DIR, 'build'),
  },
  // better-sqlite3 13 ships N-API prebuilds (ABI-stable across Node and
  // Electron): nothing to rebuild. Its loader picks
  // prebuilds/darwin-<process.arch>.node at runtime.
  // With an identity configured, a missing or invalid identity must fail the
  // build instead of silently producing an unsigned app.
  forceCodeSigning: signing.mode !== 'ad-hoc',
  npmRebuild: false,
  nodeGypRebuild: false,
  buildDependenciesFromSource: false,
  // smartUnpack off: only the native binary leaves the archive, so every
  // JavaScript file stays covered by the embedded ASAR integrity check.
  asar: { smartUnpack: false },
  // Native modules cannot be loaded from inside an asar archive.
  asarUnpack: [nativeModule],
  files: [
    'package.json',
    'out/**',
    'node_modules/**',
    // better-sqlite3: keep the JS loader and the prebuild of the target
    // architecture only (sources, SQLite amalgamation and other platforms are
    // not needed; stage-app.mjs already pruned them, this is a second guard).
    '!node_modules/better-sqlite3/{deps,src,build}/**',
    '!node_modules/better-sqlite3/binding.gyp',
    `!node_modules/better-sqlite3/prebuilds/!(darwin-${arch}.node)`,
    // node-addon-api is a build-time dependency of better-sqlite3 (C++ headers).
    '!node_modules/node-addon-api/**',
    '!**/*.{d.ts,d.cts,d.mts,map,md}',
  ],
  electronFuses: {
    // docs/SECURITY.md §18 (flipped before signing by electron-builder).
    runAsNode: false,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    enableEmbeddedAsarIntegrityValidation: true,
    onlyLoadAppFromAsar: true,
    enableCookieEncryption: true,
    grantFileProtocolExtraPrivileges: false,
    loadBrowserProcessSpecificV8Snapshot: false,
  },
  mac: {
    target: [{ target: 'dmg', arch: [arch] }],
    category: 'public.app-category.developer-tools',
    icon: join(DESKTOP_DIR, 'build', 'icon.icns'),
    // Electron 45 requires macOS 13 (its own Info.plist declares 13.0).
    minimumSystemVersion: '13.0',
    darkModeSupport: true,
    // Hardened runtime (docs/SECURITY.md §18) with Developer ID signing only.
    // With an AD-HOC signature, library validation refuses to load Electron
    // Framework ("mapping process and mapped file (non-platform) have
    // different Team IDs": ad-hoc code has no Team ID) and the app cannot
    // start. The only workaround would be disable-library-validation, which
    // §18 forbids. Ad-hoc builds are therefore NOT hardened; Developer ID
    // builds (required for notarization) are. A self-signed certificate has
    // no Team ID either: self-signed builds are not hardened.
    hardenedRuntime: developerIdSigning,
    gatekeeperAssess: false,
    entitlements: join(DESKTOP_DIR, 'build', 'entitlements.mac.plist'),
    entitlementsInherit: join(DESKTOP_DIR, 'build', 'entitlements.mac.plist'),
    // '-' makes electron-builder skip its keychain lookup; the real identity
    // (ad-hoc or self-signed SHA-1) is then set by signWithExplicitIdentity.
    // With CSC_NAME / CSC_LINK set, electron-builder resolves the Developer ID
    // identity itself (identity left undefined) and signs with its defaults.
    identity: developerIdSigning ? undefined : '-',
    sign: developerIdSigning ? undefined : signWithExplicitIdentity,
    // A secure timestamp needs Apple's timestamp server and only matters for
    // Developer ID (notarization requires it).
    timestamp: developerIdSigning ? undefined : 'none',
    notarize: signing.notarize,
    extendInfo: {
      NSDocumentsFolderUsageDescription: `${TCC_REASON} files in your Documents folder.`,
      NSDesktopFolderUsageDescription: `${TCC_REASON} files on your Desktop.`,
      NSDownloadsFolderUsageDescription: `${TCC_REASON} files in your Downloads folder.`,
      NSRemovableVolumesUsageDescription: `${TCC_REASON} files on removable volumes.`,
      NSNetworkVolumesUsageDescription: `${TCC_REASON} files on network volumes.`,
      NSAppleEventsUsageDescription: `${TCC_REASON} other applications through Apple Events.`,
      NSCameraUsageDescription: `${TCC_REASON} the camera. TermHub itself never uses it.`,
      NSMicrophoneUsageDescription: `${TCC_REASON} the microphone. TermHub itself never uses it.`,
      NSAudioCaptureUsageDescription: `${TCC_REASON} audio capture. TermHub itself never uses it.`,
      NSBluetoothAlwaysUsageDescription: `${TCC_REASON} Bluetooth devices. TermHub itself never uses it.`,
      NSBluetoothPeripheralUsageDescription: `${TCC_REASON} Bluetooth devices. TermHub itself never uses it.`,
    },
  },
  dmg: {
    title: '${productName} ${version}',
    artifactName: '${productName}-${version}-${arch}.${ext}',
    // Signed with the Developer ID identity when there is one (so the DMG
    // itself can be notarized, see docs/INSTALL.md). An ad-hoc or self-signed
    // signature on a DMG brings nothing (the app inside is what macOS checks).
    sign: developerIdSigning,
    writeUpdateInfo: false,
  },
  publish: null,
};

export default config;
