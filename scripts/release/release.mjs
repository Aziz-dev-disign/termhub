#!/usr/bin/env node
// Prepares (default: DRY RUN) or publishes a TermHub release.
// Maintainer guide: docs/RELEASING.md.
//
// Usage: npm run release [-- [--publish] [--skip-build] [--allow-ad-hoc]]
//   (dry run)     checks, builds both DMGs (arm64 + x64), sha256, writes
//                 release/release-notes-vX.Y.Z.md and a preview of the cask
//                 (release/termhub.rb). Publishes nothing, changes no file
//                 outside release/.
//   --publish     additionally (only when every check passes):
//                 `gh release create vX.Y.Z <dmgs> --target <HEAD> --notes-file …`,
//                 then regenerates packaging/homebrew-termhub/Casks/termhub.rb.
//                 Pushing the tap repository stays a manual step.
//   --skip-build  reuse release/TermHub-X.Y.Z-{arm64,x64}.dmg already built.
//   --allow-ad-hoc  allow --publish without the stable signing identity
//                 (NOT recommended: every update would re-trigger macOS
//                 permission prompts and Gatekeeper approval).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RELEASE_ARCHS, assetName, releaseTag, renderCask, renderReleaseNotes } from './release-lib.mjs';
import { resolveSigningMode } from '../packaging/signing.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const RELEASE_DIR = join(ROOT, 'release');
const CASK_FILE = join(ROOT, 'packaging', 'homebrew-termhub', 'Casks', 'termhub.rb');
const args = new Set(process.argv.slice(2));
for (const a of args) {
  if (!['--publish', '--skip-build', '--allow-ad-hoc'].includes(a)) {
    console.error(`[release] unknown argument: ${a}`);
    process.exit(2);
  }
}
const publish = args.has('--publish');

function sh(cmd, cmdArgs) {
  return execFileSync(cmd, cmdArgs, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}
function tryRun(cmd, cmdArgs) {
  try {
    return { ok: true, out: sh(cmd, cmdArgs) };
  } catch (error) {
    const e = /** @type {{ stderr?: string, message: string }} */ (error);
    return { ok: false, out: (e.stderr ?? e.message).trim() };
  }
}
function sha256(file) {
  return new Promise((resolveHash, reject) => {
    const hash = createHash('sha256');
    createReadStream(file)
      .on('data', (d) => hash.update(d))
      .on('end', () => resolveHash(hash.digest('hex')))
      .on('error', reject);
  });
}

const version = JSON.parse(readFileSync(join(ROOT, 'apps', 'desktop', 'package.json'), 'utf8')).version;
const tag = releaseTag(version);
console.log(`[release] TermHub ${version} (${tag}) — ${publish ? 'PUBLISH' : 'dry run'}`);

// 1. Checks.
/** @type {string[]} */
const problems = [];
const status = sh('git', ['status', '--porcelain']);
if (status !== '') problems.push('the git working tree is not clean (commit or stash first)');
if (tryRun('git', ['rev-parse', '-q', '--verify', `refs/tags/${tag}`]).ok) problems.push(`tag ${tag} already exists locally`);
const remoteTag = tryRun('git', ['ls-remote', '--tags', 'origin', `refs/tags/${tag}`]);
if (!remoteTag.ok) problems.push(`cannot query the remote tags (${remoteTag.out.split('\n')[0]})`);
else if (remoteTag.out !== '') problems.push(`tag ${tag} already exists on origin`);
const head = sh('git', ['rev-parse', 'HEAD']);
const pushed = tryRun('git', ['branch', '-r', '--contains', head]);
if (!pushed.ok || pushed.out === '') problems.push(`HEAD ${head.slice(0, 7)} is not on any remote branch (push it first: the tag is created on it)`);
const signing = resolveSigningMode(process.env);
const signingLabel =
  signing.mode === 'self-signed' ? 'stable self-signed identity' : signing.mode === 'developer-id' ? 'Developer ID' : 'ad-hoc';
if (signing.mode === 'ad-hoc' && !args.has('--allow-ad-hoc')) {
  problems.push('no signing identity: set TERMHUB_SIGNING_IDENTITY (docs/RELEASING.md §1), or pass --allow-ad-hoc');
}
if (publish) {
  const gh = tryRun('gh', ['--version']);
  if (!gh.ok) problems.push('GitHub CLI `gh` not found (brew install gh)');
  else if (!tryRun('gh', ['auth', 'status']).ok) problems.push('`gh` is not authenticated (gh auth login)');
}
for (const p of problems) console.log(`[release] ${publish ? 'ERROR' : 'warning'}: ${p}`);
if (publish && problems.length > 0) {
  console.error('[release] nothing published.');
  process.exit(1);
}

// 2. Build (both architectures, verified by dist.mjs).
if (!args.has('--skip-build')) {
  execFileSync('npm', ['run', 'dist'], { cwd: ROOT, stdio: 'inherit' });
}
/** @type {Record<'arm64' | 'x64', string>} */
const dmgs = { arm64: '', x64: '' };
for (const arch of RELEASE_ARCHS) {
  const file = join(RELEASE_DIR, assetName(version, arch));
  if (!existsSync(file)) {
    console.error(`[release] missing ${relative(ROOT, file)} (build it: npm run dist)`);
    process.exit(1);
  }
  dmgs[arch] = file;
}

// 3. Checksums, notes, cask preview.
const sums = { arm64: await sha256(dmgs.arm64), x64: await sha256(dmgs.x64) };
for (const arch of RELEASE_ARCHS) console.log(`[release] ${assetName(version, arch)}  sha256 ${sums[arch]}`);
mkdirSync(RELEASE_DIR, { recursive: true });
const notesFile = join(RELEASE_DIR, `release-notes-${tag}.md`);
if (!existsSync(notesFile)) writeFileSync(notesFile, renderReleaseNotes({ version, sha256: sums, signing: signingLabel }));
else console.log(`[release] keeping the existing ${relative(ROOT, notesFile)} (edited notes are never overwritten)`);
const cask = renderCask({ version, sha256: sums });
writeFileSync(join(RELEASE_DIR, 'termhub.rb'), cask);
console.log(`[release] notes: ${relative(ROOT, notesFile)} — cask preview: release/termhub.rb`);

if (!publish) {
  console.log('[release] dry run: nothing published. Edit the notes, then: npm run release -- --publish --skip-build');
  process.exit(0);
}

// 4. Publish (explicit request only).
execFileSync(
  'gh',
  ['release', 'create', tag, dmgs.arm64, dmgs.x64, '--repo', 'Aziz-dev-disign/termhub', '--target', head, '--title', `TermHub ${version}`, '--notes-file', notesFile],
  { cwd: ROOT, stdio: 'inherit' },
);
mkdirSync(dirname(CASK_FILE), { recursive: true });
writeFileSync(CASK_FILE, cask);
console.log(`[release] published ${tag}; cask updated: ${relative(ROOT, CASK_FILE)}`);
console.log('[release] next: copy it to the tap repository (Casks/termhub.rb), commit and push there (docs/RELEASING.md §4).');
