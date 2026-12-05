import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/**
 * Workspace packages are shipped as TypeScript sources: they must be bundled
 * into the main/preload outputs instead of being required at runtime.
 */
const WORKSPACE_PACKAGES = ['@termhub/shared', '@termhub/terminal-engine'];

export default defineConfig({
  main: {
    build: {
      // Every runtime dependency stays external (resolved from node_modules
      // at runtime, notably the native `node-pty`), except workspace sources.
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
