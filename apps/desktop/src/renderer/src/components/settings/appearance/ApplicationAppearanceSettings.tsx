import { useEffect, useRef, useState } from 'react';
import type { UiAppearance } from '@termhub/shared';
import { ACCENT_PRESETS } from '@termhub/shared/ui-appearance';
import { Check, Monitor, Moon, Sun } from 'lucide-react';

import { Input } from '@renderer/components/ui/input';
import { Panel, PanelContent, PanelHeader } from '@renderer/components/ui/panel';
import { errorMessage, type AppError } from '@renderer/lib/app-error';
import { handleRadioGroupKeyDown } from '@renderer/lib/roving-radio';
import { legibleAccent } from '@renderer/lib/ui-appearance';
import { cn } from '@renderer/lib/utils';
import { useLanguage, useMessages } from '@renderer/stores/language-store';
import { useUiAppearanceStore } from '@renderer/stores/ui-appearance-store';

import { Field, SegmentedControl, type SegmentedOption } from '../settings-ui';

const FONT_SIZES: readonly UiAppearance['uiFontSize'][] = ['small', 'default', 'large', 'larger'];

/** Delay before a color picked by dragging is saved (the preview is immediate). */
const CUSTOM_COLOR_SAVE_DELAY_MS = 250;

const HEX_INPUT_RE = /^#?([0-9a-fA-F]{6})$/;

function normalizeHex(raw: string): string | null {
  const match = HEX_INPUT_RE.exec(raw.trim());
  return match?.[1] ? `#${match[1].toUpperCase()}` : null;
}

function sameColor(a: string, b: string): boolean {
  return a.toUpperCase() === b.toUpperCase();
}

