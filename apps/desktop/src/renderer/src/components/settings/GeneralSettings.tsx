import { useEffect, useState } from 'react';
import type { GeneralPreferences, LanguagePreference } from '@termhub/shared';
import { LANGUAGE_NATIVE_NAME, LanguagePreferenceSchema } from '@termhub/shared/language';
import { ExternalLink } from 'lucide-react';

import { Button } from '@renderer/components/ui/button';
import { Panel, PanelContent, PanelHeader } from '@renderer/components/ui/panel';
import { NativeSelect } from '@renderer/components/ui/select';
import { errorMessage, type AppError } from '@renderer/lib/app-error';
import { describeLoginItem } from '@renderer/lib/general-settings';
import { cn } from '@renderer/lib/utils';
import { useGeneralStore } from '@renderer/stores/general-store';
import { useLanguage, useLanguageStore, useMessages } from '@renderer/stores/language-store';

import { Field, Switch } from './settings-ui';

function ErrorLine({ error, testId }: { error: AppError | null; testId: string }) {
  const language = useLanguage();
  if (!error) return null;
  return (
    <p data-testid={testId} data-error-code={error.code} className="mt-1 text-xs text-destructive select-text">
      <span className="font-mono text-2xs">{error.code}</span> — {errorMessage(error, language)}
    </p>
  );
}

/**
 * Settings > General > Language (Settings lot 6): System (macOS preferred
 * languages, English fallback) / English / Français. Applies at once in
 * every window, without a restart. Language names are shown in their own
 * language; the System option names the language it currently resolves to
 * when that is known (System selected), Main being the source of truth.
 */
export function LanguageSettings() {
  const m = useMessages();
  const t = m.settings.language;
  const language = useLanguage();
  const preference = useLanguageStore((s) => s.preference);
  const resolved = useLanguageStore((s) => s.resolved);
  const loaded = useLanguageStore((s) => s.loaded);
  const loadError = useLanguageStore((s) => s.error);
  const setPreference = useLanguageStore((s) => s.setPreference);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AppError | null>(null);

  const change = (value: string): void => {
    const parsed = LanguagePreferenceSchema.safeParse(value);
    if (!parsed.success) return;
    setBusy(true);
    void setPreference(parsed.data).then((result) => {
      setBusy(false);
      setError(result.ok ? null : result.error);
    });
  };

  const options: ReadonlyArray<{ value: LanguagePreference; label: string }> = [
    {
      value: 'system',
      label: preference === 'system' ? t.system(LANGUAGE_NATIVE_NAME[resolved]) : m.settings.common.system,
    },
    { value: 'en', label: LANGUAGE_NATIVE_NAME.en },
    { value: 'fr', label: LANGUAGE_NATIVE_NAME.fr },
  ];

  return (
    <Panel data-testid="settings-general-language">
      <PanelHeader title={t.title} description={t.description} />
      <PanelContent>
        {loadError && !loaded ? (
          <p
            data-testid="language-load-error"
            data-error-code={loadError.code}
            className="pb-2 text-sm text-destructive select-text"
          >
            {t.unavailable} (<span className="font-mono text-2xs">{loadError.code}</span>):{' '}
            {errorMessage(loadError, language)}
          </p>
        ) : null}
        <Field label={t.label} testId="language-field" hint={preference === 'system' ? t.hintSystem : t.hintExplicit}>
          <div className="w-48">
            <NativeSelect
              data-testid="language-select"
              aria-label={t.label}
              value={preference}
              disabled={busy}
              onChange={(event) => change(event.target.value)}
            >
              {options.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </NativeSelect>
          </div>
          <ErrorLine error={error} testId="language-error" />
        </Field>
      </PanelContent>
    </Panel>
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
  const m = useMessages();
  const language = useLanguage();
  if (loaded || !error) return null;
  return (
    <p data-testid="general-load-error" className="pb-2 text-sm text-destructive select-text">
      {m.settings.general.unavailable} (<span className="font-mono text-2xs">{error.code}</span>):{' '}
      {errorMessage(error, language)} {m.settings.common.usesDefaults}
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
  const m = useMessages();
  const t = m.settings.general;
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState<AppError | null>(null);

  useEffect(() => {
    void load();
    const onFocus = (): void => void load();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [load]);

  const view = describeLoginItem(loginItem, t);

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
      <PanelHeader title={t.startupTitle} description={t.startupDescription} />
      <PanelContent>
        <LoadError />
        <Field
          label={t.launchAtLogin}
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
              label={t.launchAtLoginSwitch}
              testId="general-launch-at-login"
            />
            {view.requiresApproval ? (
              <Button variant="outline" size="sm" data-testid="general-open-login-items" onClick={openSystemSettings}>
                <ExternalLink />
                {t.openLoginItems}
              </Button>
            ) : null}
          </div>
          <ErrorLine error={loginError} testId="general-login-item-error" />
        </Field>
        <Field label={t.restoreWorkspace} testId="general-restore-workspace-field" hint={t.restoreWorkspaceHint}>
          <Switch
            checked={preferences.restoreWorkspace}
            disabled={busy}
            onChange={(restoreWorkspace) => update({ restoreWorkspace })}
            label={t.restoreWorkspaceSwitch}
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
  const t = useMessages().settings.general;

  return (
    <Panel data-testid="settings-general-confirmations">
      <PanelHeader title={t.confirmationsTitle} description={t.confirmationsDescription} />
      <PanelContent>
        <Field label={t.quitting} hint={t.quittingHint}>
          <Switch
            checked={preferences.confirmBeforeQuit}
            disabled={busy}
            onChange={(confirmBeforeQuit) => update({ confirmBeforeQuit })}
            label={t.confirmQuit}
            testId="general-confirm-quit"
          />
        </Field>
        <Field label={t.deletingSessions} hint={t.deletingSessionsHint}>
          <Switch
            checked={preferences.confirmSessionDeletion}
            disabled={busy}
            onChange={(confirmSessionDeletion) => update({ confirmSessionDeletion })}
            label={t.confirmSessionDeletion}
            testId="general-confirm-session-deletion"
          />
        </Field>
        <Field label={t.deletingProjects}>
          <span data-testid="general-confirm-project-deletion" className="text-sm text-foreground/90">
            {t.alwaysConfirmed}
          </span>
        </Field>
        <ErrorLine error={error} testId="general-confirmations-error" />
      </PanelContent>
    </Panel>
  );
}
