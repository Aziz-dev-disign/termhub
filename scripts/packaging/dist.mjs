#!/usr/bin/env node
// Packages TermHub for one or both macOS architectures (one DMG each).
// Usage: node scripts/packaging/dist.mjs [--arch arm64|x64|all] [--no-verify]
// Expects an existing production build (apps/desktop/out, `npm run build`).
//
// For each architecture: stage dist/app with that architecture's native
// prebuild only, run electron-builder with TERMHUB_BUILD_ARCH, then
// verify-app. Signing mode comes from the environment (see
// apps/desktop/electron-builder.config.mjs and scripts/packaging/signing.mjs).
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUILD_ARCHS, parseBuildArch } from './stage-lib.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const archIndex = args.indexOf('--arch');
const archArg = archIndex === -1 ? 'all' : (args[archIndex + 1] ?? '');
const archs = archArg === 'all' ? [...BUILD_ARCHS] : [parseBuildArch(archArg)];
const verify = !args.includes('--no-verify');

function run(cmd, cmdArgs, env = process.env) {
  execFileSync(cmd, cmdArgs, { cwd: ROOT, stdio: 'inherit', env });
}

for (const arch of archs) {
  console.log(`\n[dist] ===== ${arch} =====`);
  run(process.execPath, [join(ROOT, 'scripts', 'packaging', 'stage-app.mjs'), '--arch', arch]);
  run(
    join(ROOT, 'node_modules', '.bin', 'electron-builder'),
    ['--config', join(ROOT, 'apps', 'desktop', 'electron-builder.config.mjs'), '--mac', `--${arch}`, '--publish', 'never'],
    { ...process.env, TERMHUB_BUILD_ARCH: arch },
  );
  if (verify) run(process.execPath, [join(ROOT, 'scripts', 'packaging', 'verify-app.mjs'), '--arch', arch]);
}
console.log(`\n[dist] done: ${archs.map((a) => `release/TermHub-<version>-${a}.dmg`).join(', ')}`);
