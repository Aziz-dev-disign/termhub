import { z } from 'zod';

/**
 * Settings lot 3 — General (TERMHUB_SETTINGS_PREFERENCES.md §3; decisions
 * in docs/SETTINGS_PLAN.md).
 *
 * - `restoreWorkspace`: restore the last tabs/splits and selected project at
 *   startup. Main ALWAYS reconciles sessions with tmux whatever the value;
 *   off only means the window starts on an empty workspace.
 * - `confirmBeforeQuit`: confirmation for the explicit quit action (⌘Q /
 *   TermHub > Quit). Never for closing the window, a system shutdown or
 *   logout, or a signal. Quitting never stops tmux sessions either way.
 * - `confirmSessionDeletion`: when off, removing the METADATA of a session
 *   that is already stopped happens without a dialog. Stopping a live
 *   process and deleting a project are ALWAYS confirmed (CLAUDE.md §5 rule 9).
 * - Launch at login is not stored by TermHub: the macOS login item is the
 *   source of truth and is read again every time.
 */

export const GeneralPreferencesSchema = z
  .object({
    restoreWorkspace: z.boolean(),
    confirmBeforeQuit: z.boolean(),
    confirmSessionDeletion: z.boolean(),
  })
  .strict();
export type GeneralPreferences = z.infer<typeof GeneralPreferencesSchema>;

export const DEFAULT_GENERAL_PREFERENCES: GeneralPreferences = Object.freeze({
  restoreWorkspace: true,
  confirmBeforeQuit: true,
  confirmSessionDeletion: true,
});

/**
 * State of the macOS login item (SMAppService main app service).
 * - `unsupported`: development build (it would register the Electron
 *   binary) or an unsupported platform/OS version.
 * - `requiresApproval`: registered, but the user must allow it in System
 *   Settings > General > Login Items.
 */
export type LoginItemStatus =
  | { supported: false; reason: 'development' | 'unsupported' }
  | { supported: true; enabled: boolean; requiresApproval: boolean };

export interface GeneralState {
  preferences: GeneralPreferences;
  loginItem: LoginItemStatus;
}

export const SetGeneralPreferencesRequestSchema = z
  .object({ patch: GeneralPreferencesSchema.partial().strict() })
  .strict();
export type SetGeneralPreferencesRequest = z.infer<typeof SetGeneralPreferencesRequestSchema>;

export const SetLaunchAtLoginRequestSchema = z.object({ enabled: z.boolean() }).strict();
export type SetLaunchAtLoginRequest = z.infer<typeof SetLaunchAtLoginRequestSchema>;
