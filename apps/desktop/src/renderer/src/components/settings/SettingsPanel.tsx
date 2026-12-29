import { hint } from '@renderer/lib/key-hint';
import type { ComponentType, ReactNode } from 'react';
import { Activity, Bot, Keyboard, LayoutPanelLeft, Palette, Settings2, SquareTerminal, X } from 'lucide-react';

import { IconButton } from '@renderer/components/ui/icon-button';
import { Kbd } from '@renderer/components/ui/kbd';
import { ScrollArea } from '@renderer/components/ui/scroll-area';
import { TerminalArtSettings } from '@renderer/components/settings/TerminalArtSettings';
import { ApplicationAppearanceSettings } from '@renderer/components/settings/appearance/ApplicationAppearanceSettings';
import { TerminalAppearanceSettings } from '@renderer/components/settings/appearance/TerminalAppearanceSettings';
import { UpdatesSection } from '@renderer/components/updates/UpdatesSection';
import { settingsSectionInfo, settingsSections, type SettingsSectionId } from '@renderer/lib/settings-sections';
import { cn } from '@renderer/lib/utils';
import { useMessages } from '@renderer/stores/language-store';
import { useUiStore } from '@renderer/stores/ui-store';

import { AgentsSection } from './AgentsSection';
import { TerminalDefaultsPanel, WindowAndQuitPanel, WorkspaceDefaultsPanel } from './CurrentBehavior';
import { DiagnosticsSection } from './DiagnosticsSection';
import { OS } from '@renderer/lib/platform';
import { WslDistroSettings } from './WslDistroSettings';
import { ConfirmationSettings, LanguageSettings, StartupSettings } from './GeneralSettings';
import { ShortcutsSection } from './ShortcutsSection';
import { TerminalBehaviorSettings } from './TerminalBehaviorSettings';
import { WorkspaceSessionsSettings } from './WorkspaceSettings';

const SECTION_ICONS: Record<SettingsSectionId, ComponentType<{ className?: string }>> = {
  general: Settings2,
  appearance: Palette,
  terminal: SquareTerminal,
  agents: Bot,
  workspace: LayoutPanelLeft,
  shortcuts: Keyboard,
  diagnostics: Activity,
};

function sectionContent(id: SettingsSectionId): ReactNode {
  switch (id) {
    case 'general':
      return (
        <>
          <LanguageSettings />
          <StartupSettings />
          {OS === 'windows' ? <WslDistroSettings /> : null}
          <ConfirmationSettings />
          <WindowAndQuitPanel />
          <UpdatesSection />
        </>
      );
    case 'appearance':
      return (
        <>
          <ApplicationAppearanceSettings />
          <TerminalAppearanceSettings />
          <TerminalArtSettings />
        </>
      );
    case 'terminal':
      return (
        <>
          <TerminalBehaviorSettings />
          <TerminalDefaultsPanel />
        </>
      );
    case 'agents':
      return <AgentsSection />;
    case 'workspace':
      return (
        <>
          <WorkspaceSessionsSettings />
          <WorkspaceDefaultsPanel />
        </>
      );
    case 'shortcuts':
      return <ShortcutsSection />;
    case 'diagnostics':
      return <DiagnosticsSection />;
  }
}

/** Settings view: seven sections (TERMHUB_SETTINGS_PREFERENCES.md §1) with a section list on the left. */
export function SettingsPanel() {
  const navigate = useUiStore((s) => s.navigate);
  const section = useUiStore((s) => s.settingsSection);
  const setSection = useUiStore((s) => s.setSettingsSection);
  const m = useMessages();
  const t = m.settings.panel;
  const info = settingsSectionInfo(m.settings.sections, section);

  return (
    <section data-testid="view-settings" aria-label={t.title} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="app-drag flex h-titlebar shrink-0 items-center gap-2 border-b border-border-subtle pr-2.5 pl-4">
        <h1 className="flex-1 text-base font-semibold tracking-tight">{t.title}</h1>
        <IconButton label={t.close} onClick={() => navigate('workspace')}>
          <X />
        </IconButton>
      </header>

      <div className="flex min-h-0 flex-1">
        <nav
          aria-label={t.nav}
          data-testid="settings-nav"
          className="flex w-[200px] shrink-0 flex-col gap-0.5 border-r border-border-subtle p-2"
        >
          {settingsSections(m.settings.sections).map((item) => {
            const Icon = SECTION_ICONS[item.id];
            const active = item.id === section;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`settings-nav-${item.id}`}
                aria-current={active ? 'page' : undefined}
                onClick={() => setSection(item.id)}
                className={cn(
                  'flex h-7 items-center gap-2 rounded-md px-2 text-left text-sm outline-none transition-colors',
                  'focus-visible:ring-2 focus-visible:ring-ring/40',
                  active
                    ? 'bg-primary/15 font-medium text-foreground'
                    : 'text-muted-foreground hover:bg-surface-3 hover:text-foreground',
                )}
              >
                <Icon className={cn('size-3.5 shrink-0', active && 'text-primary')} />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
          <p className="mt-auto flex flex-wrap items-center gap-1 px-2 pb-1 text-xs text-subtle-foreground">
            <Kbd>{hint('⌘,')}</Kbd> {t.opens} · <Kbd>{m.shortcuts.keyNames.Esc}</Kbd> {t.closes}
          </p>
        </nav>

        <ScrollArea key={section} className="min-w-0 flex-1">
          <div
            data-testid="settings-section"
            data-section={section}
            className="mx-auto w-full max-w-[720px] space-y-4 px-6 py-6"
          >
            <div>
              <h2 className="text-lg font-semibold tracking-tight">{info.label}</h2>
              <p className="mt-0.5 text-sm text-muted-foreground">{info.description}</p>
            </div>
            {sectionContent(section)}
          </div>
        </ScrollArea>
      </div>
    </section>
  );
}
