import { useMemo, useRef, useState, type ReactNode } from 'react';
import type {
  AppearanceScope,
  TerminalAppearance,
  TerminalAppearanceKey,
  TerminalAppearanceOverrides,
  TerminalTheme,
} from '@termhub/shared';
import { Copy, Download, Ellipsis, Pencil, RotateCcw, Trash2, Upload } from 'lucide-react';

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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@renderer/components/ui/dropdown-menu';
import { Input } from '@renderer/components/ui/input';
import { Panel, PanelContent, PanelHeader } from '@renderer/components/ui/panel';
import { NativeSelect } from '@renderer/components/ui/select';
import {
  BUILTIN_TERMINAL_THEMES,
  MAX_THEME_FILE_BYTES,
  TERMINAL_FONT_SIZE_RANGE,
  TERMINAL_LETTER_SPACING_RANGE,
  isBuiltinThemeId,
  resolveTerminalTheme,
} from '@renderer/lib/appearance-contract';
import {
  choicesWith,
  isOverridden,
  scopeView,
  withOverride,
  withoutOverride,
  type ScopeTarget,
  type ScopeView,
} from '@renderer/lib/appearance-scope';
import { detectMonospaceFonts, isFontAvailable, validateFontName } from '@renderer/lib/font-detection';
import { errorMessage } from '@renderer/lib/app-error';
import type { Messages } from '@renderer/lib/i18n/messages';
import { BUNDLED_TERMINAL_FONT } from '@renderer/lib/terminal-appearance';
import { duplicateTheme, parseThemeFile, type ThemeFileParse } from '@renderer/lib/theme-utils';
import { cn } from '@renderer/lib/utils';
import { useAppearanceStore, type ActionResult } from '@renderer/stores/appearance-store';
import { useLanguage, useMessages } from '@renderer/stores/language-store';
import { useProjectsStore } from '@renderer/stores/projects-store';
import { useSessionsStore } from '@renderer/stores/sessions-store';
import { useUiStore, type AppearanceScopeSelection } from '@renderer/stores/ui-store';

import { Field, Switch } from '../settings-ui';
import { DeleteThemeDialog, ImportThemeDialog } from './ThemeDialogs';
import { ThemeEditorDialog, type ThemeEditorTarget } from './ThemeEditorDialog';
import { TerminalPreview, ThemeSwatch } from './ThemePreview';

const FONT_SIZES = Array.from(
  { length: TERMINAL_FONT_SIZE_RANGE.max - TERMINAL_FONT_SIZE_RANGE.min + 1 },
  (_, i) => TERMINAL_FONT_SIZE_RANGE.min + i,
);
const LINE_HEIGHTS = [1, 1.05, 1.1, 1.15, 1.2, 1.25, 1.3, 1.4, 1.5, 1.6, 1.8, 2];
const LETTER_SPACINGS = Array.from(
  { length: TERMINAL_LETTER_SPACING_RANGE.max - TERMINAL_LETTER_SPACING_RANGE.min + 1 },
  (_, i) => TERMINAL_LETTER_SPACING_RANGE.min + i,
);
const CUSTOM_FONT = '__custom__';

const WEIGHTS: ReadonlyArray<TerminalAppearance['fontWeight']> = ['normal', 'medium', 'bold'];
const CURSOR_STYLES: ReadonlyArray<TerminalAppearance['cursorStyle']> = ['block', 'underline', 'bar'];

type TerminalAppearanceTexts = Messages['settings']['terminalAppearance'];

function encodeScope(scope: AppearanceScopeSelection): string {
  if (scope.kind === 'project') return `project:${scope.projectId}`;
  if (scope.kind === 'session') return `session:${scope.sessionId}`;
  return 'global';
}

function decodeScope(value: string): AppearanceScopeSelection {
  if (value.startsWith('project:')) return { kind: 'project', projectId: value.slice('project:'.length) };
  if (value.startsWith('session:')) return { kind: 'session', sessionId: value.slice('session:'.length) };
  return { kind: 'global' };
}

