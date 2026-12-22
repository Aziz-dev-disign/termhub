import path from 'node:path';
import type { SkillRoots } from '@termhub/agents';
import type { WslEngineSetup } from './wsl-engine';

/**
 * Where the agents of the WSL distribution keep their files, as Windows paths
 * (`\\wsl$\<distro>\home\me\.claude`). Main reads them from Windows; the
 * Renderer only ever sees those Windows paths.
 */
export function wslSkillRoots(wsl: Pick<WslEngineSetup, 'mapper' | 'home'>): SkillRoots {
  return {
    home: wsl.mapper.toWindows(wsl.home),
    etcRoot: wsl.mapper.toWindows('/etc'),
    claudeManagedRoot: wsl.mapper.toWindows('/etc/claude-code'),
    codexHome: null,
  };
}

/** `~/.claude/projects` of the distribution, as a Windows path. */
export function wslClaudeProjectsDir(wsl: Pick<WslEngineSetup, 'mapper' | 'home'>): string {
  return path.win32.join(wsl.mapper.toWindows(wsl.home), '.claude', 'projects');
}
