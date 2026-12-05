import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Guard: the renderer must only import TYPES from the `@termhub/shared` root.
 * Runtime values must come from `@termhub/shared/constants`, otherwise the
 * Zod schemas of the IPC contract get bundled into the renderer.
 */
const RENDERER_SRC = path.resolve(__dirname, '../../apps/desktop/src/renderer/src');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx)$/.test(entry) ? [full] : [];
  });
}

describe('renderer imports', () => {
  it('imports only types from the @termhub/shared root (values come from @termhub/shared/constants)', () => {
    const offenders: string[] = [];
    const importRe = /import\s+(type\s+)?\{([^}]*)\}\s+from\s+['"]@termhub\/shared['"]/g;
    for (const file of sourceFiles(RENDERER_SRC)) {
      const src = readFileSync(file, 'utf8');
      for (const match of src.matchAll(importRe)) {
        if (match[1]) continue; // `import type { ... }`
        const specifiers = (match[2] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
        const values = specifiers.filter((s) => !s.startsWith('type '));
        if (values.length > 0) offenders.push(`${path.relative(RENDERER_SRC, file)}: ${values.join(', ')}`);
      }
      if (/import\s+\*\s+as\s+\w+\s+from\s+['"]@termhub\/shared['"]/.test(src)) {
        offenders.push(`${path.relative(RENDERER_SRC, file)}: namespace import`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
