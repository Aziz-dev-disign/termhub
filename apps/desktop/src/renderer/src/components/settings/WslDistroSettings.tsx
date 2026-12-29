import { useEffect, useState } from 'react';
import type { WslDistroSettings as WslDistroState } from '@termhub/shared';

import { Panel, PanelContent, PanelHeader } from '@renderer/components/ui/panel';
import { NativeSelect } from '@renderer/components/ui/select';
import { errorMessage, fromThrown, preloadMissing, toAppError, type AppError } from '@renderer/lib/app-error';
import { getTermHubApi } from '@renderer/lib/termhub-api';
import { useLanguage, useMessages } from '@renderer/stores/language-store';

import { Field } from './settings-ui';

const AUTOMATIC = '__automatic__';

type Outcome = { ok: true; data: WslDistroState } | { ok: false; error: AppError };

async function call(run: (api: NonNullable<ReturnType<typeof getTermHubApi>>) => ReturnType<NonNullable<ReturnType<typeof getTermHubApi>>['system']['getWslDistros']>): Promise<Outcome> {
  const api = getTermHubApi();
  if (!api) return { ok: false, error: preloadMissing('system') };
  try {
    const result = await run(api);
    return result.ok ? { ok: true, data: result.data } : { ok: false, error: toAppError('system', result) };
  } catch (cause) {
    return { ok: false, error: fromThrown('system', cause) };
  }
}

/**
 * Settings > General > WSL distribution (Windows only). The choice is stored
 * by Main and applies at the next launch: nothing running is touched.
 */
export function WslDistroSettings() {
  const t = useMessages().settings.wslDistro;
  const language = useLanguage();
  const [state, setState] = useState<WslDistroState | null>(null);
  const [error, setError] = useState<AppError | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    void call((api) => api.system.getWslDistros()).then((r) => {
      if (!alive) return;
      if (r.ok) setState(r.data);
      else setError(r.error);
    });
    return () => {
      alive = false;
    };
  }, []);

  if (state && !state.supported) return null;

  const change = (value: string): void => {
    setBusy(true);
    void call((api) => api.system.setWslDistro({ distro: value === AUTOMATIC ? null : value })).then((r) => {
      setBusy(false);
      if (r.ok) {
        setState(r.data);
        setError(null);
      } else setError(r.error);
    });
  };

  return (
    <Panel data-testid="settings-wsl-distro">
      <PanelHeader title={t.title} description={t.description} />
      <PanelContent>
        {error ? (
          <p data-testid="wsl-distro-error" data-error-code={error.code} className="pb-2 text-sm text-destructive select-text">
            {t.unavailable} (<span className="font-mono text-2xs">{error.code}</span>): {errorMessage(error, language)}
          </p>
        ) : null}
        {state ? (
          <Field label={t.label} testId="wsl-distro-field" hint={t.hint}>
            {state.distros.length === 0 ? (
              <p className="text-sm text-muted-foreground" data-testid="wsl-distro-none">
                {t.none}
              </p>
            ) : (
              <div className="w-72">
                <NativeSelect
                  data-testid="wsl-distro-select"
                  aria-label={t.label}
                  value={state.configured ?? AUTOMATIC}
                  disabled={busy || state.lockedByEnvironment}
                  onChange={(event) => change(event.target.value)}
                >
                  <option value={AUTOMATIC}>{t.automatic}</option>
                  {state.distros.map((d) => (
                    <option key={d.name} value={d.name}>
                      {d.name}
                      {t.version(d.version)}
                      {d.isDefault ? t.defaultTag : ''}
                    </option>
                  ))}
                </NativeSelect>
              </div>
            )}
            {state.lockedByEnvironment ? (
              <p data-testid="wsl-distro-locked" className="mt-1 text-xs text-warning">
                {t.locked}
              </p>
            ) : null}
            {state.active ? <p className="mt-1 text-xs text-muted-foreground">{t.inUse(state.active)}</p> : null}
            {state.restartRequired ? (
              <p data-testid="wsl-distro-restart" className="mt-1 text-xs text-warning">
                {t.restart}
              </p>
            ) : null}
          </Field>
        ) : null}
      </PanelContent>
    </Panel>
  );
}
