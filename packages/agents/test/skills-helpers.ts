import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { SkillRoots } from '../src/skills/contract';
import { makeTmpDir } from './helpers';

export interface SkillsFixture {
  base: string;
  roots: SkillRoots;
  home: string;
}

/** Temp tree with injected roots: <base>/home, <base>/etc, <base>/managed (removed after the test). */
export function makeSkillsFixture(): SkillsFixture {
  const base = makeTmpDir('termhub-skills-test-');
  const home = path.join(base, 'home');
  fs.mkdirSync(home);
  return {
    base,
    home,
    roots: { home, etcRoot: path.join(base, 'etc'), claudeManagedRoot: path.join(base, 'managed'), codexHome: null },
  };
}

export function writeFile(file: string, content: string | Buffer, mode?: number): string {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  if (mode !== undefined) fs.chmodSync(file, mode);
  return file;
}

/** `<dir>/<folder>/SKILL.md` with a frontmatter built from `fields` (strings only) and a body. */
export function writeSkill(dir: string, folder: string, fields: Record<string, string> = {}, body = '# Skill\n'): string {
  const keys = Object.entries(fields);
  const front = keys.length > 0 ? `---\n${keys.map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join('\n')}\n---\n` : '';
  return writeFile(path.join(dir, folder, 'SKILL.md'), `${front}${body}`);
}

/**
 * State of every path under `root` (test-only, never through the engine):
 * type, mode, size, mtime, content hash for regular files, link target for
 * symlinks. FIFOs / sockets are not opened.
 */
export function treeState(root: string): Map<string, string> {
  const state = new Map<string, string>();
  const visit = (target: string): void => {
    let info: fs.Stats;
    try {
      info = fs.lstatSync(target);
    } catch {
      return;
    }
    const head = `${info.mode}:${info.mtimeMs}:${info.size}`;
    if (info.isSymbolicLink()) {
      state.set(target, `link:${head}:${fs.readlinkSync(target)}`);
    } else if (info.isDirectory()) {
      let names: string[] = [];
      try {
        names = fs.readdirSync(target).sort();
      } catch {
        names = ['<unlistable>'];
      }
      state.set(target, `dir:${head}:${names.join('/')}`);
      for (const name of names) if (name !== '<unlistable>') visit(path.join(target, name));
    } else if (info.isFile()) {
      let hash = '<unreadable>';
      try {
        hash = createHash('sha256').update(fs.readFileSync(target)).digest('hex');
      } catch {
        // permission denied: mode / size / mtime still compared
      }
      state.set(target, `file:${head}:${hash}`);
    } else {
      state.set(target, `special:${head}`);
    }
  };
  visit(root);
  return state;
}
