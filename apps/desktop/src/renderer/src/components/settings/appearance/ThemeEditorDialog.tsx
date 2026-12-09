import { useState } from 'react';
import type { TerminalAppearance, TerminalTheme, TerminalThemeColors } from '@termhub/shared';
import { RotateCcw } from 'lucide-react';

import { Button } from '@renderer/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@renderer/components/ui/dialog';
import { Input } from '@renderer/components/ui/input';
import { NativeSelect } from '@renderer/components/ui/select';
import { HexColorSchema, TerminalThemeSchema, ThemeNameSchema } from '@renderer/lib/appearance-contract';
import { slugifyThemeName, takenThemeIds, uniqueThemeId } from '@renderer/lib/theme-utils';
import { useAppearanceStore } from '@renderer/stores/appearance-store';

import { TerminalPreview } from './ThemePreview';

/** What the editor works on: a new copy (`create`) or an existing custom theme (`edit`). */
export type ThemeEditorTarget = { mode: 'create'; draft: TerminalTheme } | { mode: 'edit'; theme: TerminalTheme };

type ColorKey = Exclude<keyof TerminalThemeColors, 'ansi'>;

const BASE_COLORS: Array<{ key: ColorKey; label: string }> = [
  { key: 'background', label: 'Background' },
  { key: 'foreground', label: 'Foreground' },
  { key: 'cursor', label: 'Cursor' },
  { key: 'cursorAccent', label: 'Cursor accent' },
  { key: 'selectionBackground', label: 'Selection' },
];

const ANSI_NAMES = ['Black', 'Red', 'Green', 'Yellow', 'Blue', 'Magenta', 'Cyan', 'White'];
const ANSI_LABELS = [...ANSI_NAMES, ...ANSI_NAMES.map((name) => `Bright ${name.toLowerCase()}`)];

/** Colors are edited as raw text so that a half-typed HEX value is kept while typing. */
interface Draft {
  name: string;
  type: 'dark' | 'light';
  base: Record<ColorKey, string>;
  ansi: string[];
}

function toDraft(theme: TerminalTheme): Draft {
  const { ansi, ...base } = theme.colors;
  return { name: theme.name, type: theme.type, base: { ...base }, ansi: [...ansi] };
}

const isHex = (value: string): boolean => HexColorSchema.safeParse(value).success;

/** The draft as a theme, with every invalid color replaced by the original (preview only). */
function previewTheme(original: TerminalTheme, draft: Draft): TerminalTheme {
  const base = { ...original.colors };
  for (const { key } of BASE_COLORS) if (isHex(draft.base[key])) base[key] = draft.base[key];
  return {
    ...original,
    name: draft.name,
    type: draft.type,
    colors: { ...base, ansi: draft.ansi.map((color, i) => (isHex(color) ? color : (original.colors.ansi[i] ?? color))) },
  };
}

function ColorField({
  label,
  value,
  onChange,
  testId,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  testId: string;
}) {
  const valid = isHex(value);
  // <input type="color"> only knows #rrggbb: an alpha suffix is kept as is.
  const alpha = valid && value.length === 9 ? value.slice(7) : '';
  return (
    <label className="flex min-w-0 items-center gap-1.5" data-testid={testId}>
      <input
        type="color"
        aria-label={`${label} color picker`}
        value={valid ? value.slice(0, 7).toLowerCase() : '#000000'}
        onChange={(event) => onChange(`${event.target.value.toUpperCase()}${alpha}`)}
        className="h-6 w-7 shrink-0 cursor-pointer rounded-sm border border-border bg-transparent p-0"
      />
      <span className="w-24 shrink-0 truncate text-xs text-muted-foreground">{label}</span>
      <Input
        aria-label={`${label} HEX value`}
        aria-invalid={valid ? undefined : true}
        data-testid={`${testId}-hex`}
        value={value}
        maxLength={9}
        onChange={(event) => onChange(event.target.value.trim())}
        className="h-6 font-mono text-xs"
      />
    </label>
  );
}

/**
 * Settings lot 2: theme editor. `create` saves a new custom theme (unique id
 * from the name, `replace: false`); `edit` replaces the same custom theme
 * explicitly (`replace: true`). Built-in themes are never edited: they are
 * duplicated first. Cancel leaves everything unchanged. Mount it with a new
 * `key` per opening: the draft is initialised once from `target`.
 */
