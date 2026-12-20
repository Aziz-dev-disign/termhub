#!/usr/bin/env node
// Stages the minimal application directory packaged by electron-builder.
//
// Why a staging directory: the repository is an npm workspace whose desktop
// package lists renderer-only dependencies (React, Radix, xterm, ...) that are
// already bundled by electron-vite, and workspace packages shipped as
// TypeScript sources. Packaging apps/desktop directly would copy all of them.
// The main bundle only requires a few externals at runtime (notably the native
// better-sqlite3): this script finds them in the built bundle, copies them and
// their production dependency closure from the installed node_modules
// (lockfile versions, no network), and writes a minimal package.json.
//
// Usage: node scripts/packaging/stage-app.mjs [--arch arm64|x64] [--platform darwin|win32]
// (default arm64, darwin).
// Only the better-sqlite3 prebuild of that architecture is kept: it must be
// the ONLY native binary of the packaged app.
//
// Output: dist/app/{package.json, out/**, node_modules/**} (dist/ is gitignored).
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findRuntimePackages, foreignPrebuilds, parseBuildArch, parseBuildPlatform, runtimeDependenciesOf } from './stage-lib.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DESKTOP = join(ROOT, 'apps', 'desktop');
const OUT = join(DESKTOP, 'out');
const STAGE = join(ROOT, 'dist', 'app');

/** User-visible application name: also names the userData directory. */
const PRODUCT_NAME = 'TermHub';

function fail(message) {
  console.error(`[stage-app] ${message}`);
  process.exit(1);
}

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

/** Node-style lookup of `<dir>/node_modules/<name>` walking up to the repo root. */
function locatePackage(name, fromDir) {
  let dir = fromDir;
  for (;;) {
    const candidate = join(dir, 'node_modules', name);
    if (existsSync(join(candidate, 'package.json'))) return candidate;
    if (dir === ROOT) return null;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

const platformFlag = process.argv.indexOf('--platform');
const PLATFORM = parseBuildPlatform(platformFlag === -1 ? 'darwin' : (process.argv[platformFlag + 1] ?? ''));
const archFlag = process.argv.indexOf('--arch');
let ARCH;
try {
  ARCH = parseBuildArch(archFlag === -1 ? 'arm64' : (process.argv[archFlag + 1] ?? ''));
} catch (error) {
  fail(/** @type {Error} */ (error).message);
}

// 1. The build must exist and be complete.
for (const required of ['main/index.js', 'preload/index.js', 'renderer/index.html', 'main/migrations/meta/_journal.json']) {
  if (!existsSync(join(OUT, required))) fail(`missing apps/desktop/out/${required}: run "npm run build" first`);
}

// 2. Runtime externals required by the main bundle.
const mainFiles = readdirSync(join(OUT, 'main')).filter((f) => f.endsWith('.js'));
const externals = new Set();
for (const file of mainFiles) {
  for (const name of findRuntimePackages(readFileSync(join(OUT, 'main', file), 'utf8'))) externals.add(name);
}
const desktopPkg = readJson(join(DESKTOP, 'package.json'));
const declared = desktopPkg.dependencies ?? {};
for (const name of externals) {
  if (!(name in declared)) fail(`main bundle requires "${name}", which is not a dependency of @termhub/desktop`);
}

// 3. Production dependency closure, flattened (a version conflict fails).
/** @type {Map<string, { dir: string, version: string }>} */
const closure = new Map();
const queue = [...externals].map((name) => ({ name, from: DESKTOP, optional: false }));
while (queue.length > 0) {
  const { name, from, optional } = /** @type {{name: string, from: string, optional: boolean}} */ (queue.shift());
  const dir = locatePackage(name, from);
  if (dir === null) {
    if (optional) continue;
    fail(`cannot find installed package "${name}" (run "npm install")`);
  }
  const pkg = readJson(join(dir, 'package.json'));
  const seen = closure.get(name);
  if (seen) {
    if (seen.version !== pkg.version) fail(`version conflict for "${name}": ${seen.version} vs ${pkg.version}`);
    continue;
  }
  closure.set(name, { dir, version: pkg.version });
  const optionalNames = new Set(Object.keys(pkg.optionalDependencies ?? {}));
  for (const dep of runtimeDependenciesOf(pkg)) queue.push({ name: dep, from: dir, optional: optionalNames.has(dep) });
}

// 4. Write the staging directory.
rmSync(STAGE, { recursive: true, force: true });
mkdirSync(join(STAGE, 'node_modules'), { recursive: true });
cpSync(OUT, join(STAGE, 'out'), { recursive: true });
for (const [name, { dir }] of [...closure].sort(([a], [b]) => a.localeCompare(b))) {
  const target = join(STAGE, 'node_modules', name);
  mkdirSync(dirname(target), { recursive: true });
  // Nested node_modules are not copied: dependencies are placed flat above.
  cpSync(dir, target, {
    recursive: true,
    filter: (src) => !src.slice(dir.length).split('/').includes('node_modules'),
  });
}

// Native prebuilds: keep the target architecture only.
const prebuildsDir = join(STAGE, 'node_modules', 'better-sqlite3', 'prebuilds');
if (existsSync(prebuildsDir)) {
  if (!existsSync(join(prebuildsDir, `${PLATFORM}-${ARCH}.node`))) fail(`better-sqlite3 has no ${PLATFORM}-${ARCH} prebuild`);
  for (const name of foreignPrebuilds(readdirSync(prebuildsDir), ARCH, PLATFORM)) rmSync(join(prebuildsDir, name), { force: true });
}

const dependencies = Object.fromEntries([...externals].sort().map((name) => [name, declared[name]]));
const stagedPkg = {
  name: 'termhub',
  productName: PRODUCT_NAME,
  version: desktopPkg.version,
  description: 'TermHub - macOS desktop manager for projects and persistent terminal sessions',
  author: 'TermHub',
  license: 'UNLICENSED',
  private: true,
  main: './out/main/index.js',
  dependencies,
};
writeFileSync(join(STAGE, 'package.json'), `${JSON.stringify(stagedPkg, null, 2)}\n`);

console.log(`[stage-app] staged ${PRODUCT_NAME} ${desktopPkg.version} (${ARCH}) in dist/app`);
console.log(`[stage-app] runtime externals: ${[...externals].sort().join(', ') || '(none)'}`);
console.log(
  `[stage-app] node_modules: ${[...closure].map(([n, { version }]) => `${n}@${version}`).sort().join(', ') || '(none)'}`,
);