function formatValue(
  key: TerminalAppearanceKey,
  value: TerminalAppearance,
  themes: readonly TerminalTheme[],
  t: TerminalAppearanceTexts,
): string {
  switch (key) {
    case 'themeId':
      return resolveTerminalTheme(value.themeId, themes.filter((t) => !isBuiltinThemeId(t.id))).name;
    case 'fontFamily':
      return value.fontFamily;
    case 'fontSize':
      return t.px(value.fontSize);
    case 'fontWeight':
      return t.weights[value.fontWeight];
    case 'lineHeight':
      return String(value.lineHeight);
    case 'letterSpacing':
      return t.px(value.letterSpacing);
    case 'cursorStyle':
      return t.cursorStyles[value.cursorStyle];
    case 'cursorBlink':
      return value.cursorBlink ? t.blinking : t.steady;
  }
}

/** Status line of a property in Project / Session scope: inherited value and source, or override + reset. */
function InheritanceLine({
  view,
  propertyKey,
  themes,
  onReset,
}: {
  view: ScopeView;
  propertyKey: TerminalAppearanceKey;
  themes: readonly TerminalTheme[];
  onReset: () => void;
}) {
  const t = useMessages().settings.terminalAppearance;
  if (view.scope === 'global') return null;
  const inheritedFrom = t.scopeNames[view.inherited.source[propertyKey]];
  const inheritedValue = formatValue(propertyKey, view.inherited.value, themes, t);
  if (!isOverridden(view, propertyKey)) {
    return (
      <span data-testid={`appearance-inherited-${propertyKey}`}>
        {t.inherited(inheritedFrom, inheritedValue)}
      </span>
    );
  }
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <Badge variant="default">{t.overridden[view.scope]}</Badge>
      <button
        type="button"
        data-testid={`appearance-reset-${propertyKey}`}
        onClick={onReset}
        className="text-primary underline-offset-2 outline-none hover:underline focus-visible:underline"
      >
        {t.useInherited(inheritedFrom, inheritedValue)}
      </button>
    </span>
  );
}

/**
 * Settings > Appearance > Terminal appearance (Settings lot 2): scope
 * (Global / project / session, resolved per property Session > Project >
 * Global), theme, typography and cursor, with a static preview. Every change
 * is saved at once and applied live to the open terminals (xterm options
 * only: processes, tmux sessions, buffers and scrollback are untouched).
 */
