#!/usr/bin/env node
// Verifies a packaged TermHub.app against docs/SECURITY.md §18.
// Usage: npm run dist:verify [-- <path/to/TermHub.app>]
// Read-only: never launches the app, never touches userData or tmux.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import fuses from '@electron/fuses';

const { FuseV1Options, getCurrentFuseWire } = fuses;
// @electron/fuses does not export FuseState: ASCII '1' / '0' in the fuse wire.
const FuseState = { ENABLE: 0x31, DISABLE: 0x30 };

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const app = resolve(process.argv[2] ?? join(ROOT, 'release', 'mac-arm64', 'TermHub.app'));
const executable = join(app, 'Contents', 'MacOS', 'TermHub');
const resources = join(app, 'Contents', 'Resources');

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
const EXPECTED_UNPACKED = ['node_modules/better-sqlite3/prebuilds/darwin-arm64.node'];

let failures = 0;
function check(label, ok, detail = '') {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures += 1;
}
function run(cmd, args) {
  // codesign writes its report on stderr.
  return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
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
function listFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...listFiles(full));
    else out.push(full);
  }
  return out;
}

if (!existsSync(executable)) {
  console.error(`[verify-app] not found: ${app} (run "npm run dist" first)`);
  process.exit(1);
}
console.log(`[verify-app] ${relative(ROOT, app) || app}`);

// 1. Signature.
const verify = runAll('codesign', ['--verify', '--deep', '--strict', app]);
check('codesign --verify --deep --strict', verify.ok, verify.ok ? '' : verify.text.trim());
// `codesign -dv` reports on stderr: merge it into stdout.
const details = runAll('sh', ['-c', 'codesign -dv --verbose=2 "$1" 2>&1', 'sh', app]).text;
const adHoc = /Signature=adhoc/.test(details);
const hardened = /flags=0x[0-9a-f]+\([^)]*runtime[^)]*\)/.test(details);
const team = /TeamIdentifier=(.+)/.exec(details)?.[1]?.trim() ?? 'unknown';
console.log(`     signature: ${adHoc ? 'ad-hoc' : `Developer ID (team ${team})`}, hardened runtime: ${hardened ? 'yes' : 'no'}`);
// Ad-hoc + hardened runtime cannot load Electron Framework (library
// validation, no Team ID): ad-hoc builds are not hardened by design.
check('hardened runtime matches signing mode', adHoc ? !hardened : hardened, adHoc ? 'ad-hoc: expected off' : 'Developer ID: expected on');

// 2. Entitlements (main app and every helper).
const signedBundles = [app, ...readdirSync(join(app, 'Contents', 'Frameworks')).filter((f) => f.endsWith('.app')).map((f) => join(app, 'Contents', 'Frameworks', f))];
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
function plist(key) {
  const r = runAll('plutil', ['-extract', key, 'raw', '-o', '-', join(app, 'Contents', 'Info.plist')]);
  return r.ok ? r.text.trim() : null;
}
const integrity = runAll('plutil', ['-extract', 'ElectronAsarIntegrity', 'json', '-o', '-', join(app, 'Contents', 'Info.plist')]);
const integrityKeys = integrity.ok ? Object.keys(JSON.parse(integrity.text)) : [];
check('ElectronAsarIntegrity covers app.asar only', integrityKeys.length === 1 && integrityKeys[0] === 'Resources/app.asar', integrityKeys.join(', '));
check('CFBundleIdentifier', plist('CFBundleIdentifier') === 'app.termhub.desktop', `${plist('CFBundleIdentifier')}`);
check('LSMinimumSystemVersion', plist('LSMinimumSystemVersion') === '13.0', `${plist('LSMinimumSystemVersion')}`);
for (const key of ['NSDocumentsFolderUsageDescription', 'NSDesktopFolderUsageDescription', 'NSDownloadsFolderUsageDescription', 'NSRemovableVolumesUsageDescription', 'NSNetworkVolumesUsageDescription']) {
  check(key, (plist(key) ?? '').includes('TermHub'));
}

// 5. Archive layout.
check('no default_app.asar', !existsSync(join(resources, 'default_app.asar')));
const unpackedDir = join(resources, 'app.asar.unpacked');
const unpacked = existsSync(unpackedDir) ? listFiles(unpackedDir).map((f) => relative(unpackedDir, f)).sort() : [];
check('only the native module is unpacked', JSON.stringify(unpacked) === JSON.stringify(EXPECTED_UNPACKED), unpacked.join(', '));
const nodeFile = join(unpackedDir, EXPECTED_UNPACKED[0]);
const arch = existsSync(nodeFile) ? run('file', ['-b', nodeFile]).trim() : 'missing';
check('better-sqlite3 binary is arm64', arch.includes('arm64'), arch);
const exeArch = run('file', ['-b', executable]).trim();
check('executable is arm64 only', exeArch.includes('arm64') && !exeArch.includes('x86_64'), exeArch);

console.log(failures === 0 ? '[verify-app] all checks passed' : `[verify-app] ${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
