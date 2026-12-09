import { describe, expect, it } from 'vitest';
import { findRuntimePackages, packageNameOf, runtimeDependenciesOf } from '../../scripts/packaging/stage-lib.mjs';

describe('packaging stage helpers', () => {
  it('maps specifiers to package names', () => {
    expect(packageNameOf('zod')).toBe('zod');
    expect(packageNameOf('zod/v4')).toBe('zod');
    expect(packageNameOf('@scope/pkg/sub/path')).toBe('@scope/pkg');
    expect(packageNameOf('node:fs')).toBeNull();
    expect(packageNameOf('fs')).toBeNull();
    expect(packageNameOf('child_process')).toBeNull();
    expect(packageNameOf('electron')).toBeNull();
    expect(packageNameOf('./local')).toBeNull();
    expect(packageNameOf('/abs/path')).toBeNull();
  });

  it('finds the bare runtime requires of a CommonJS bundle', () => {
    const bundle = [
      'const electron = require("electron");',
      "const path = require('node:path');",
      'const fs = require("fs");',
      'const Database = require("better-sqlite3");',
      'const z = require( "zod" );',
      'const again = require("zod/v4");',
      'const local = require("./chunk.js");',
      '// a comment mentioning import from "react" is not a require',
    ].join('\n');
    expect(findRuntimePackages(bundle)).toEqual(['better-sqlite3', 'zod']);
  });

  it('ignores requires that only appear in comments', () => {
    const bundle = [
      '/**',
      " * var pako = require('pako')",
      ' */',
      "// const x = require('left-pad');",
      "/* require('in-block') */",
      "const z = require('zod');",
    ].join('\n');
    expect(findRuntimePackages(bundle)).toEqual(['zod']);
  });

  it('lists runtime dependencies (regular and optional, not dev)', () => {
    expect(
      runtimeDependenciesOf({
        dependencies: { b: '1', a: '1' },
        optionalDependencies: { c: '1', a: '1' },
      }),
    ).toEqual(['a', 'b', 'c']);
    expect(runtimeDependenciesOf({})).toEqual([]);
  });

  it('matches the real main bundle externals when a build exists', async () => {
    const { existsSync, readFileSync } = await import('node:fs');
    const bundle = 'apps/desktop/out/main/index.js';
    if (!existsSync(bundle)) return;
    const found = findRuntimePackages(readFileSync(bundle, 'utf8'));
    // better-sqlite3 is native: it must stay external (and be shipped unpacked).
    expect(found).toContain('better-sqlite3');
  });
});
