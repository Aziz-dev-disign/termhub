// electron-builder configuration for the TermHub LINUX build (PREPARATION).
//
// Status: packaging scaffold only. tmux runs natively on Linux (no WSL-style
// translation layer is needed, unlike Windows), but the build has not yet
// been verified end-to-end on a real Linux desktop: see
// docs/LINUX_SUPPORT_EVALUATION.md. This file lets CI and developers produce
// an AppImage and a .deb to check the packaging (staging, native prebuild,
// fuses, ASAR integrity).
//
// Input: dist/app written by `node scripts/packaging/stage-app.mjs --platform linux --arch x64`.
// Output: release/TermHub-<version>-linux-x64.AppImage and a .deb.
// Not signed (no Linux code-signing requirement, unlike macOS/Windows).
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseBuildArch } from '../../scripts/packaging/stage-lib.mjs';

const DESKTOP_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(DESKTOP_DIR, '..', '..');
const require = createRequire(import.meta.url);
const electronVersion = JSON.parse(readFileSync(require.resolve('electron/package.json'), 'utf8')).version;

const env = process.env;
const arch = parseBuildArch(env.TERMHUB_BUILD_ARCH ?? 'x64');
const nativeModule = `node_modules/better-sqlite3/prebuilds/linux-${arch}.node`;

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
  forceCodeSigning: false,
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
    `!node_modules/better-sqlite3/prebuilds/!(linux-${arch}.node)`,
    '!node_modules/node-addon-api/**',
    '!**/*.{d.ts,d.cts,d.mts,map,md}',
  ],
  // Same hardening as macOS and Windows (docs/SECURITY.md §18).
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
  linux: {
    target: [
      { target: 'AppImage', arch: [arch] },
      { target: 'deb', arch: [arch] },
    ],
    category: 'Development',
    icon: join(DESKTOP_DIR, 'build', 'icon.png'),
    executableName: 'termhub',
    synopsis: 'Organise projects and persistent tmux terminal sessions',
    desktop: {
      entry: {
        Name: 'TermHub',
        Comment: 'Organise projects and persistent tmux terminal sessions',
      },
    },
  },
  deb: {
    // Required by the tmux control-mode terminal engine; without it the app
    // is installable but every session launch fails (§5 of CLAUDE.md).
    depends: ['tmux'],
    // electron-builder otherwise requires package.json's `author.email`,
    // which root package.json does not set. Placeholder: change to a real
    // maintainer contact before actually publishing a .deb to users.
    maintainer: 'TermHub maintainers <noreply@github.com>',
  },
  artifactName: '${productName}-${version}-linux-${arch}.${ext}',
  publish: null,
};

export default config;
