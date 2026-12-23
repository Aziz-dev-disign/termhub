import type { SystemInfo } from '@termhub/shared';
import { describe, expect, it } from 'vitest';

import {
  canRetryImport,
  describeImportError,
  formatImportCounts,
  HOMEBREW_INSTALL_COMMAND,
  importSuccessText,
  LINUX_TMUX_INSTALL_COMMANDS,
  offerFromCandidate,
  recheckOutcome,
  TMUX_INSTALL_COMMAND,
} from './onboarding';

function info(tmux: SystemInfo['tmux']): SystemInfo {
  return {
    appVersion: '0.0.0',
    platform: 'darwin',
    arch: 'arm64',
    versions: { electron: '45', node: '22', chrome: '140' },
    tmux,
    socketName: 'termhub',
    database: { status: 'ready' },
  } as SystemInfo;
}

describe('install commands', () => {
  it('are the official Homebrew one-liner and brew install tmux', () => {
    expect(HOMEBREW_INSTALL_COMMAND).toBe(
      '/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"',
    );
    expect(TMUX_INSTALL_COMMAND).toBe('brew install tmux');
  });

  it('cover apt, dnf and pacman for Linux', () => {
    expect(LINUX_TMUX_INSTALL_COMMANDS).toEqual({
      debian: 'sudo apt install tmux',
      fedora: 'sudo dnf install tmux',
      arch: 'sudo pacman -S tmux',
    });
  });
});

describe('recheckOutcome', () => {
  it('has no message while idle or running', () => {
    expect(recheckOutcome({ phase: 'idle' }, 'en')).toBeNull();
    expect(recheckOutcome({ phase: 'running' }, 'en')).toBeNull();
  });

  it('reports tmux found with its version', () => {
    const out = recheckOutcome({
      phase: 'done',
      info: info({ available: true, version: '3.5a', path: '/opt/homebrew/bin/tmux' }),
    }, 'en');
    expect(out).toEqual({ available: true, message: 'tmux 3.5a found. Sessions are available.', errorCode: null });
  });

  it('reports tmux still missing with Main reason', () => {
    const out = recheckOutcome({
      phase: 'done',
      info: info({ available: false, reason: 'tmux was not found.' }),
    }, 'en');
    expect(out?.available).toBe(false);
    expect(out?.message).toContain('tmux was not found.');
    expect(out?.errorCode).toBeNull();
  });

  it('reports a failed check with its code', () => {
    const out = recheckOutcome({ phase: 'error', error: { context: 'system', code: 'IPC_FAILURE', message: 'boom' } }, 'en');
    expect(out).toEqual({ available: false, message: 'The check could not run: boom', errorCode: 'IPC_FAILURE' });
  });
});

describe('import helpers', () => {
  it('pluralizes counts', () => {
    expect(formatImportCounts({ projects: 1, sessions: 1 }, 'en')).toBe('1 project and 1 session');
    expect(formatImportCounts({ projects: 0, sessions: 3 }, 'en')).toBe('0 projects and 3 sessions');
  });

  it('offers only an available candidate', () => {
    expect(offerFromCandidate({ available: false })).toBeNull();
    expect(offerFromCandidate({ available: true, projects: 2, sessions: 5 })).toEqual({ projects: 2, sessions: 5 });
  });

  it('does not offer a retry after IMPORT_NOT_AVAILABLE', () => {
    const refused = { context: 'system' as const, code: 'IMPORT_NOT_AVAILABLE', message: 'Not empty.' };
    const failed = { context: 'system' as const, code: 'INTERNAL_ERROR', message: 'Disk full.' };
    expect(canRetryImport(refused)).toBe(false);
    expect(canRetryImport(failed)).toBe(true);
    expect(describeImportError(refused, 'en')).toBe('Import is not possible: Not empty.');
    expect(describeImportError(failed, 'en')).toBe('Import failed: Disk full. Your current data was kept.');
  });

  it('states that the source was copied, not changed', () => {
    expect(importSuccessText({ projects: 2, sessions: 1 }, 'en')).toBe(
      'Imported 2 projects and 1 session. The development database was copied, not changed.',
    );
  });

  it('speaks French', () => {
    expect(formatImportCounts({ projects: 1, sessions: 3 }, 'fr')).toBe('1 projet et 3 sessions');
    expect(formatImportCounts({ projects: 0, sessions: 1 }, 'fr')).toBe('0 projet et 1 session');
    const out = recheckOutcome({ phase: 'done', info: info({ available: true, version: '3.5a', path: '/x' }) }, 'fr');
    expect(out?.message).toBe('tmux 3.5a trouvé. Les sessions sont disponibles.');
  });
});
