// electron-builder configuration for the TermHub WINDOWS build (PREPARATION).
//
// Status: packaging scaffold only. The terminal engine of Windows (tmux inside
// WSL2) is not implemented yet: see docs/WINDOWS_SUPPORT_EVALUATION.md. This
// file lets CI and developers produce an installer to check the packaging
// (staging, native prebuild, fuses, ASAR integrity) on a real Windows machine.
//
// Input: dist/app written by `node scripts/packaging/stage-app.mjs --platform win32 --arch x64`.
// Output: release/TermHub-<version>-win-x64.exe (NSIS, per-user install).
// Signed only when CSC_LINK / CSC_KEY_PASSWORD are set; otherwise unsigned and
// Windows SmartScreen will warn.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const DESKTOP_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(DESKTOP_DIR, '..', '..');
const require = createRequire(import.meta.url);
const electronVersion = JSON.parse(readFileSync(require.resolve('electron/package.json'), 'utf8')).version;

// Authenticode: signing turns on only when a certificate is provided
// (CSC_LINK = .pfx path / base64, CSC_KEY_PASSWORD), never otherwise.
const signed = Boolean(process.env.CSC_LINK);

const nativeModule = 'node_modules/better-sqlite3/prebuilds/win32-x64.node';

/** @type {import('electron-builder').Configuration} */
const config = {
  appId: 'app.termhub.desktop',
  productName: 'TermHub',
  copyright: 'Copyright © TermHub',
  electronVersion,
  directories: {
    app: join(ROOT_DIR, 'dist', 'app'),
    output: join(ROOT_DIR, 'release'),
    buildResources: join(DESKTOP_DIR, 'build'),
  },
  forceCodeSigning: signed,
  npmRebuild: false,
  nodeGypRebuild: false,
  buildDependenciesFromSource: false,
  asar: { smartUnpack: false },
  asarUnpack: [nativeModule],
  files: [
    'package.json',
    'out/**',
    'node_modules/**',
    '!node_modules/better-sqlite3/{deps,src,build}/**',
    '!node_modules/better-sqlite3/binding.gyp',
    '!node_modules/better-sqlite3/prebuilds/!(win32-x64.node)',
    '!node_modules/node-addon-api/**',
    '!**/*.{d.ts,d.cts,d.mts,map,md}',
  ],
  // Same hardening as macOS (docs/SECURITY.md §18).
  electronFuses: {
    runAsNode: false,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    enableEmbeddedAsarIntegrityValidation: true,
    onlyLoadAppFromAsar: true,
    enableCookieEncryption: true,
    grantFileProtocolExtraPrivileges: false,
    loadBrowserProcessSpecificV8Snapshot: false,
  },
  win: {
    target: [{ target: 'nsis', arch: ['x64'] }],
    // electron-builder converts the 1024x1024 PNG to an .ico.
    icon: join(DESKTOP_DIR, 'build', 'icon.png'),
    signAndEditExecutable: signed,
  },
  nsis: {
    oneClick: false,
    perMachine: false,
    allowToChangeInstallationDirectory: true,
    artifactName: '${productName}-${version}-win-${arch}.${ext}',
  },
  publish: null,
};

export default config;
