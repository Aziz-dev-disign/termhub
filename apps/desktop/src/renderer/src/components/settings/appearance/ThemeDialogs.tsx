import { useState } from 'react';
import type { AppearanceState, TerminalAppearance, TerminalTheme } from '@termhub/shared';

import { Badge } from '@renderer/components/ui/badge';
import { Button } from '@renderer/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@renderer/components/ui/dialog';
import { NativeSelect } from '@renderer/components/ui/select';
import { BUILTIN_TERMINAL_THEMES, DEFAULT_TERMINAL_THEME_ID } from '@renderer/lib/appearance-contract';
import { errorMessage } from '@renderer/lib/app-error';
import type { Messages } from '@renderer/lib/i18n/messages';
import type { ThemeFileParse } from '@renderer/lib/theme-utils';
import { useAppearanceStore } from '@renderer/stores/appearance-store';
import { useLanguage, useMessages } from '@renderer/stores/language-store';

import { TerminalPreview, ThemeSwatch } from './ThemePreview';

/** Where a theme is used: global, number of projects and sessions overriding it. */
export function themeUsage(state: AppearanceState, themeId: string): { global: boolean; projects: number; sessions: number } {
  return {
    global: state.global.themeId === themeId,
    projects: Object.values(state.projectOverrides).filter((o) => o.themeId === themeId).length,
    sessions: Object.values(state.sessionOverrides).filter((o) => o.themeId === themeId).length,
  };
}

function usageText(usage: ReturnType<typeof themeUsage>, t: Messages['settings']['themeDialogs']): string {
  const parts: string[] = [];
  if (usage.global) parts.push(t.usedByGlobal);
  if (usage.projects > 0) parts.push(t.usedByProjects(usage.projects));
  if (usage.sessions > 0) parts.push(t.usedBySessions(usage.sessions));
  return parts.length === 0 ? t.unused : t.usedBy(parts.join(', '));
}

/**
 * Deleting a custom theme asks for its replacement: every use (global,
 * projects, sessions) moves to it in one transaction (Main), so no broken
 * reference is left behind.
 */
export function DeleteThemeDialog({ theme, onClose }: { theme: TerminalTheme; onClose: () => void }) {
  const m = useMessages();
  const t = m.settings.themeDialogs;
  const language = useLanguage();
  const state = useAppearanceStore((s) => s.state);
  const deleteTheme = useAppearanceStore((s) => s.deleteTheme);
  const [replacement, setReplacement] = useState(DEFAULT_TERMINAL_THEME_ID);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const candidates = [...BUILTIN_TERMINAL_THEMES, ...state.customThemes].filter((candidate) => candidate.id !== theme.id);

  const confirm = async (): Promise<void> => {
    setBusy(true);
    try {
      const result = await deleteTheme({ themeId: theme.id, replacementThemeId: replacement });
      if (!result.ok) {
        setError(`${result.error.code}: ${errorMessage(result.error, language)}`);
        return;
      }
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent data-testid="delete-theme-dialog">
        <DialogHeader>
          <DialogTitle>{t.deleteTitle(theme.name)}</DialogTitle>
          <DialogDescription>
            {usageText(themeUsage(state, theme.id), t)} {t.deleteDescription}
          </DialogDescription>
        </DialogHeader>
        <label className="space-y-1">
          <span className="text-xs text-muted-foreground">{t.replacement}</span>
          <NativeSelect
            data-testid="delete-theme-replacement"
            value={replacement}
            onChange={(event) => setReplacement(event.target.value)}
          >
            {candidates.map((candidate) => (
              <option key={candidate.id} value={candidate.id}>
                {candidate.name}
              </option>
            ))}
          </NativeSelect>
        </label>
        {error ? <p className="text-sm text-destructive select-text">{error}</p> : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} data-testid="delete-theme-cancel">
            {m.settings.common.cancel}
          </Button>
          <Button variant="destructive" disabled={busy} onClick={() => void confirm()} data-testid="delete-theme-confirm">
            {t.deleteConfirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Preview of an imported theme file before anything is saved. A rejected
 * file only shows why; Cancel changes nothing. An id already in use is never
 * overwritten: the theme is imported under the new id shown here.
 */
export function ImportThemeDialog({
  fileName,
  parsed,
  appearance,
  onClose,
}: {
  fileName: string;
  parsed: ThemeFileParse;
  appearance: TerminalAppearance;
  onClose: () => void;
}) {
  const m = useMessages();
  const t = m.settings.themeDialogs;
  const language = useLanguage();
  const saveTheme = useAppearanceStore((s) => s.saveTheme);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const confirm = async (): Promise<void> => {
    if (!parsed.ok) return;
    setBusy(true);
    try {
      const result = await saveTheme({ theme: parsed.theme, replace: false });
      if (!result.ok) {
        setError(`${result.error.code}: ${errorMessage(result.error, language)}`);
        return;
      }
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent data-testid="import-theme-dialog" data-valid={parsed.ok ? 'true' : 'false'} className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{parsed.ok ? t.importTitle(parsed.theme.name) : t.cannotImport}</DialogTitle>
          <DialogDescription className="truncate">{fileName}</DialogDescription>
        </DialogHeader>
        {parsed.ok ? (
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <ThemeSwatch theme={parsed.theme} className="w-20 shrink-0" />
              <div className="min-w-0 text-sm">
                <p className="truncate font-medium">{parsed.theme.name}</p>
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <span className="font-mono" data-testid="import-theme-id">
                    {parsed.theme.id}
                  </span>
                  <Badge variant="secondary">{parsed.theme.type === 'light' ? m.settings.common.light : m.settings.common.dark}</Badge>
                </p>
              </div>
            </div>
            {parsed.renamedFrom ? (
              <p data-testid="import-theme-renamed" className="text-xs text-warning">
                {t.renamed(parsed.renamedFrom, parsed.theme.id)}
              </p>
            ) : null}
            <TerminalPreview appearance={appearance} theme={parsed.theme} testId="import-theme-preview" />
          </div>
        ) : (
          <ul data-testid="import-theme-errors" className="space-y-0.5 text-sm text-destructive select-text">
            {parsed.errors.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        )}
        {error ? <p className="text-sm text-destructive select-text">{error}</p> : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} data-testid="import-theme-cancel">
            {parsed.ok ? m.settings.common.cancel : m.settings.common.close}
          </Button>
          {parsed.ok ? (
            <Button disabled={busy} onClick={() => void confirm()} data-testid="import-theme-confirm">
              {t.importConfirm}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
