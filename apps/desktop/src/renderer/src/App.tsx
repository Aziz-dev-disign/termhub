import { useEffect } from 'react';

import { AppShell } from '@renderer/components/layout/AppShell';
import { useGlobalShortcuts } from '@renderer/hooks/use-global-shortcuts';
import { useProjectsStore } from '@renderer/stores/projects-store';
import { useSystemStore } from '@renderer/stores/system-store';
import { useTerminalStore } from '@renderer/stores/terminal-store';

export function App() {
  useEffect(() => {
    void useSystemStore.getState().load();
    void useProjectsStore.getState().init();
    return useTerminalStore.getState().init();
  }, []);
  useGlobalShortcuts();

  return <AppShell />;
}
