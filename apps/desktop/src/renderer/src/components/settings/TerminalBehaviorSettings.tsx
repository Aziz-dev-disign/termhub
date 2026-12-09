import { useState } from 'react';
import type { TerminalBehavior } from '@termhub/shared';

import { Panel, PanelContent, PanelHeader } from '@renderer/components/ui/panel';
import { NativeSelect } from '@renderer/components/ui/select';
import { choicesWith } from '@renderer/lib/appearance-scope';
import { useAppearanceStore } from '@renderer/stores/appearance-store';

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
  const [error, setError] = useState<string | null>(null);

  const update = (patch: Partial<TerminalBehavior>): void => {
    void setBehavior(patch).then((result) => setError(result.ok ? null : `${result.error.code}: ${result.error.message}`));
  };

  return (
    <Panel data-testid="terminal-behavior-panel">
      <PanelHeader title="Behavior" description="Applies to every terminal." />
      <PanelContent>
        {loadError && !loaded ? (
          <p className="pb-2 text-sm text-destructive select-text">
            Terminal settings are unavailable (<span className="font-mono text-2xs">{loadError.code}</span>):{' '}
            {loadError.message} Terminals use the defaults.
          </p>
        ) : null}
        <Field
          label="Scrollback"
          hint="Lines kept by the terminal view. Applies to terminals opened afterwards; the tmux session history is not affected."
        >
          <NativeSelect
            data-testid="behavior-scrollback"
            aria-label="Scrollback"
            value={String(behavior.scrollback)}
            onChange={(event) => update({ scrollback: Number(event.target.value) })}
          >
            {choicesWith(SCROLLBACK_CHOICES, behavior.scrollback).map((lines) => (
              <option key={lines} value={lines}>
                {lines.toLocaleString('en-US')} lines
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Scroll sensitivity" hint="Lines scrolled per mouse wheel or trackpad step, relative to the default.">
          <NativeSelect
            data-testid="behavior-scroll-sensitivity"
            aria-label="Scroll sensitivity"
            value={String(behavior.scrollSensitivity)}
            onChange={(event) => update({ scrollSensitivity: Number(event.target.value) })}
          >
            {choicesWith(SENSITIVITY_CHOICES, behavior.scrollSensitivity).map((value) => (
              <option key={value} value={value}>
                {value}×
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Smooth scrolling" hint="Animates scrolling with the mouse wheel or trackpad.">
          <Switch
            checked={behavior.smoothScrolling}
            onChange={(smoothScrolling) => update({ smoothScrolling })}
            label="Smooth scrolling"
            testId="behavior-smooth-scrolling"
          />
        </Field>
        <Field label="Copy on selection" hint="Selecting text with the mouse copies it to the clipboard.">
          <Switch
            checked={behavior.copyOnSelection}
            onChange={(copyOnSelection) => update({ copyOnSelection })}
            label="Copy on selection"
            testId="behavior-copy-on-selection"
          />
        </Field>
        <Field
          label="Option as Meta"
          hint="On: Option sends Meta (Esc prefix), as in most terminals. Off: Option types special characters (é, ©, …)."
        >
          <Switch
            checked={behavior.optionAsMeta}
            onChange={(optionAsMeta) => update({ optionAsMeta })}
            label="Option as Meta"
            testId="behavior-option-as-meta"
          />
        </Field>
        {error ? (
          <p data-testid="behavior-error" className="pt-2 text-sm text-destructive select-text">
            {error}
          </p>
        ) : null}
      </PanelContent>
    </Panel>
  );
}
