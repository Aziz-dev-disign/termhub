import { useEffect } from 'react';

import { AppShell } from '@renderer/components/layout/AppShell';
import { useGlobalShortcuts } from '@renderer/hooks/use-global-shortcuts';
import { useAppearanceStore } from '@renderer/stores/appearance-store';
import { useProjectsStore } from '@renderer/stores/projects-store';
import { useSessionsStore } from '@renderer/stores/sessions-store';
import { useSystemStore } from '@renderer/stores/system-store';
import { useTerminalStore } from '@renderer/stores/terminal-store';
import { useWorkspaceStore } from '@renderer/stores/workspace-store';

export function App() {
  useEffect(() => {
    // Settings lot 2: terminal appearance, first so that it is usually known
    // before the first terminal is created (defaults until loaded, or
    // without a database; later changes apply live).
    const stopAppearance = useAppearanceStore.getState().init();
    void useSystemStore.getState().load();
    void useProjectsStore.getState().init();
    const stopTerminal = useTerminalStore.getState().init();
    const stopSessions = useSessionsStore.getState().init();
    const stopWorkspace = useWorkspaceStore.getState().init();
    return () => {
      stopAppearance();
      stopWorkspace();
      stopSessions();
      stopTerminal();
    };
  }, []);
  useGlobalShortcuts();

  return <AppShell />;
}
