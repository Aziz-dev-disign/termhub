// node-pty ships a `spawn-helper` binary in its macOS prebuilds. npm sometimes
// strips its executable bit, which makes every spawn fail with
// "posix_spawnp failed". Restore +x on every spawn-helper found.
import { chmodSync, existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let root;
try {
  root = dirname(require.resolve('node-pty/package.json'));
} catch {
  process.exit(0); // node-pty not installed yet
}

const candidates = [join(root, 'build', 'Release'), join(root, 'prebuilds')];
const walk = (dir) => {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full);
    else if (entry === 'spawn-helper') {
      chmodSync(full, 0o755);
      console.log(`[termhub] chmod 755 ${full}`);
    }
  }
};
candidates.forEach(walk);
