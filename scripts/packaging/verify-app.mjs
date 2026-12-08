#!/usr/bin/env node
// Verifies a packaged TermHub.app against docs/SECURITY.md §18.
// Usage: npm run dist:verify [-- [--arch arm64|x64] [path/to/TermHub.app]]
//   no argument : every built app (release/mac-arm64 = arm64, release/mac = x64)
//   --arch <a>  : the app of that architecture (or the given path)
//   a path only : the architecture is inferred from its main executable
// Read-only: never launches the app, never touches userData or tmux.
import { execFileSync } from 'node:child_process';
import { closeSync, existsSync, lstatSync, openSync, readSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import fuses from '@electron/fuses';
import { parseBuildArch } from './stage-lib.mjs';

const { FuseV1Options, getCurrentFuseWire } = fuses;
// @electron/fuses does not export FuseState: ASCII '1' / '0' in the fuse wire.
const FuseState = { ENABLE: 0x31, DISABLE: 0x30 };

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
/** electron-builder output directory per architecture. */
const APP_DIRS = {
  arm64: join(ROOT, 'release', 'mac-arm64', 'TermHub.app'),
  x64: join(ROOT, 'release', 'mac', 'TermHub.app'),
};
/** Build arch → `lipo -archs` name. */
const LIPO_ARCH = { arm64: 'arm64', x64: 'x86_64' };

const EXPECTED_FUSES = {
  RunAsNode: false,
  EnableNodeOptionsEnvironmentVariable: false,
  EnableNodeCliInspectArguments: false,
  EnableEmbeddedAsarIntegrityValidation: true,
  OnlyLoadAppFromAsar: true,
  EnableCookieEncryption: true,
  GrantFileProtocolExtraPrivileges: false,
  LoadBrowserProcessSpecificV8Snapshot: false,
};
const ALLOWED_ENTITLEMENTS = ['com.apple.security.cs.allow-jit'];
const FORBIDDEN_ENTITLEMENTS = [
  'com.apple.security.cs.allow-unsigned-executable-memory',
  'com.apple.security.cs.disable-library-validation',
  'com.apple.security.cs.allow-dyld-environment-variables',
];

let failures = 0;
function check(label, ok, detail = '') {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures += 1;
}
function runAll(cmd, args) {
  try {
    const out = execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return { ok: true, text: out };
  } catch (error) {
    const e = /** @type {{ stdout?: string, stderr?: string }} */ (error);
    return { ok: false, text: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}
/** Regular files below `dir` (symbolic links are not followed). */
function listFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stat = lstatSync(full);
    if (stat.isDirectory()) out.push(...listFiles(full));
    else if (stat.isFile()) out.push(full);
  }
  return out;
}
function isMachO(file) {
  const fd = openSync(file, 'r');
  try {
    const head = Buffer.alloc(4);
    if (readSync(fd, head, 0, 4, 0) < 4) return false;
    const magic = head.readUInt32BE(0);
    // Thin Mach-O (32/64-bit, both byte orders) and fat (universal) headers.
    return [0xfeedface, 0xcefaedfe, 0xfeedfacf, 0xcffaedfe, 0xcafebabe, 0xbebafeca].includes(magic);
  } finally {
    closeSync(fd);
  }
}
/** File paths listed in an asar archive header (no extraction). */
function asarEntries(asarFile) {
  const fd = openSync(asarFile, 'r');
  try {
    const sizeBuf = Buffer.alloc(8);
    readSync(fd, sizeBuf, 0, 8, 0);
    const headerPickle = Buffer.alloc(sizeBuf.readUInt32LE(4));
    readSync(fd, headerPickle, 0, headerPickle.length, 8);
    const json = headerPickle.subarray(8, 8 + headerPickle.readUInt32LE(4)).toString('utf8');
    const out = [];
    const walk = (node, prefix) => {
      for (const [name, child] of Object.entries(node.files ?? {})) {
        const path = prefix === '' ? name : `${prefix}/${name}`;
        if (child.files) walk(child, path);
        else out.push(path);
      }
    };
    walk(JSON.parse(json), '');
    return out;
  } finally {
    closeSync(fd);
  }
}
function lipoArchs(file) {
  const r = runAll('lipo', ['-archs', file]);
  return r.ok ? r.text.trim() : 'unknown';
}

/**
 * @param {string} app
 * @param {'arm64' | 'x64'} arch
 */
async function verifyApp(app, arch) {
  const executable = join(app, 'Contents', 'MacOS', 'TermHub');
  const resources = join(app, 'Contents', 'Resources');
  const expectedUnpacked = [`node_modules/better-sqlite3/prebuilds/darwin-${arch}.node`];
  console.log(`[verify-app] ${relative(ROOT, app) || app} (expected architecture: ${arch})`);

  // 1. Signature.
  const verify = runAll('codesign', ['--verify', '--deep', '--strict', app]);
  check('codesign --verify --deep --strict', verify.ok, verify.ok ? '' : verify.text.trim());
  // `codesign -dv` reports on stderr: merge it into stdout.
  const details = runAll('sh', ['-c', 'codesign -dv --verbose=2 "$1" 2>&1', 'sh', app]).text;
  const adHoc = /Signature=adhoc/.test(details);
  const hardened = /flags=0x[0-9a-f]+\([^)]*runtime[^)]*\)/.test(details);
  const team = /TeamIdentifier=(.+)/.exec(details)?.[1]?.trim() ?? 'not set';
  const authority = /Authority=(.+)/.exec(details)?.[1]?.trim() ?? null;
  const developerId = !adHoc && team !== 'not set' && (authority ?? '').startsWith('Developer ID Application:');
  const mode = adHoc ? 'ad-hoc' : developerId ? `Developer ID (team ${team})` : `self-signed "${authority ?? '?'}" (no Team ID)`;
  console.log(`     signature: ${mode}, hardened runtime: ${hardened ? 'yes' : 'no'}`);
  // Ad-hoc / self-signed + hardened runtime cannot load Electron Framework
  // (library validation needs a Team ID): those builds are not hardened by design.
  check('hardened runtime matches signing mode', developerId ? hardened : !hardened, developerId ? 'Developer ID: expected on' : 'no Team ID: expected off');
  const requirement = runAll('sh', ['-c', 'codesign -d -r- "$1" 2>&1', 'sh', app]).text;
  const designated = /designated => (.+)/.exec(requirement)?.[1]?.trim() ?? '(none)';
  console.log(`     designated requirement: ${designated}`);
  if (!adHoc) {
    check(
      'designated requirement = bundle id + certificate',
      /identifier "app\.termhub\.desktop"/.test(designated) && /certificate (leaf|root)/.test(designated),
      designated,
    );
  }

  // 2. Entitlements (main app and every helper).
  const frameworks = join(app, 'Contents', 'Frameworks');
  const signedBundles = [app, ...readdirSync(frameworks).filter((f) => f.endsWith('.app')).map((f) => join(frameworks, f))];
  for (const bundle of signedBundles) {
    const xml = runAll('sh', ['-c', 'codesign -d --entitlements - --xml "$1" 2>/dev/null', 'sh', bundle]).text;
    const keys = [...xml.matchAll(/<key>([^<]+)<\/key>/g)].map((m) => m[1]);
    const unexpected = keys.filter((k) => !ALLOWED_ENTITLEMENTS.includes(k));
    const forbidden = keys.filter((k) => FORBIDDEN_ENTITLEMENTS.includes(k));
    check(`entitlements ${relative(app, bundle) || 'TermHub.app'}`, unexpected.length === 0 && forbidden.length === 0, keys.join(', ') || '(none)');
  }

  // 3. Fuses.
  const wire = await getCurrentFuseWire(executable);
  for (const [name, expected] of Object.entries(EXPECTED_FUSES)) {
    const state = wire[FuseV1Options[name]];
    const actual = state === FuseState.ENABLE ? true : state === FuseState.DISABLE ? false : `state ${state}`;
    check(`fuse ${name}`, actual === expected, `${actual}`);
  }

  // 4. Info.plist.
  const infoPlist = join(app, 'Contents', 'Info.plist');
  const plist = (key) => {
    const r = runAll('plutil', ['-extract', key, 'raw', '-o', '-', infoPlist]);
    return r.ok ? r.text.trim() : null;
  };
  const integrity = runAll('plutil', ['-extract', 'ElectronAsarIntegrity', 'json', '-o', '-', infoPlist]);
  const integrityKeys = integrity.ok ? Object.keys(JSON.parse(integrity.text)) : [];
  check('ElectronAsarIntegrity covers app.asar only', integrityKeys.length === 1 && integrityKeys[0] === 'Resources/app.asar', integrityKeys.join(', '));
  check('CFBundleIdentifier', plist('CFBundleIdentifier') === 'app.termhub.desktop', `${plist('CFBundleIdentifier')}`);
  check('LSMinimumSystemVersion', plist('LSMinimumSystemVersion') === '13.0', `${plist('LSMinimumSystemVersion')}`);
  for (const key of ['NSDocumentsFolderUsageDescription', 'NSDesktopFolderUsageDescription', 'NSDownloadsFolderUsageDescription', 'NSRemovableVolumesUsageDescription', 'NSNetworkVolumesUsageDescription']) {
    check(key, (plist(key) ?? '').includes('TermHub'));
  }

  // 5. Archive layout and native code.
  check('no default_app.asar', !existsSync(join(resources, 'default_app.asar')));
  const unpackedDir = join(resources, 'app.asar.unpacked');
  const unpacked = existsSync(unpackedDir) ? listFiles(unpackedDir).map((f) => relative(unpackedDir, f)).sort() : [];
  check('only the native module is unpacked', JSON.stringify(unpacked) === JSON.stringify(expectedUnpacked), unpacked.join(', '));
  const allFiles = listFiles(app);
  const nativeModules = allFiles.filter((f) => f.endsWith('.node')).map((f) => relative(app, f));
  check('exactly one native Node module in the bundle', nativeModules.length === 1, nativeModules.join(', '));
  const archived = asarEntries(join(resources, 'app.asar'));
  const archivedNative = archived.filter((f) => f.endsWith('.node') || f.endsWith('.dylib'));
  // The unpacked module also appears in the header (flagged "unpacked").
  check('no other native binary inside app.asar', archivedNative.every((f) => f === expectedUnpacked[0]), archivedNative.join(', '));
  const nodeFile = join(unpackedDir, expectedUnpacked[0]);
  const nodeArch = existsSync(nodeFile) ? lipoArchs(nodeFile) : 'missing';
  check(`better-sqlite3 binary is ${LIPO_ARCH[arch]}`, nodeArch === LIPO_ARCH[arch], nodeArch);
  check(`executable is ${LIPO_ARCH[arch]} only`, lipoArchs(executable) === LIPO_ARCH[arch], lipoArchs(executable));
  const machO = allFiles.filter(isMachO);
  const wrong = machO.filter((f) => lipoArchs(f) !== LIPO_ARCH[arch]).map((f) => `${relative(app, f)} (${lipoArchs(f)})`);
  check(`all ${machO.length} Mach-O files are ${LIPO_ARCH[arch]} only`, machO.length > 0 && wrong.length === 0, wrong.slice(0, 5).join(', '));
}

