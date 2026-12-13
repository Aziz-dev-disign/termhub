import { useEffect } from 'react';

import { AgentsView } from '@renderer/components/agents/AgentsView';
import { ChangesView } from '@renderer/components/changes/ChangesView';
import { HomeView } from '@renderer/components/home/HomeView';
import { ImportDevDataDialog } from '@renderer/components/onboarding/ImportDevDataDialog';
import { TmuxFoundNotice, TmuxMissingScreen } from '@renderer/components/onboarding/TmuxMissingScreen';
import { ProjectDialogs } from '@renderer/components/projects/ProjectDialogs';
import { ProjectView } from '@renderer/components/projects/ProjectView';
import { DatabaseNotice } from '@renderer/components/recovery/DatabaseNotice';
import { RecoveryPanel } from '@renderer/components/recovery/RecoveryPanel';
import { UnreadableRecordsDialog } from '@renderer/components/recovery/UnreadableRecordsDialog';
import { CommandPalette } from '@renderer/components/search/CommandPalette';
import { SessionDialogs } from '@renderer/components/sessions/SessionDialogs';
import { SettingsPanel } from '@renderer/components/settings/SettingsPanel';
import { UpdateNoticeDialog } from '@renderer/components/updates/UpdateNotice';
import { WorkspaceView } from '@renderer/components/workspace/WorkspaceView';
import { useOnboardingStore } from '@renderer/stores/onboarding-store';
import { useRecoveryStore } from '@renderer/stores/recovery-store';
import { useUiStore } from '@renderer/stores/ui-store';
import { useUnreadableRecordsStore } from '@renderer/stores/unreadable-records-store';
import { useUpdatesStore } from '@renderer/stores/updates-store';

import { ErrorBanner } from './ErrorBanner';
import { Sidebar } from './Sidebar';
import { StatusBar } from './StatusBar';

/** Window layout: sidebar | main view, with the status bar underneath. */
export function AppShell() {
  const view = useUiStore((s) => s.view);
  // Phase 8: opens the interrupted-sessions panel once per launch if needed.
  useEffect(() => useRecoveryStore.getState().init(), []);
  // Phase 8 (review fix): unreadable sessions AND projects, listed on startup and on sessions:changed.
  useEffect(() => useUnreadableRecordsStore.getState().init(), []);
  // Phase 10: one-time offer to import the development build's data.
  useEffect(() => useOnboardingStore.getState().init(), []);
  // Post-MVP: "new version available" status (Main checks; pushed on change).
  useEffect(() => useUpdatesStore.getState().init(), []);
  return (
    <div className="flex h-full flex-col">
      <div className="flex min-h-0 flex-1">
        <Sidebar />
        <main className="relative flex min-w-0 flex-1 flex-col bg-background">
          {/* Always mounted: hiding keeps the attached xterm and its scrollback. */}
          <WorkspaceView visible={view === 'workspace'} />
          <HomeView visible={view === 'home'} />
          {view === 'project' ? <ProjectView /> : null}
          {view === 'settings' ? <SettingsPanel /> : null}
          {/* Mounted only while shown: its refresh policy runs only while visible. */}
          {view === 'changes' ? <ChangesView /> : null}
          {/* Mounted only while shown: Main watches the skill locations only while it is visible. */}
          {view === 'agents' ? <AgentsView /> : null}
          {/* Phase 10: covers the workspace / project view while tmux is missing (Settings stays reachable). */}
          <TmuxMissingScreen />
          <TmuxFoundNotice />
          <ErrorBanner />
          <RecoveryPanel />
          <DatabaseNotice />
        </main>
      </div>
      <StatusBar />
      <ProjectDialogs />
      <SessionDialogs />
      <CommandPalette />
      {/* Last: opens on top of the adopt / project dialogs that report an unreadable conflict. */}
      <UnreadableRecordsDialog />
      <ImportDevDataDialog />
      <UpdateNoticeDialog />
    </div>
  );
}