export function TerminalAppearanceSettings() {
  const m = useMessages();
  const t = m.settings.terminalAppearance;
  const language = useLanguage();
  const state = useAppearanceStore((s) => s.state);
  const loaded = useAppearanceStore((s) => s.loaded);
  const loadError = useAppearanceStore((s) => s.error);
  const setGlobal = useAppearanceStore((s) => s.setGlobal);
  const setProject = useAppearanceStore((s) => s.setProject);
  const setSession = useAppearanceStore((s) => s.setSession);
  const exportTheme = useAppearanceStore((s) => s.exportTheme);
  const selection = useUiStore((s) => s.appearanceScope);
  const setSelection = useUiStore((s) => s.setAppearanceScope);
  const projects = useProjectsStore((s) => s.projects);
  const sessions = useSessionsStore((s) => s.sessions);

  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editor, setEditor] = useState<{ key: number; target: ThemeEditorTarget } | null>(null);
  const [deleting, setDeleting] = useState<TerminalTheme | null>(null);
  const [importing, setImporting] = useState<{ fileName: string; parsed: ThemeFileParse } | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [customFont, setCustomFont] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const editorKey = useRef(0);

  // A scope whose project / session no longer exists falls back to Global.
  const target: ScopeTarget = useMemo(() => {
    if (selection.kind === 'project' && projects.some((p) => p.id === selection.projectId)) {
      return { kind: 'project', projectId: selection.projectId };
    }
    if (selection.kind === 'session') {
      const session = sessions.find((s) => s.id === selection.sessionId);
      if (session) return { kind: 'session', sessionId: session.id, projectId: session.projectId };
    }
    return { kind: 'global' };
  }, [selection, projects, sessions]);
  const view = useMemo(() => scopeView(state, target), [state, target]);
  const allThemes = useMemo(() => [...BUILTIN_TERMINAL_THEMES, ...state.customThemes], [state.customThemes]);
  const effectiveTheme = resolveTerminalTheme(view.effective.value.themeId, state.customThemes);
  const fonts = useMemo(() => detectMonospaceFonts(), []);

  const report = (result: ActionResult<unknown>): boolean => {
    if (result.ok) {
      setActionError(null);
      return true;
    }
    setActionError(`${result.error.code}: ${errorMessage(result.error, language)}`);
    return false;
  };

  /** Replaces this scope's overrides with the result of `next` applied to the LATEST stored ones. */
  const writeOverrides = async (
    next: (current: TerminalAppearanceOverrides) => TerminalAppearanceOverrides,
  ): Promise<void> => {
    const latest = useAppearanceStore.getState().state;
    if (target.kind === 'project') {
      const current = latest.projectOverrides[target.projectId] ?? {};
      report(await setProject({ projectId: target.projectId, overrides: next(current) }));
    } else if (target.kind === 'session') {
      const current = latest.sessionOverrides[target.sessionId] ?? {};
      report(await setSession({ sessionId: target.sessionId, overrides: next(current) }));
    }
  };

  const setValue = <K extends TerminalAppearanceKey>(key: K, value: TerminalAppearance[K]): void => {
    setNotice(null);
    if (target.kind === 'global') {
      void setGlobal({ [key]: value } as TerminalAppearanceOverrides).then(report);
      return;
    }
    void writeOverrides((current) => withOverride(current, key, value));
  };
  const resetValue = (key: TerminalAppearanceKey): void => void writeOverrides((current) => withoutOverride(current, key));

  const field = (key: TerminalAppearanceKey, label: string, control: ReactNode, extraHint?: ReactNode) => (
    <Field
      label={label}
      testId={`appearance-field-${key}`}
      hint={
        view.scope === 'global' && !extraHint ? undefined : (
          <span className="flex flex-col gap-0.5">
            {extraHint}
            <InheritanceLine view={view} propertyKey={key} themes={allThemes} onReset={() => resetValue(key)} />
          </span>
        )
      }
    >
      <div data-source={view.effective.source[key]} data-testid={`appearance-control-${key}`}>
        {control}
      </div>
    </Field>
  );

  const value = view.effective.value;
  const fontKnown = fonts.some((f) => f.available && f.family === value.fontFamily);
  const fontDetected = isFontAvailable(value.fontFamily);
  const overrideCount = view.overrides ? Object.keys(view.overrides).length : 0;

  const onImportFile = async (file: File): Promise<void> => {
    setNotice(null);
    if (file.size > MAX_THEME_FILE_BYTES) {
      setImporting({ fileName: file.name, parsed: parseThemeFile('', file.size, state.customThemes, m.settings.themeFile) });
      return;
    }
    let text: string;
    try {
      text = await file.text();
    } catch {
      setImporting({ fileName: file.name, parsed: { ok: false, errors: [t.fileUnreadable] } });
      return;
    }
    setImporting({ fileName: file.name, parsed: parseThemeFile(text, file.size, state.customThemes, m.settings.themeFile) });
  };

  const onExport = async (theme: TerminalTheme): Promise<void> => {
    const result = await exportTheme(theme.id);
    if (!report(result) || !result.ok) return;
    setNotice(result.data.saved ? t.exported(theme.name, result.data.fileName) : null);
  };

  const openEditor = (target: ThemeEditorTarget): void => {
    editorKey.current += 1;
    setEditor({ key: editorKey.current, target });
  };

  return (
    <Panel data-testid="terminal-appearance-panel" data-scope={view.scope}>
      <PanelHeader
        title={t.title}
        description={t.description}
      />
      <PanelContent className="space-y-3">
        {loadError && !loaded ? (
          <p data-testid="appearance-load-error" className="text-sm text-destructive select-text">
            {t.unavailable} (<span className="font-mono text-2xs">{loadError.code}</span>):{' '}
            {errorMessage(loadError, language)} {t.usesDefault}
          </p>
        ) : null}

        <Field
          label={t.scope}
          hint={
            view.scope === 'global'
              ? t.scopeHintGlobal
              : view.scope === 'project'
                ? t.scopeHintProject
                : t.scopeHintSession
          }
        >
          <div className="flex items-center gap-2">
            <NativeSelect
              data-testid="appearance-scope-select"
              aria-label={t.scopeControl}
              value={encodeScope(
                target.kind === 'global'
                  ? { kind: 'global' }
                  : target.kind === 'project'
                    ? { kind: 'project', projectId: target.projectId }
                    : { kind: 'session', sessionId: target.sessionId },
              )}
              onChange={(event) => {
                setNotice(null);
                setActionError(null);
                setSelection(decodeScope(event.target.value));
              }}
            >
              <option value="global">{t.scopeNames.global}</option>
              {projects.length > 0 ? (
                <optgroup label={t.projects}>
                  {projects.map((project) => (
                    <option key={project.id} value={`project:${project.id}`}>
                      {project.name}
                    </option>
                  ))}
                </optgroup>
              ) : null}
              {sessions.length > 0 ? (
                <optgroup label={t.sessions}>
                  {sessions.map((session) => {
                    const project = projects.find((p) => p.id === session.projectId);
                    return (
                      <option key={session.id} value={`session:${session.id}`}>
                        {project ? `${project.name} / ${session.name}` : session.name}
                      </option>
                    );
                  })}
                </optgroup>
              ) : null}
            </NativeSelect>
            {view.scope !== 'global' ? (
              <Button
                variant="outline"
                size="sm"
                data-testid="appearance-reset-all"
                disabled={overrideCount === 0}
                onClick={() => setConfirmReset(true)}
              >
                <RotateCcw />
                {t.resetAll}
              </Button>
            ) : null}
          </div>
        </Field>

        <div data-testid={`appearance-field-themeId`}>
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <p className="text-sm text-muted-foreground">{t.theme}</p>
            <div className="flex items-center gap-1.5">
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,application/json"
                hidden
                data-testid="theme-import-input"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (file) void onImportFile(file);
                }}
              />
              <Button
                variant="outline"
                size="sm"
                data-testid="theme-import-btn"
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload />
                {t.import}
              </Button>
            </div>
          </div>
          <div
            role="radiogroup"
            aria-label={t.themeControl}
            data-testid="theme-grid"
            className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-2"
          >
            {allThemes.map((theme) => {
              const selected = theme.id === effectiveTheme.id;
              const builtin = isBuiltinThemeId(theme.id);
              return (
                <div
                  key={theme.id}
                  data-testid="theme-card"
                  data-theme-id={theme.id}
                  data-selected={selected ? 'true' : 'false'}
                  className={cn(
                    'group relative rounded-md border p-1.5 transition-colors',
                    selected ? 'border-primary bg-primary/10' : 'border-border bg-surface hover:bg-surface-3',
                  )}
                >
                  <button
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    data-testid="theme-card-select"
                    onClick={() => setValue('themeId', theme.id)}
                    className="block w-full rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                  >
                    <ThemeSwatch theme={theme} />
                    <span className="mt-1 flex items-center gap-1 pr-5">
                      <span className="truncate text-xs font-medium">{theme.name}</span>
                    </span>
                    <span className="text-2xs text-subtle-foreground">{builtin ? t.builtin : t.custom}</span>
                  </button>
                  <ThemeCardMenu
                    theme={theme}
                    builtin={builtin}
                    onDuplicate={() => openEditor({ mode: 'create', draft: duplicateTheme(theme, state.customThemes) })}
                    onEdit={() => openEditor({ mode: 'edit', theme })}
                    onExport={() => void onExport(theme)}
                    onDelete={() => setDeleting(theme)}
                  />
                </div>
              );
            })}
          </div>
          <div className="mt-1 text-xs text-subtle-foreground" data-testid="appearance-control-themeId" data-source={view.effective.source.themeId}>
            {view.scope === 'global' ? (
              t.builtinHint
            ) : (
              <InheritanceLine view={view} propertyKey="themeId" themes={allThemes} onReset={() => resetValue('themeId')} />
            )}
          </div>
        </div>

        <div>
          {field(
            'fontFamily',
            t.font,
            <div className="space-y-1.5">
              <NativeSelect
                data-testid="appearance-font-select"
                aria-label={t.font}
                value={customFont !== null ? CUSTOM_FONT : value.fontFamily}
                onChange={(event) => {
                  if (event.target.value === CUSTOM_FONT) {
                    setCustomFont(fontKnown ? '' : value.fontFamily);
                    return;
                  }
                  setCustomFont(null);
                  setValue('fontFamily', event.target.value);
                }}
              >
                {fonts
                  .filter((f) => f.available)
                  .map((f) => (
                    <option key={f.family} value={f.family}>
                      {f.family === BUNDLED_TERMINAL_FONT ? t.bundled(f.family) : f.family}
                    </option>
                  ))}
                {!fontKnown ? <option value={value.fontFamily}>{t.customFont(value.fontFamily)}</option> : null}
                <option value={CUSTOM_FONT}>{t.otherFont}</option>
              </NativeSelect>
              {customFont !== null ? (
                <CustomFontEntry
                  initial={customFont}
                  onCancel={() => setCustomFont(null)}
                  onApply={(family) => {
                    setCustomFont(null);
                    setValue('fontFamily', family);
                  }}
                />
              ) : null}
            </div>,
            !fontDetected ? (
              <span data-testid="appearance-font-status" className="text-warning">
                {t.fontNotDetected(value.fontFamily, BUNDLED_TERMINAL_FONT)}
              </span>
            ) : undefined,
          )}
          {field(
            'fontSize',
            t.fontSize,
            <NativeSelect
              data-testid="appearance-font-size"
              aria-label={t.fontSize}
              value={String(value.fontSize)}
              onChange={(event) => setValue('fontSize', Number(event.target.value))}
            >
              {choicesWith(FONT_SIZES, value.fontSize).map((size) => (
                <option key={size} value={size}>
                  {t.px(size)}
                </option>
              ))}
            </NativeSelect>,
          )}
          {field(
            'fontWeight',
            t.fontWeight,
            <NativeSelect
              data-testid="appearance-font-weight"
              aria-label={t.fontWeight}
              value={value.fontWeight}
              onChange={(event) => setValue('fontWeight', event.target.value as TerminalAppearance['fontWeight'])}
            >
              {WEIGHTS.map((weight) => (
                <option key={weight} value={weight}>
                  {t.weights[weight]}
                </option>
              ))}
            </NativeSelect>,
          )}
          {field(
            'lineHeight',
            t.lineHeight,
            <NativeSelect
              data-testid="appearance-line-height"
              aria-label={t.lineHeight}
              value={String(value.lineHeight)}
              onChange={(event) => setValue('lineHeight', Number(event.target.value))}
            >
              {choicesWith(LINE_HEIGHTS, value.lineHeight).map((height) => (
                <option key={height} value={height}>
                  {height}
                </option>
              ))}
            </NativeSelect>,
          )}
          {field(
            'letterSpacing',
            t.letterSpacing,
            <NativeSelect
              data-testid="appearance-letter-spacing"
              aria-label={t.letterSpacing}
              value={String(value.letterSpacing)}
              onChange={(event) => setValue('letterSpacing', Number(event.target.value))}
            >
              {choicesWith(LETTER_SPACINGS, value.letterSpacing).map((spacing) => (
                <option key={spacing} value={spacing}>
                  {t.px(spacing)}
                </option>
              ))}
            </NativeSelect>,
          )}
          {field(
            'cursorStyle',
            t.cursor,
            <NativeSelect
              data-testid="appearance-cursor-style"
              aria-label={t.cursorControl}
              value={value.cursorStyle}
              onChange={(event) => setValue('cursorStyle', event.target.value as TerminalAppearance['cursorStyle'])}
            >
              {CURSOR_STYLES.map((style) => (
                <option key={style} value={style}>
                  {t.cursorStyles[style]}
                </option>
              ))}
            </NativeSelect>,
          )}
          {field(
            'cursorBlink',
            t.cursorBlinking,
            <Switch
              checked={value.cursorBlink}
              onChange={(checked) => setValue('cursorBlink', checked)}
              label={t.cursorBlinking}
              testId="appearance-cursor-blink"
            />,
          )}
        </div>

        <div>
          <p className="mb-1.5 text-sm text-muted-foreground">{m.settings.common.preview}</p>
          <TerminalPreview appearance={value} theme={effectiveTheme} />
        </div>

        {notice ? (
          <p data-testid="appearance-notice" className="text-sm text-success select-text">
            {notice}
          </p>
        ) : null}
        {actionError ? (
          <p data-testid="appearance-action-error" className="text-sm text-destructive select-text">
            {actionError}
          </p>
        ) : null}
      </PanelContent>

      {editor ? (
        <ThemeEditorDialog
          key={editor.key}
          target={editor.target}
          appearance={value}
          onClose={() => setEditor(null)}
        />
      ) : null}
      {deleting ? <DeleteThemeDialog theme={deleting} onClose={() => setDeleting(null)} /> : null}
      {importing ? (
        <ImportThemeDialog
          fileName={importing.fileName}
          parsed={importing.parsed}
          appearance={value}
          onClose={() => setImporting(null)}
        />
      ) : null}
      {confirmReset ? (
        <ResetOverridesDialog
          scope={view.scope}
          count={overrideCount}
          onCancel={() => setConfirmReset(false)}
          onConfirm={() => {
            setConfirmReset(false);
            void writeOverrides(() => ({}));
          }}
        />
      ) : null}
    </Panel>
  );
}

