import { cpSync, existsSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/**
 * Workspace packages are shipped as TypeScript sources: they must be bundled
 * into the main/preload outputs instead of being required at runtime.
 */
const WORKSPACE_PACKAGES = [
  '@termhub/shared',
  '@termhub/terminal-engine',
  '@termhub/database',
  '@termhub/agents',
  '@termhub/git',
  '@termhub/terminal-art',
];

const MIGRATIONS_SOURCE = resolve(__dirname, '../../packages/database/drizzle');

/**
 * Copies the Drizzle migrations next to the main bundle (`out/main/migrations`),
 * where the DatabaseService resolves them with `join(__dirname, 'migrations')`.
 * Runs on every main build, including `electron-vite dev` (which also builds
 * main into out/). A missing journal fails the build: shipping a main bundle
 * without its migrations would leave the database unusable.
 */
function copyMigrationsPlugin(): Plugin {
  return {
    name: 'termhub:copy-migrations',
    writeBundle(options) {
      const outDir = options.dir ?? resolve(__dirname, 'out/main');
      if (!existsSync(join(MIGRATIONS_SOURCE, 'meta', '_journal.json'))) {
        this.error(`Drizzle migrations not found in ${MIGRATIONS_SOURCE} (meta/_journal.json missing)`);
      }
      const target = join(outDir, 'migrations');
      // Start clean so that a removed migration never lingers in out/.
      rmSync(target, { recursive: true, force: true });
      cpSync(MIGRATIONS_SOURCE, target, { recursive: true });
    },
  };
}

export default defineConfig({
  main: {
    plugins: [copyMigrationsPlugin()],
    build: {
      // Every runtime dependency stays external (resolved from node_modules
      // at runtime, notably the native `better-sqlite3`),
      // except workspace sources, which are bundled.
      externalizeDeps: { exclude: WORKSPACE_PACKAGES },
      rolldownOptions: {
        input: { index: resolve(__dirname, 'src/main/index.ts') },
      },
    },
  },
  preload: {
    build: {
      // The preload runs with `sandbox: true`: it can only `require('electron')`
      // (plus a few polyfilled modules) and cannot load ESM. Bundle everything
      // into a single CommonJS file.
      externalizeDeps: false,
      rolldownOptions: {
        input: { index: resolve(__dirname, 'src/preload/index.ts') },
        external: ['electron'],
        output: {
          format: 'cjs',
          entryFileNames: '[name].js',
          codeSplitting: false,
        },
      },
    },
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    resolve: {
      alias: {
        '@renderer': resolve(__dirname, 'src/renderer/src'),
      },
    },
    plugins: [react(), tailwindcss()],
    build: {
      rolldownOptions: {
        input: { index: resolve(__dirname, 'src/renderer/index.html') },
      },
    },
  },
});