// Targets: explicit (--arch and/or a path) or every built app.
const args = process.argv.slice(2);
const archIndex = args.indexOf('--arch');
const explicitArch = archIndex === -1 ? null : parseBuildArch(args[archIndex + 1] ?? '');
const explicitPath = args.filter((_, i) => archIndex === -1 || (i !== archIndex && i !== archIndex + 1))[0] ?? null;
/** @type {{ app: string, arch: 'arm64' | 'x64' }[]} */
let targets;
if (explicitPath !== null) {
  const app = resolve(explicitPath);
  const exe = join(app, 'Contents', 'MacOS', 'TermHub');
  const inferred = explicitArch ?? (existsSync(exe) && lipoArchs(exe) === 'x86_64' ? 'x64' : 'arm64');
  targets = [{ app, arch: inferred }];
} else if (explicitArch !== null) {
  targets = [{ app: APP_DIRS[explicitArch], arch: explicitArch }];
} else {
  targets = /** @type {const} */ (['arm64', 'x64']).filter((a) => existsSync(APP_DIRS[a])).map((a) => ({ app: APP_DIRS[a], arch: a }));
}
if (targets.length === 0) {
  console.error('[verify-app] no packaged app found (run "npm run dist" first)');
  process.exit(1);
}
for (const { app, arch } of targets) {
  if (!existsSync(join(app, 'Contents', 'MacOS', 'TermHub'))) {
    console.error(`[verify-app] not found: ${app} (run "npm run dist" first)`);
    process.exit(1);
  }
  await verifyApp(app, arch);
}

console.log(failures === 0 ? '[verify-app] all checks passed' : `[verify-app] ${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
