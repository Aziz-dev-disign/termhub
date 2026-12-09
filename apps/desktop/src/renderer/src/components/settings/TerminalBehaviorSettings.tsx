import { useState } from 'react';
import type { TerminalBehavior } from '@termhub/shared';

import { Panel, PanelContent, PanelHeader } from '@renderer/components/ui/panel';
import { NativeSelect } from '@renderer/components/ui/select';
import { errorMessage, type AppError } from '@renderer/lib/app-error';
import { choicesWith } from '@renderer/lib/appearance-scope';
import { formatNumber } from '@renderer/lib/i18n/format';
import { useAppearanceStore } from '@renderer/stores/appearance-store';
import { useLanguage, useMessages } from '@renderer/stores/language-store';

import { Field, Switch } from './settings-ui';

const SCROLLBACK_CHOICES = [1_000, 5_000, 10_000, 25_000, 50_000, 100_000];
const SENSITIVITY_CHOICES = [0.5, 1, 1.5, 2, 3, 5, 10];

/**
 * Settings > Terminal (Settings lot 2): global terminal behavior. Saved at
 * once; applied live to open terminals except the scrollback size, which
 * only applies to terminals opened afterwards (never a restart or reattach).
 */
export function TerminalBehaviorSettings() {
  const behavior = useAppearanceStore((s) => s.state.behavior);
  const loaded = useAppearanceStore((s) => s.loaded);
  const loadError = useAppearanceStore((s) => s.error);
  const setBehavior = useAppearanceStore((s) => s.setBehavior);
  const [error, setError] = useState<Pick<AppError, 'code' | 'message'> | null>(null);
  const m = useMessages();
  const t = m.settings.behavior;
  const language = useLanguage();

  const update = (patch: Partial<TerminalBehavior>): void => {
    void setBehavior(patch).then((result) => setError(result.ok ? null : result.error));
  };

  return (
    <Panel data-testid="terminal-behavior-panel">
      <PanelHeader title={t.title} description={t.description} />
      <PanelContent>
        {loadError && !loaded ? (
          <p className="pb-2 text-sm text-destructive select-text">
            {t.unavailable} (<span className="font-mono text-2xs">{loadError.code}</span>):{' '}
            {errorMessage(loadError, language)} {m.settings.common.terminalsUseDefaults}
          </p>
        ) : null}
        <Field
          label={t.scrollback}
          hint={t.scrollbackHint}
        >
          <NativeSelect
            data-testid="behavior-scrollback"
            aria-label={t.scrollback}
            value={String(behavior.scrollback)}
            onChange={(event) => update({ scrollback: Number(event.target.value) })}
          >
            {choicesWith(SCROLLBACK_CHOICES, behavior.scrollback).map((lines) => (
              <option key={lines} value={lines}>
                {t.lines(formatNumber(language, lines))}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label={t.scrollSensitivity} hint={t.scrollSensitivityHint}>
          <NativeSelect
            data-testid="behavior-scroll-sensitivity"
            aria-label={t.scrollSensitivity}
            value={String(behavior.scrollSensitivity)}
            onChange={(event) => update({ scrollSensitivity: Number(event.target.value) })}
          >
            {choicesWith(SENSITIVITY_CHOICES, behavior.scrollSensitivity).map((value) => (
              <option key={value} value={value}>
                {formatNumber(language, value)}×
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label={t.smoothScrolling} hint={t.smoothScrollingHint}>
          <Switch
            checked={behavior.smoothScrolling}
            onChange={(smoothScrolling) => update({ smoothScrolling })}
            label={t.smoothScrolling}
            testId="behavior-smooth-scrolling"
          />
        </Field>
        <Field label={t.copyOnSelection} hint={t.copyOnSelectionHint}>
          <Switch
            checked={behavior.copyOnSelection}
            onChange={(copyOnSelection) => update({ copyOnSelection })}
            label={t.copyOnSelection}
            testId="behavior-copy-on-selection"
          />
        </Field>
        <Field
          label={t.optionAsMeta}
          hint={t.optionAsMetaHint}
        >
          <Switch
            checked={behavior.optionAsMeta}
            onChange={(optionAsMeta) => update({ optionAsMeta })}
            label={t.optionAsMeta}
            testId="behavior-option-as-meta"
          />
        </Field>
        {error ? (
          <p data-testid="behavior-error" className="pt-2 text-sm text-destructive select-text">
            {error.code}: {errorMessage(error, language)}
          </p>
        ) : null}
      </PanelContent>
    </Panel>
  );
}
