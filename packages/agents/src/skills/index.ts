/**
 * Agent Intelligence phase 2 — Skills Engine entry point (READ-ONLY).
 * See contract.ts and docs/AGENT_INTELLIGENCE_PHASE2_PLAN.md.
 */
import os from 'node:os';
import type { SkillRoots, SkillsEngine } from './contract';
import { readSkill, resolveSkillRevealPath } from './read';
import { scanSkills } from './scan';

export type * from './contract';

/** Production roots (see SkillRoots). */
export function defaultSkillRoots(env: Readonly<Record<string, string | undefined>> = process.env): SkillRoots {
  const codexHome = env.CODEX_HOME;
  return {
    home: os.homedir(),
    etcRoot: '/etc',
    claudeManagedRoot: '/Library/Application Support/ClaudeCode',
    codexHome: codexHome && codexHome.startsWith('/') ? codexHome : null,
  };
}

export function createSkillsEngine(): SkillsEngine {
  return {
    scan: scanSkills,
    read: readSkill,
    resolveRevealPath: resolveSkillRevealPath,
  };
}
