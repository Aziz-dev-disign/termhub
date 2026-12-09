import { useEffect } from 'react';

import { AppShell } from '@renderer/components/layout/AppShell';
import { useGlobalShortcuts } from '@renderer/hooks/use-global-shortcuts';
import { useAppearanceStore } from '@renderer/stores/appearance-store';
import { useGeneralStore } from '@renderer/stores/general-store';
import { useLanguageStore } from '@renderer/stores/language-store';
import { useProjectsStore } from '@renderer/stores/projects-store';
import { useSessionsStore } from '@renderer/stores/sessions-store';
import { useSystemStore } from '@renderer/stores/system-store';
import { useTerminalStore } from '@renderer/stores/terminal-store';
import { useUiAppearanceStore } from '@renderer/stores/ui-appearance-store';
import { useWorkspacePreferencesStore } from '@renderer/stores/workspace-preferences-store';
import { useWorkspaceStore } from '@renderer/stores/workspace-store';

export function App() {
  useEffect(() => {
    // Settings lot 4: reconcile the application appearance applied at startup
    // (main.tsx, from the cache) with Main, and follow its changes.
    const stopUiAppearance = useUiAppearanceStore.getState().init();
    // Settings lot 6: interface language (cached one applied in main.tsx).
    const stopLanguage = useLanguageStore.getState().init();
    // Settings lot 2: terminal appearance, first so that it is usually known
    // before the first terminal is created (defaults until loaded, or
    // without a database; later changes apply live).
    const stopAppearance = useAppearanceStore.getState().init();
    // Settings lot 3: General preferences, before the workspace and the
    // project selection are restored (both wait for this first load).
    const stopGeneral = useGeneralStore.getState().init();
    // Settings lot 5: workspace & agent preferences (open sessions in, live
    // tabs, default / enabled agents). Defaults until loaded; changes apply live.
    const stopWorkspacePreferences = useWorkspacePreferencesStore.getState().init();
    void useSystemStore.getState().load();
    void useProjectsStore.getState().init();
    const stopTerminal = useTerminalStore.getState().init();
    const stopSessions = useSessionsStore.getState().init();
    const stopWorkspace = useWorkspaceStore.getState().init();
    return () => {
      stopUiAppearance();
      stopLanguage();
      stopAppearance();
      stopGeneral();
      stopWorkspacePreferences();
      stopWorkspace();
      stopSessions();
      stopTerminal();
    };
  }, []);
  useGlobalShortcuts();

  return <AppShell />;
}
