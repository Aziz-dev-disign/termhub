import { useEffect, useState } from 'react';
import type { AgentType } from '@termhub/shared';
import { LIVE_TABS_RANGE, type WorkspacePreferences } from '@termhub/shared/workspace-preferences';
import { Columns2, SquareStack } from 'lucide-react';

import { Panel, PanelContent, PanelHeader } from '@renderer/components/ui/panel';
import { errorMessage, type AppError } from '@renderer/lib/app-error';
import { AGENT_LABEL } from '@renderer/lib/session-status';
import { defaultAgentFallbackReason, type OpenSessionIn } from '@renderer/lib/workspace-preferences';
import { useAgentsStore } from '@renderer/stores/agents-store';
import { useLanguage, useMessages } from '@renderer/stores/language-store';
import {
  useWorkspacePreferencesStore,
  type WorkspacePreferencesPatch,
} from '@renderer/stores/workspace-preferences-store';

import { Field, SegmentedControl, type SegmentedOption } from './settings-ui';

export function PreferenceErrorLine({ error, testId }: { error: AppError | null; testId: string }) {
  const language = useLanguage();
  if (!error) return null;
  return (
    <p data-testid={testId} data-error-code={error.code} className="mt-1 text-xs text-destructive select-text">
      <span className="font-mono text-2xs">{error.code}</span> — {errorMessage(error, language)}
    </p>
  );
}

/** Shared state of the lot 5 panels: the preferences, saved at once (a failure is shown inline). */
export function useWorkspacePreferenceUpdate(): {
  preferences: WorkspacePreferences;
  busy: boolean;
  error: AppError | null;
  update: (patch: WorkspacePreferencesPatch) => void;
} {
  const preferences = useWorkspacePreferencesStore((s) => s.preferences);
  const setPreferences = useWorkspacePreferencesStore((s) => s.setPreferences);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AppError | null>(null);
  const update = (patch: WorkspacePreferencesPatch): void => {
    setBusy(true);
    void setPreferences(patch).then((result) => {
      setBusy(false);
      setError(result.ok ? null : result.error);
    });
  };
  return { preferences, busy, error, update };
}

/** Load failure: the defaults are in use (same behavior as before these settings). */
export function WorkspacePreferencesLoadError() {
  const loaded = useWorkspacePreferencesStore((s) => s.loaded);
  const error = useWorkspacePreferencesStore((s) => s.error);
  const m = useMessages();
  const language = useLanguage();
  if (loaded || !error) return null;
  return (
    <p data-testid="workspace-preferences-load-error" className="pb-2 text-sm text-destructive select-text">
      {m.settings.workspace.unavailable} (<span className="font-mono text-2xs">{error.code}</span>):{' '}
      {errorMessage(error, language)} {m.settings.common.usesDefaults}
    </p>
  );
}


const LIVE_TAB_OPTIONS: readonly SegmentedOption<string>[] = Array.from(
  { length: LIVE_TABS_RANGE.max - LIVE_TABS_RANGE.min + 1 },
  (_, i) => {
    const value = String(LIVE_TABS_RANGE.min + i);
    return { value, label: value };
  },
);

const DEFAULT_AGENT_OPTIONS: readonly SegmentedOption<AgentType>[] = (['shell', 'claude-code', 'codex'] as const).map(
  (value) => ({ value, label: AGENT_LABEL[value] }),
);

/**
 * Settings > Workspace & Sessions (Settings lot 5): where a click opens a
 * session, how many tabs stay live, and the agent preselected for new
 * sessions. Saved at once; the workspace applies them live.
 */
export function WorkspaceSessionsSettings() {
  const { preferences, busy, error, update } = useWorkspacePreferenceUpdate();
  const agents = useAgentsStore((s) => s.agents);
  const loadAgents = useAgentsStore((s) => s.load);

  useEffect(() => {
    void loadAgents();
  }, [loadAgents]);

  const m = useMessages();
  const t = m.settings.workspace;
  const fallback = defaultAgentFallbackReason(preferences, agents, AGENT_LABEL[preferences.defaultAgent], m.workspace);
  const other = preferences.openSessionIn === 'new-tab' ? t.otherCurrentPane : t.otherNewTab;
  const openInOptions: readonly SegmentedOption<OpenSessionIn>[] = [
    { value: 'new-tab', label: t.newTab, icon: SquareStack },
    { value: 'current-pane', label: t.currentPane, icon: Columns2 },
  ];

  return (
    <Panel data-testid="settings-workspace-sessions">
      <PanelHeader title={t.title} description={t.description} />
      <PanelContent>
        <WorkspacePreferencesLoadError />
        <Field
          label={t.openSessionsIn}
          testId="workspace-open-session-in-field"
          hint={
            <span data-testid="workspace-open-session-in-hint">{t.openInHint(other)}</span>
          }
        >
          <SegmentedControl
            value={preferences.openSessionIn}
            options={openInOptions}
            onChange={(openSessionIn) => update({ openSessionIn })}
            label={t.openSessionsIn}
            testId="workspace-open-session-in"
            optionTestId="workspace-open-session-in-option"
            disabled={busy}
          />
        </Field>
        <Field
          label={t.liveTabs}
          testId="workspace-live-tabs-field"
          hint={t.liveTabsHint}
        >
          <SegmentedControl
            value={String(preferences.liveTabs)}
            options={LIVE_TAB_OPTIONS}
            onChange={(value) => update({ liveTabs: Number(value) })}
            label={t.liveTabs}
            testId="workspace-live-tabs"
            optionTestId="workspace-live-tabs-option"
            disabled={busy}
          />
        </Field>
        <Field
          label={t.defaultAgent}
          testId="workspace-default-agent-field"
          hint={
            <>
              <span className="block">{t.defaultAgentHint}</span>
              {fallback ? (
                <span data-testid="workspace-default-agent-fallback" className="block text-warning">
                  {fallback}
                </span>
              ) : null}
            </>
          }
        >
          <SegmentedControl
            value={preferences.defaultAgent}
            options={DEFAULT_AGENT_OPTIONS}
            onChange={(defaultAgent) => update({ defaultAgent })}
            label={t.defaultAgentControl}
            testId="workspace-default-agent"
            optionTestId="workspace-default-agent-option"
            disabled={busy}
          />
        </Field>
        <PreferenceErrorLine error={error} testId="workspace-preferences-error" />
      </PanelContent>
    </Panel>
  );
}
