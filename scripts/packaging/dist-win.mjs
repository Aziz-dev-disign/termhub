#!/usr/bin/env node
// Packages TermHub for Windows x64 (NSIS installer). PREPARATION: the Windows
// terminal engine (tmux in WSL2) is not implemented yet, see
// docs/WINDOWS_SUPPORT_EVALUATION.md. Run it on Windows (CI: windows-latest).
// Usage: node scripts/packaging/dist-win.mjs   (after `npm run build`)
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const run = (cmd, args) => execFileSync(cmd, args, { cwd: ROOT, stdio: 'inherit', shell: process.platform === 'win32' && cmd.endsWith('.cmd') });

run(process.execPath, [join(ROOT, 'scripts', 'packaging', 'stage-app.mjs'), '--platform', 'win32', '--arch', 'x64']);
const builder = join(ROOT, 'node_modules', '.bin', process.platform === 'win32' ? 'electron-builder.cmd' : 'electron-builder');
run(builder, ['--config', join(ROOT, 'apps', 'desktop', 'electron-builder.win.config.mjs'), '--win', '--x64', '--publish', 'never']);
console.log('\n[dist-win] done: release/TermHub-<version>-win-x64.exe');
