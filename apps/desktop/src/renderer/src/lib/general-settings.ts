import type { GeneralPreferences, LoginItemStatus, TermHubSession } from '@termhub/shared';

import { isLiveSession } from './session-status';

/**
 * Settings lot 3 (General): pure rules used by the general store, the
 * session deletion entry point and the Settings panels.
 */

/**
 * How a "Delete…" request for a session is handled. Only the METADATA of a
 * session that is already stopped may skip the dialog, and only when the
 * user turned the confirmation off. A live session (or an unknown one)
 * always goes through the dialog, which explains why it cannot be deleted.
 */
export function sessionDeletionMode(
  preferences: Pick<GeneralPreferences, 'confirmSessionDeletion'>,
  session: Pick<TermHubSession, 'status'> | undefined,
): 'direct' | 'dialog' {
  if (preferences.confirmSessionDeletion) return 'dialog';
  if (!session || isLiveSession(session)) return 'dialog';
  return 'direct';
}

/** What the "Launch TermHub at login" row shows. */
export interface LoginItemView {
  /** Position of the switch (off when unsupported or unknown). */
  checked: boolean;
  /** The switch cannot be used. */
  disabled: boolean;
  /** One-line state, shown under the switch. */
  description: string;
  /** macOS needs the user's approval in System Settings > Login Items. */
  requiresApproval: boolean;
}

export function describeLoginItem(status: LoginItemStatus | null): LoginItemView {
  if (status === null) {
    return { checked: false, disabled: true, description: 'Reading the login item…', requiresApproval: false };
  }
  if (!status.supported) {
    return {
      checked: false,
      disabled: true,
      description:
        status.reason === 'development'
          ? 'Available in the installed app (not in a development build).'
          : 'Not supported on this version of macOS.',
      requiresApproval: false,
    };
  }
  if (status.requiresApproval) {
    return {
      checked: status.enabled,
      disabled: false,
      description: 'macOS needs your approval: allow TermHub in System Settings › General › Login Items.',
      requiresApproval: true,
    };
  }
  return {
    checked: status.enabled,
    disabled: false,
    description: status.enabled
      ? 'TermHub opens when you log in to your Mac.'
      : 'TermHub does not open when you log in.',
    requiresApproval: false,
  };
}

/** "Startup" row of Settings > Workspace & Sessions > Current behavior. */
export function describeStartup(restoreWorkspace: boolean): string {
  return restoreWorkspace
    ? 'The last workspace is restored; sessions lost after a restart are listed for an explicit restart'
    : 'Starts on an empty workspace (Settings › General); sessions are still checked against tmux and lost ones are listed for an explicit restart';
}
