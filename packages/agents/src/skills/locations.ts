/**
 * Skill locations: one detector definition per agent / format / scope
 * (plan §2). Pure: roots are injected, nothing is read here.
 */
import path from 'node:path';
import type { SkillAgent, SkillFormat, SkillScope, SkillSourceStatus, SkillWarningCode } from '@termhub/shared';
import type { SkillProjectScope, SkillRoots } from './contract';
import { isInside } from './fsread';

export interface LocationDef {
  agent: SkillAgent;
  format: SkillFormat;
  scope: SkillScope;
  source: SkillSourceStatus;
  /** Absolute directory as displayed (not resolved). */
  dir: string;
  /** `skills`: `<dir>/<name>/SKILL.md`; `commands`: `<dir>/**.md` (bounded depth). */
  layout: 'skills' | 'commands';
  /** Folder names of `<dir>` skipped (other locations, trash, hidden folders). */
  exclude: (name: string) => boolean;
  /** Warnings added to every entry of the location. */
  warnings: SkillWarningCode[];
  /** Folders named `synced` are reserved by Claude Code (outside ~/.claude/skills). */
  checkReservedSynced: boolean;
}

const hidden = (name: string): boolean => name.startsWith('.');
const userClaudeExclude = (name: string): boolean => hidden(name) || name.toLowerCase() === 'synced';

export function compatibilityOf(source: SkillSourceStatus): 'confirmed' | 'unknown' {
  return source === 'documented' || source === 'documented-paraphrase' ? 'confirmed' : 'unknown';
}

/**
 * Project directories read for project-scoped skills: from `directory` up to
 * `repoRoot` inclusive (never above it); only `directory` outside a repository.
 * A directory that is `home` or above it is never read as a project level
 * (`home` holds the user-scoped locations).
 */
export function projectDirectories(project: SkillProjectScope, home: string): string[] {
  if (!path.isAbsolute(project.directory)) return [];
  const directory = path.resolve(project.directory);
  const resolvedHome = path.resolve(home);
  const allowed = (dir: string): boolean => !isInside(dir, resolvedHome);
  const repoRoot = project.repoRoot !== null && path.isAbsolute(project.repoRoot) ? path.resolve(project.repoRoot) : null;
  if (repoRoot === null || !isInside(repoRoot, directory)) return allowed(directory) ? [directory] : [];
  const dirs: string[] = [];
  for (let current = directory; ; current = path.dirname(current)) {
    if (!allowed(current)) break;
    dirs.push(current);
    if (current === repoRoot || path.dirname(current) === current) break;
  }
  return dirs;
}

/**
 * Every location of a scan, in precedence order (Claude: enterprise > user >
 * project; a symlink target seen first is the one kept).
 */
export function buildLocations(roots: SkillRoots, project: SkillProjectScope | null): LocationDef[] {
  const home = roots.home;
  const codexHome = roots.codexHome ?? path.join(home, '.codex');
  const defs: LocationDef[] = [
    {
      agent: 'claude-code',
      format: 'claude-skill',
      scope: 'enterprise',
      source: 'inferred',
      dir: path.join(roots.claudeManagedRoot, '.claude', 'skills'),
      layout: 'skills',
      exclude: hidden,
      warnings: ['inferred-location'],
      checkReservedSynced: true,
    },
    {
      agent: 'claude-code',
      format: 'claude-skill',
      scope: 'user',
      source: 'documented',
      dir: path.join(home, '.claude', 'skills'),
      layout: 'skills',
      exclude: userClaudeExclude,
      warnings: [],
      checkReservedSynced: false,
    },
    {
      agent: 'claude-code',
      format: 'claude-skill',
      scope: 'synced',
      source: 'documented',
      dir: path.join(home, '.claude', 'skills', 'synced'),
      layout: 'skills',
      exclude: hidden,
      warnings: [],
      checkReservedSynced: false,
    },
    {
      agent: 'claude-code',
      format: 'claude-command',
      scope: 'user',
      source: 'documented',
      dir: path.join(home, '.claude', 'commands'),
      layout: 'commands',
      exclude: hidden,
      warnings: [],
      checkReservedSynced: false,
    },
  ];
  const projectDirs = project ? projectDirectories(project, home) : [];
  for (const dir of projectDirs) {
    defs.push({
      agent: 'claude-code',
      format: 'claude-skill',
      scope: 'project',
      source: 'documented',
      dir: path.join(dir, '.claude', 'skills'),
      layout: 'skills',
      exclude: hidden,
      warnings: [],
      checkReservedSynced: true,
    });
  }
  for (const dir of projectDirs) {
    defs.push({
      agent: 'claude-code',
      format: 'claude-command',
      scope: 'project',
      source: 'documented',
      dir: path.join(dir, '.claude', 'commands'),
      layout: 'commands',
      exclude: hidden,
      warnings: [],
      checkReservedSynced: false,
    });
  }
  for (const dir of projectDirs) {
    defs.push({
      agent: 'codex',
      format: 'agent-skill',
      scope: 'project',
      source: 'documented-paraphrase',
      dir: path.join(dir, '.agents', 'skills'),
      layout: 'skills',
      exclude: hidden,
      warnings: [],
      checkReservedSynced: false,
    });
  }
  defs.push(
    {
      agent: 'codex',
      format: 'agent-skill',
      scope: 'user',
      source: 'documented-paraphrase',
      dir: path.join(home, '.agents', 'skills'),
      layout: 'skills',
      exclude: hidden,
      warnings: [],
      checkReservedSynced: false,
    },
    {
      agent: 'codex',
      format: 'agent-skill',
      scope: 'admin',
      source: 'documented-paraphrase',
      dir: path.join(roots.etcRoot, 'codex', 'skills'),
      layout: 'skills',
      exclude: hidden,
      warnings: [],
      checkReservedSynced: false,
    },
    {
      agent: 'codex',
      format: 'agent-skill',
      scope: 'user',
      source: 'detected-locally',
      dir: path.join(codexHome, 'skills'),
      layout: 'skills',
      exclude: hidden,
      warnings: ['experimental-location'],
      checkReservedSynced: false,
    },
    {
      agent: 'codex',
      format: 'agent-skill',
      scope: 'system',
      source: 'detected-locally',
      dir: path.join(codexHome, 'skills', '.system'),
      layout: 'skills',
      exclude: hidden,
      warnings: ['experimental-location'],
      checkReservedSynced: false,
    },
  );
  return defs;
}