function AccentPicker({ onSave }: { onSave: (patch: Partial<UiAppearance>) => void }) {
  const accentColor = useUiAppearanceStore((s) => s.appearance.accentColor);
  const resolvedTheme = useUiAppearanceStore((s) => s.resolvedTheme);
  const preview = useUiAppearanceStore((s) => s.preview);
  const [hex, setHex] = useState(accentColor);
  const [hexInvalid, setHexInvalid] = useState(false);
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  const t = useMessages().settings.appAppearance;
  const accentNames: Partial<Record<string, string>> = t.accentNames;

  // Follow saved changes (this window or another one).
  useEffect(() => {
    setHex(accentColor);
    setHexInvalid(false);
  }, [accentColor]);

  useEffect(
    () => () => {
      if (pending.current) clearTimeout(pending.current);
    },
    [],
  );

  const presetSelected = ACCENT_PRESETS.find((preset) => sameColor(preset.color, accentColor));
  const effective = legibleAccent(accentColor, resolvedTheme);
  const adjusted = !sameColor(effective, accentColor);

  const save = (color: string): void => {
    if (pending.current) {
      clearTimeout(pending.current);
      pending.current = null;
    }
    if (!sameColor(color, accentColor)) onSave({ accentColor: color });
  };

  const onPickerInput = (value: string): void => {
    const color = normalizeHex(value);
    if (!color) return;
    setHex(color);
    setHexInvalid(false);
    preview({ accentColor: color });
    if (pending.current) clearTimeout(pending.current);
    pending.current = setTimeout(() => save(color), CUSTOM_COLOR_SAVE_DELAY_MS);
  };

  const commitHex = (): void => {
    const color = normalizeHex(hex);
    if (!color) {
      setHexInvalid(true);
      return;
    }
    setHexInvalid(false);
    setHex(color);
    save(color);
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <div
          role="radiogroup"
          aria-label={t.accent}
          data-testid="app-accent-presets"
          onKeyDown={handleRadioGroupKeyDown}
          className="flex flex-wrap items-center gap-1.5"
        >
          {ACCENT_PRESETS.map((preset, index) => {
            const checked = presetSelected?.id === preset.id;
            const focusable = presetSelected ? checked : index === 0;
            const name = accentNames[preset.id] ?? preset.name;
            return (
              <button
                key={preset.id}
                type="button"
                role="radio"
                aria-checked={checked}
                aria-label={name}
                title={name}
                tabIndex={focusable ? 0 : -1}
                data-testid="app-accent-option"
                data-color={preset.color}
                data-selected={checked ? 'true' : 'false'}
                onClick={() => save(preset.color)}
                className={cn(
                  'relative inline-flex size-6 items-center justify-center rounded-full outline-none transition-transform',
                  'focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:ring-offset-2 focus-visible:ring-offset-surface',
                  checked ? 'scale-100' : 'scale-90 hover:scale-100',
                )}
                // Literal swatches: they show the color as chosen, whatever the theme.
                style={{
                  backgroundColor: preset.color,
                  boxShadow: checked ? `0 0 0 2px var(--th-surface), 0 0 0 3.5px ${preset.color}` : undefined,
                }}
              >
                {checked ? <Check className="size-3.5 text-[#121214]" strokeWidth={3} /> : null}
              </button>
            );
          })}
        </div>
        <span className="mx-1 h-5 w-px bg-border" aria-hidden />
        <label
          className={cn(
            'flex items-center gap-1.5 rounded-md border px-1.5 py-0.5',
            presetSelected ? 'border-transparent' : 'border-primary/60 bg-primary/10',
          )}
          data-testid="app-accent-custom"
          data-selected={presetSelected ? 'false' : 'true'}
        >
          <input
            type="color"
            aria-label={t.customPicker}
            data-testid="app-accent-custom-color"
            value={(normalizeHex(hex) ?? accentColor).toLowerCase()}
            onChange={(event) => onPickerInput(event.target.value)}
            className="h-6 w-7 shrink-0 cursor-pointer rounded-sm border border-border bg-transparent p-0"
          />
          <span className="text-xs text-muted-foreground">{t.custom}</span>
          <Input
            aria-label={t.customHex}
            aria-invalid={hexInvalid ? true : undefined}
            data-testid="app-accent-hex"
            value={hex}
            maxLength={7}
            onChange={(event) => {
              setHex(event.target.value);
              setHexInvalid(false);
            }}
            onBlur={commitHex}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                commitHex();
              }
            }}
            className="h-6 w-[5.5rem] font-mono text-xs"
          />
        </label>
      </div>
      {hexInvalid ? (
        <p data-testid="app-accent-hex-error" className="text-xs text-destructive">
          {t.hexError}
        </p>
      ) : null}
      {adjusted ? (
        <p data-testid="app-accent-adjusted" className="flex items-center gap-1.5 text-xs text-subtle-foreground">
          <span className="inline-block size-3 rounded-full bg-primary" aria-hidden />
          {t.adjustedBefore} <span className="font-mono">{effective}</span> {t.adjustedAfter(t.resolvedTheme[resolvedTheme])}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Settings > Appearance > Application (Settings lot 4): theme, accent,
 * interface text size and animations of the TermHub interface. Every change
 * is saved at once and applied live in every window. Terminals keep their
 * own theme and font (Terminal appearance, below); nothing here touches
 * tmux, a process or a terminal.
 */
export function ApplicationAppearanceSettings() {
  const appearance = useUiAppearanceStore((s) => s.appearance);
  const resolvedTheme = useUiAppearanceStore((s) => s.resolvedTheme);
  const loaded = useUiAppearanceStore((s) => s.loaded);
  const loadError = useUiAppearanceStore((s) => s.error);
  const set = useUiAppearanceStore((s) => s.set);
  const [error, setError] = useState<AppError | null>(null);
  const m = useMessages();
  const t = m.settings.appAppearance;
  const common = m.settings.common;
  const language = useLanguage();

  const themeOptions: readonly SegmentedOption<UiAppearance['theme']>[] = [
    { value: 'dark', label: common.dark, icon: Moon },
    { value: 'light', label: common.light, icon: Sun },
    { value: 'system', label: common.system, icon: Monitor },
  ];
  const fontSizeOptions: readonly SegmentedOption<UiAppearance['uiFontSize']>[] = FONT_SIZES.map((value) => ({
    value,
    label: t.sizes[value],
  }));
  const motionOptions: readonly SegmentedOption<UiAppearance['motion']>[] = [
    { value: 'system', label: common.system },
    { value: 'full', label: t.motionOn },
    { value: 'reduced', label: t.motionOff },
  ];

  const update = (patch: Partial<UiAppearance>): void => {
    void set(patch).then((result) => setError(result.ok ? null : result.error));
  };

  return (
    <Panel data-testid="app-appearance-panel" data-theme-setting={appearance.theme} data-resolved-theme={resolvedTheme}>
      <PanelHeader
        title={t.title}
        description={t.description}
      />
      <PanelContent>
        {loadError && !loaded ? (
          <p data-testid="app-appearance-load-error" className="pb-2 text-sm text-destructive select-text">
            {t.unavailable} (<span className="font-mono text-2xs">{loadError.code}</span>):{' '}
            {errorMessage(loadError, language)} {t.usesLastKnown}
          </p>
        ) : null}
        <Field
          label={t.theme}
          hint={
            appearance.theme === 'system' ? (
              <span data-testid="app-theme-system-hint">
                {t.followsMacos(resolvedTheme === 'dark' ? common.dark : common.light)}
              </span>
            ) : (
              t.themeHint
            )
          }
        >
          <SegmentedControl
            label={t.themeControl}
            value={appearance.theme}
            options={themeOptions}
            onChange={(theme) => update({ theme })}
            testId="app-theme"
            optionTestId="app-theme-option"
          />
        </Field>
        <Field label={t.accent} hint={t.accentHint}>
          <AccentPicker onSave={update} />
        </Field>
        <Field label={t.textSize} hint={t.textSizeHint}>
          <SegmentedControl
            label={t.textSize}
            value={appearance.uiFontSize}
            options={fontSizeOptions}
            onChange={(uiFontSize) => update({ uiFontSize })}
            testId="app-font-size"
            optionTestId="app-font-size-option"
          />
        </Field>
        <Field
          label={t.animations}
          hint={t.animationsHint}
        >
          <SegmentedControl
            label={t.animationsControl}
            value={appearance.motion}
            options={motionOptions}
            onChange={(motion) => update({ motion })}
            testId="app-motion"
            optionTestId="app-motion-option"
          />
        </Field>
        {error ? (
          <p
            data-testid="app-appearance-error"
            data-error-code={error.code}
            className="mt-1 text-xs text-destructive select-text"
          >
            <span className="font-mono text-2xs">{error.code}</span> — {errorMessage(error, language)}
          </p>
        ) : null}
      </PanelContent>
    </Panel>
  );
}
