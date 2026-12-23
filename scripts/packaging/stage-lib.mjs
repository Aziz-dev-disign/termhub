// Pure helpers for scripts/packaging/stage-app.mjs (unit tested in
// tests/unit/packaging-stage.test.ts). No side effects at import time.
import { builtinModules } from 'node:module';

const BUILTINS = new Set(builtinModules);

/**
 * Returns the bare package names required at runtime by a CommonJS bundle
 * (`require("x")`, `require('x/sub')`). Node builtins (with or without the
 * `node:` prefix), `electron` and relative paths are excluded.
 *
 * @param {string} source
 * @returns {string[]} sorted, unique package names
 */
export function findRuntimePackages(source) {
  const names = new Set();
  const pattern = /\brequire\(\s*(["'])([^"'\n]+)\1\s*\)/g;
  for (const match of source.matchAll(pattern)) {
    // Skip requires that only appear in comments (bundled libraries keep
    // their JSDoc, e.g. ` * var pako = require('pako')`).
    const lineStart = source.lastIndexOf('\n', match.index) + 1;
    if (/^\s*(\*|\/\/|\/\*)/.test(source.slice(lineStart, match.index))) continue;
    const specifier = match[2];
    if (specifier === undefined) continue;
    const name = packageNameOf(specifier);
    if (name !== null) names.add(name);
  }
  return [...names].sort();
}

/**
 * `zod` → `zod`, `zod/v4` → `zod`, `@scope/pkg/sub` → `@scope/pkg`;
 * builtins, `electron` and relative/absolute specifiers → null.
 *
 * @param {string} specifier
 * @returns {string | null}
 */
export function packageNameOf(specifier) {
  if (specifier.startsWith('.') || specifier.startsWith('/')) return null;
  if (specifier.startsWith('node:')) return null;
  const parts = specifier.split('/');
  const name = specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
  if (name === undefined || name === '' || name === 'electron') return null;
  if (BUILTINS.has(name)) return null;
  return name;
}

/**
 * Runtime dependency names declared by a package.json
 * (`dependencies` + `optionalDependencies`).
 *
 * @param {{ dependencies?: Record<string, string>, optionalDependencies?: Record<string, string> }} pkg
 * @returns {string[]}
 */
export function runtimeDependenciesOf(pkg) {
  return [...new Set([...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.optionalDependencies ?? {})])].sort();
}

/** macOS architectures TermHub is packaged for (one DMG each, not universal). */
export const BUILD_ARCHS = /** @type {const} */ (['arm64', 'x64']);

/**
 * Validates a build architecture name.
 *
 * @param {string} value
 * @returns {'arm64' | 'x64'}
 */
export function parseBuildArch(value) {
  if (value === 'arm64' || value === 'x64') return value;
  throw new Error(`unsupported build architecture "${value}" (expected: ${BUILD_ARCHS.join(', ')})`);
}

/**
 * better-sqlite3 prebuild files to delete from a staged copy so that only the
 * one of the target platform and architecture remains.
 *
 * @param {string[]} prebuildFiles file names in better-sqlite3/prebuilds
 * @param {'arm64' | 'x64'} arch
 * @returns {string[]}
 */
export function foreignPrebuilds(prebuildFiles, arch, platform = 'darwin') {
  return prebuildFiles.filter((name) => name !== `${platform}-${arch}.node`).sort();
}

/** Platforms the packaging scripts know (macOS is the supported target; win32 and linux are in preparation). */
export const BUILD_PLATFORMS = /** @type {const} */ (['darwin', 'win32', 'linux']);

/**
 * @param {string} value
 * @returns {'darwin' | 'win32' | 'linux'}
 */
export function parseBuildPlatform(value) {
  if (value === 'darwin' || value === 'win32' || value === 'linux') return value;
  throw new Error(`unsupported build platform "${value}" (expected: ${BUILD_PLATFORMS.join(', ')})`);
}