/**
 * Actions of a theme card. A dialog is opened once the menu has finished
 * closing (same pattern as SessionMenu): the menu's focus restore must not
 * run against the dialog's focus trap.
 */
function ThemeCardMenu({
  theme,
  builtin,
  onDuplicate,
  onEdit,
  onExport,
  onDelete,
}: {
  theme: TerminalTheme;
  builtin: boolean;
  onDuplicate: () => void;
  onEdit: () => void;
  onExport: () => void;
  onDelete: () => void;
}) {
  const t = useMessages().settings.terminalAppearance;
  const pending = useRef<(() => void) | null>(null);
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`${theme.name} actions`}
          data-testid="theme-card-menu"
          className="absolute right-1 bottom-1 inline-flex size-5 items-center justify-center rounded-sm text-muted-foreground outline-none hover:bg-surface-3 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 [&_svg]:size-3.5"
        >
          <Ellipsis />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        aria-label={`${theme.name} actions`}
        onCloseAutoFocus={(event) => {
          const action = pending.current;
          if (!action) return;
          pending.current = null;
          event.preventDefault();
          action();
        }}
      >
        <DropdownMenuItem data-testid="theme-action-duplicate" onSelect={() => (pending.current = onDuplicate)}>
          <Copy />
          {t.duplicate}
        </DropdownMenuItem>
        {!builtin ? (
          <DropdownMenuItem data-testid="theme-action-edit" onSelect={() => (pending.current = onEdit)}>
            <Pencil />
            {t.edit}
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem data-testid="theme-action-export" onSelect={onExport}>
          <Download />
          {t.export}
        </DropdownMenuItem>
        {!builtin ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              data-testid="theme-action-delete"
              onSelect={() => (pending.current = onDelete)}
            >
              <Trash2 />
              {t.delete}
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function CustomFontEntry({
  initial,
  onApply,
  onCancel,
}: {
  initial: string;
  onApply: (family: string) => void;
  onCancel: () => void;
}) {
  const m = useMessages();
  const t = m.settings.terminalAppearance;
  const [text, setText] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const apply = (): void => {
    const result = validateFontName(text, t.fontNameInvalid);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    onApply(result.family);
  };
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1.5">
        <Input
          data-testid="appearance-font-custom-input"
          aria-label={t.fontName}
          placeholder={t.fontNamePlaceholder}
          value={text}
          maxLength={64}
          aria-invalid={error ? true : undefined}
          autoFocus
          onChange={(event) => {
            setText(event.target.value);
            setError(null);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') apply();
            if (event.key === 'Escape') {
              event.stopPropagation();
              onCancel();
            }
          }}
        />
        <Button size="sm" data-testid="appearance-font-custom-apply" onClick={apply}>
          {m.settings.common.apply}
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          {m.settings.common.cancel}
        </Button>
      </div>
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
    </div>
  );
}

function ResetOverridesDialog({
  scope,
  count,
  onCancel,
  onConfirm,
}: {
  scope: AppearanceScope;
  count: number;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const m = useMessages();
  const t = m.settings.terminalAppearance;
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onCancel())}>
      <DialogContent data-testid="reset-overrides-dialog">
        <DialogHeader>
          <DialogTitle>{t.resetTitle[scope]}</DialogTitle>
          <DialogDescription>
            {t.resetCount(count)}
            {scope === 'session' ? t.resetSourceSession : t.resetSourceProject}
            {t.resetKeepRunning}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel} data-testid="reset-overrides-cancel">
            {m.settings.common.cancel}
          </Button>
          <Button onClick={onConfirm} data-testid="reset-overrides-confirm">
            {t.resetConfirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
