import { useEffect } from 'react';

import { AppShell } from '@renderer/components/layout/AppShell';
import { useGlobalShortcuts } from '@renderer/hooks/use-global-shortcuts';
import { useProjectsStore } from '@renderer/stores/projects-store';
import { useSessionsStore } from '@renderer/stores/sessions-store';
import { useSystemStore } from '@renderer/stores/system-store';
import { useTerminalStore } from '@renderer/stores/terminal-store';

export function App() {
  useEffect(() => {
    void useSystemStore.getState().load();
    void useProjectsStore.getState().init();
    const stopTerminal = useTerminalStore.getState().init();
    const stopSessions = useSessionsStore.getState().init();
    return () => {
      stopSessions();
      stopTerminal();
    };
  }, []);
  useGlobalShortcuts();

  return <AppShell />;
}
