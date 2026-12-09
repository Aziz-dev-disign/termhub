import { useEffect, useState } from 'react';
import type { GeneralPreferences } from '@termhub/shared';
import { ExternalLink } from 'lucide-react';

import { Button } from '@renderer/components/ui/button';
import { Panel, PanelContent, PanelHeader } from '@renderer/components/ui/panel';
import type { AppError } from '@renderer/lib/app-error';
import { describeLoginItem } from '@renderer/lib/general-settings';
import { cn } from '@renderer/lib/utils';
import { useGeneralStore } from '@renderer/stores/general-store';

import { Field, Switch } from './settings-ui';

function ErrorLine({ error, testId }: { error: AppError | null; testId: string }) {
  if (!error) return null;
  return (
    <p data-testid={testId} data-error-code={error.code} className="mt-1 text-xs text-destructive select-text">
      <span className="font-mono text-2xs">{error.code}</span> — {error.message}
    </p>
  );
}

/** Shared state of the General panels: the preferences, saved at once. */
function usePreferenceUpdate(): {
  preferences: GeneralPreferences;
  busy: boolean;
  error: AppError | null;
  update: (patch: Partial<GeneralPreferences>) => void;
} {
  const preferences = useGeneralStore((s) => s.preferences);
  const setPreferences = useGeneralStore((s) => s.setPreferences);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AppError | null>(null);
  const update = (patch: Partial<GeneralPreferences>): void => {
    setBusy(true);
    void setPreferences(patch).then((result) => {
      setBusy(false);
      setError(result.ok ? null : result.error);
    });
  };
  return { preferences, busy, error, update };
}

/** Load failure: the defaults are in use (same behavior as before these settings). */
function LoadError() {
  const loaded = useGeneralStore((s) => s.loaded);
  const error = useGeneralStore((s) => s.error);
  if (loaded || !error) return null;
  return (
    <p data-testid="general-load-error" className="pb-2 text-sm text-destructive select-text">
      General settings are unavailable (<span className="font-mono text-2xs">{error.code}</span>): {error.message}{' '}
      TermHub uses the defaults.
    </p>
  );
}

/**
 * Settings > General > Startup (Settings lot 3): launch at login (the macOS
 * login item is the source of truth, read again when this panel opens and
 * when the window regains focus, e.g. back from System Settings) and the
 * workspace restore.
 */
export function StartupSettings() {
  const loginItem = useGeneralStore((s) => s.loginItem);
  const load = useGeneralStore((s) => s.load);
  const setLaunchAtLogin = useGeneralStore((s) => s.setLaunchAtLogin);
  const openLoginItemsSettings = useGeneralStore((s) => s.openLoginItemsSettings);
  const { preferences, busy, error, update } = usePreferenceUpdate();
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState<AppError | null>(null);

  useEffect(() => {
    void load();
    const onFocus = (): void => void load();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [load]);

  const view = describeLoginItem(loginItem);

  const toggleLogin = (enabled: boolean): void => {
    setLoginBusy(true);
    void setLaunchAtLogin(enabled).then((result) => {
      setLoginBusy(false);
      setLoginError(result.ok ? null : result.error);
    });
  };

  const openSystemSettings = (): void => {
    void openLoginItemsSettings().then((result) => setLoginError(result.ok ? null : result.error));
  };

  return (
    <Panel data-testid="settings-general-startup">
      <PanelHeader title="Startup" description="What happens when you log in and when TermHub starts." />
      <PanelContent>
        <LoadError />
        <Field
          label="Launch at login"
          testId="general-login-item"
          hint={
            <span
              data-testid="general-login-item-status"
              data-state={
                loginItem === null
                  ? 'unknown'
                  : !loginItem.supported
                    ? `unsupported-${loginItem.reason}`
                    : loginItem.requiresApproval
                      ? 'requires-approval'
                      : loginItem.enabled
                        ? 'enabled'
                        : 'disabled'
              }
              className={cn(view.requiresApproval && 'text-warning')}
            >
              {view.description}
            </span>
          }
        >
          <div className="flex items-center gap-3">
            <Switch
              checked={view.checked}
              disabled={view.disabled || loginBusy}
              onChange={toggleLogin}
              label="Launch TermHub at login"
              testId="general-launch-at-login"
            />
            {view.requiresApproval ? (
              <Button variant="outline" size="sm" data-testid="general-open-login-items" onClick={openSystemSettings}>
                <ExternalLink />
                Open Login Items settings
              </Button>
            ) : null}
          </div>
          <ErrorLine error={loginError} testId="general-login-item-error" />
        </Field>
        <Field
          label="Restore workspace"
          testId="general-restore-workspace-field"
          hint="On: the last tabs, splits and selected project come back at startup. Off: TermHub starts on an empty workspace. Either way, sessions are checked against tmux and lost ones are listed."
        >
          <Switch
            checked={preferences.restoreWorkspace}
            disabled={busy}
            onChange={(restoreWorkspace) => update({ restoreWorkspace })}
            label="Restore workspace on startup"
            testId="general-restore-workspace"
          />
          <ErrorLine error={error} testId="general-startup-error" />
        </Field>
      </PanelContent>
    </Panel>
  );
}

/**
 * Settings > General > Confirmations (Settings lot 3). Stopping a process and
 * deleting a project are always confirmed (CLAUDE.md §5 rule 9): only quitting
 * and deleting the metadata of a stopped session can skip their dialog.
 */
export function ConfirmationSettings() {
  const { preferences, busy, error, update } = usePreferenceUpdate();

  return (
    <Panel data-testid="settings-general-confirmations">
      <PanelHeader title="Confirmations" description="Dialogs shown before an action you might regret." />
      <PanelContent>
        <Field
          label="Quitting"
          hint="Only for ⌘Q or TermHub › Quit TermHub. Closing the window never asks. Quitting never stops your sessions."
        >
          <Switch
            checked={preferences.confirmBeforeQuit}
            disabled={busy}
            onChange={(confirmBeforeQuit) => update({ confirmBeforeQuit })}
            label="Confirm before quitting"
            testId="general-confirm-quit"
          />
        </Field>
        <Field
          label="Deleting sessions"
          hint="Only for sessions that are already stopped: TermHub forgets their metadata. A running session must be stopped first, and stopping is always confirmed."
        >
          <Switch
            checked={preferences.confirmSessionDeletion}
            disabled={busy}
            onChange={(confirmSessionDeletion) => update({ confirmSessionDeletion })}
            label="Confirm before deleting sessions"
            testId="general-confirm-session-deletion"
          />
        </Field>
        <Field label="Deleting projects">
          <span data-testid="general-confirm-project-deletion" className="text-sm text-foreground/90">
            Always confirmed
          </span>
        </Field>
        <ErrorLine error={error} testId="general-confirmations-error" />
      </PanelContent>
    </Panel>
  );
}