export function ThemeEditorDialog({
  target,
  appearance,
  onClose,
}: {
  target: ThemeEditorTarget | null;
  /** Typography / cursor of the preview (the edited scope's effective appearance). */
  appearance: TerminalAppearance;
  onClose: () => void;
}) {
  const saveTheme = useAppearanceStore((s) => s.saveTheme);
  const customThemes = useAppearanceStore((s) => s.state.customThemes);
  const original = target ? (target.mode === 'create' ? target.draft : target.theme) : null;
  const [draft, setDraft] = useState<Draft | null>(original ? toDraft(original) : null);
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  if (!target || !original || !draft) return null;

  const setBase = (key: ColorKey, value: string): void => setDraft({ ...draft, base: { ...draft.base, [key]: value } });
  const setAnsi = (index: number, value: string): void =>
    setDraft({ ...draft, ansi: draft.ansi.map((color, i) => (i === index ? value : color)) });

  const save = async (): Promise<void> => {
    const nameResult = ThemeNameSchema.safeParse(draft.name);
    const problems: string[] = [];
    if (!nameResult.success) problems.push('Name: enter 1 to 64 characters.');
    for (const { key, label } of BASE_COLORS) if (!isHex(draft.base[key])) problems.push(`${label}: expected #RRGGBB or #RRGGBBAA.`);
    draft.ansi.forEach((color, i) => {
      if (!isHex(color)) problems.push(`${ANSI_LABELS[i]}: expected #RRGGBB or #RRGGBBAA.`);
    });
    if (problems.length > 0 || !nameResult.success) {
      setErrors(problems);
      return;
    }
    const id =
      target.mode === 'edit'
        ? target.theme.id
        : uniqueThemeId(slugifyThemeName(nameResult.data), takenThemeIds(customThemes));
    const parsed = TerminalThemeSchema.safeParse({
      id,
      name: nameResult.data,
      type: draft.type,
      version: 1,
      colors: { ...draft.base, ansi: draft.ansi },
    });
    if (!parsed.success) {
      setErrors(parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`));
      return;
    }
    setSaving(true);
    try {
      const result = await saveTheme({ theme: parsed.data, replace: target.mode === 'edit' });
      if (!result.ok) {
        setErrors([`${result.error.code}: ${result.error.message}`]);
        return;
      }
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent data-testid="theme-editor-dialog" className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{target.mode === 'edit' ? `Edit “${original.name}”` : 'New custom theme'}</DialogTitle>
          <DialogDescription>
            {target.mode === 'edit'
              ? 'Changes apply to every terminal using this theme once saved.'
              : 'A copy: the original theme is not changed.'}
          </DialogDescription>
        </DialogHeader>

        <div className="grid max-h-[60vh] grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-4 overflow-y-auto pr-1">
          <div className="space-y-3">
            <div className="grid grid-cols-[minmax(0,1fr)_110px] gap-2">
              <label className="space-y-1">
                <span className="text-xs text-muted-foreground">Name</span>
                <Input
                  data-testid="theme-editor-name"
                  value={draft.name}
                  maxLength={64}
                  onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                />
              </label>
              <label className="space-y-1">
                <span className="text-xs text-muted-foreground">Type</span>
                <NativeSelect
                  data-testid="theme-editor-type"
                  value={draft.type}
                  onChange={(event) => setDraft({ ...draft, type: event.target.value === 'light' ? 'light' : 'dark' })}
                >
                  <option value="dark">Dark</option>
                  <option value="light">Light</option>
                </NativeSelect>
              </label>
            </div>
            <div className="space-y-1.5">
              {BASE_COLORS.map(({ key, label }) => (
                <ColorField
                  key={key}
                  label={label}
                  value={draft.base[key]}
                  onChange={(value) => setBase(key, value)}
                  testId={`theme-editor-color-${key}`}
                />
              ))}
            </div>
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-muted-foreground">ANSI colors</p>
              {draft.ansi.map((color, index) => (
                <ColorField
                  key={index}
                  label={ANSI_LABELS[index] ?? `Color ${index}`}
                  value={color}
                  onChange={(value) => setAnsi(index, value)}
                  testId={`theme-editor-color-ansi-${index}`}
                />
              ))}
            </div>
          </div>
          <div className="space-y-2">
            <p className="text-xs font-medium text-muted-foreground">Preview</p>
            <TerminalPreview
              appearance={appearance}
              theme={previewTheme(original, draft)}
              testId="theme-editor-preview"
            />
          </div>
        </div>

        {errors.length > 0 ? (
          <ul data-testid="theme-editor-errors" className="space-y-0.5 text-sm text-destructive select-text">
            {errors.slice(0, 6).map((error) => (
              <li key={error}>{error}</li>
            ))}
          </ul>
        ) : null}

        <DialogFooter className="justify-between">
          <Button
            variant="ghost"
            size="sm"
            data-testid="theme-editor-restore"
            onClick={() => {
              setDraft(toDraft(original));
              setErrors([]);
            }}
          >
            <RotateCcw />
            Restore original
          </Button>
          <div className="flex gap-2">
            <Button variant="outline" onClick={onClose} data-testid="theme-editor-cancel">
              Cancel
            </Button>
            <Button onClick={() => void save()} disabled={saving} data-testid="theme-editor-save">
              {saving ? 'Saving…' : 'Save theme'}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
