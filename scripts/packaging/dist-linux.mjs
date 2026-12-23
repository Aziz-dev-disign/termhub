#!/usr/bin/env node
// Packages TermHub for Linux x64 (AppImage + .deb). PREPARATION: packaging is
// not yet verified end-to-end on a real Linux desktop, see
// docs/LINUX_SUPPORT_EVALUATION.md. Run it on Linux (CI: ubuntu-latest).
// Usage: node scripts/packaging/dist-linux.mjs   (after `npm run build`)
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const run = (cmd, args) => execFileSync(cmd, args, { cwd: ROOT, stdio: 'inherit' });

run(process.execPath, [join(ROOT, 'scripts', 'packaging', 'stage-app.mjs'), '--platform', 'linux', '--arch', 'x64']);
const builder = join(ROOT, 'node_modules', '.bin', 'electron-builder');
run(builder, ['--config', join(ROOT, 'apps', 'desktop', 'electron-builder.linux.config.mjs'), '--linux', '--x64', '--publish', 'never']);
console.log('\n[dist-linux] done: release/TermHub-<version>-linux-x64.{AppImage,deb}');
