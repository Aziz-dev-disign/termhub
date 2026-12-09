import type { GeneralPreferences, LoginItemStatus, TermHubSession } from '@termhub/shared';

import type { settings as SettingsMessages } from './i18n/messages/en/settings';
import { isLiveSession } from './session-status';

/** `useMessages().settings.general` (relative import: unit-tested without the `@renderer` alias). */
export type GeneralSettingsTexts = (typeof SettingsMessages)['general'];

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

export function describeLoginItem(status: LoginItemStatus | null, texts: GeneralSettingsTexts): LoginItemView {
  const t = texts.loginItem;
  if (status === null) {
    return { checked: false, disabled: true, description: t.reading, requiresApproval: false };
  }
  if (!status.supported) {
    return {
      checked: false,
      disabled: true,
      description:
        status.reason === 'development' ? t.development : t.unsupported,
      requiresApproval: false,
    };
  }
  if (status.requiresApproval) {
    return {
      checked: status.enabled,
      disabled: false,
      description: t.requiresApproval,
      requiresApproval: true,
    };
  }
  return {
    checked: status.enabled,
    disabled: false,
    description: status.enabled ? t.enabled : t.disabled,
    requiresApproval: false,
  };
}

/** "Startup" row of Settings > Workspace & Sessions > Current behavior. */
export function describeStartup(restoreWorkspace: boolean, texts: GeneralSettingsTexts): string {
  return restoreWorkspace ? texts.startupBehavior.restore : texts.startupBehavior.empty;
}
