import { useEffect, useState } from 'react';
import { BookOpen, RefreshCw } from 'lucide-react';
import type { AgentInfo } from '@termhub/shared';

import { AgentIcon } from '@renderer/components/agents/AgentIcon';
import { Badge } from '@renderer/components/ui/badge';
import { Button } from '@renderer/components/ui/button';
import { Panel, PanelContent, PanelHeader } from '@renderer/components/ui/panel';
import { StatusIndicator } from '@renderer/components/ui/status-indicator';
import { AGENT_STATUS_LABEL } from '@renderer/lib/agents';
import type { AppError } from '@renderer/lib/app-error';
import { cn } from '@renderer/lib/utils';
import { useAgentsStore } from '@renderer/stores/agents-store';

import { Switch } from './settings-ui';
import { PreferenceErrorLine, useWorkspacePreferenceUpdate, WorkspacePreferencesLoadError } from './WorkspaceSettings';

/**
 * Detected agent CLIs (Main's cached detection; Refresh re-runs it) and, per
 * agent, whether it can be chosen for NEW sessions (Settings lot 5). Turning
 * an agent off never touches its existing sessions (restart, resume, stop)
 * nor its detection; the shell is always on. TermHub never installs or signs
 * in to an agent.
 */
export function AgentsSection() {
  const agents = useAgentsStore((s) => s.agents);
  const error = useAgentsStore((s) => s.error);
  const loading = useAgentsStore((s) => s.loading);
  const load = useAgentsStore((s) => s.load);
  const openDocs = useAgentsStore((s) => s.openDocs);
  const [docsError, setDocsError] = useState<AppError | null>(null);
  const { preferences, busy, error: prefsError, update } = useWorkspacePreferenceUpdate();

  useEffect(() => {
    void load();
  }, [load]);

  const showDocs = async (agent: AgentInfo): Promise<void> => {
    const result = await openDocs(agent.agentType);
    setDocsError(result.ok ? null : result.error);
  };

  return (
    <Panel data-testid="agents-panel">
      <PanelHeader
        title="Agents"
        description="CLI agents found in your login shell PATH. TermHub never installs or signs in to an agent. Turning an agent off only hides it from new sessions: existing ones keep working."
        aside={
          <Button
            variant="ghost"
            size="sm"
            data-testid="agents-panel-refresh"
            disabled={loading}
            onClick={() => void load({ refresh: true })}
          >
            <RefreshCw className={cn(loading && 'animate-spin')} />
            {loading ? 'Detecting…' : 'Refresh'}
          </Button>
        }
      />
      <PanelContent>
        <WorkspacePreferencesLoadError />
        {error ? (
          <p data-testid="agents-panel-error" className="py-2 text-sm text-destructive select-text">
            <span className="font-mono text-2xs">{error.code}</span> — {error.message}
          </p>
        ) : null}
        {docsError ? (
          <p className="py-2 text-sm text-destructive select-text">
            Could not open the install guide: {docsError.message}
          </p>
        ) : null}
        {agents ? (
          <ul className="divide-y divide-border-subtle/70">
            {agents.map((agent) => (
              <AgentRow
                key={agent.agentType}
                agent={agent}
                enabled={agent.agentType === 'shell' ? true : preferences.enabledAgents[agent.agentType]}
                busy={busy}
                onToggle={(enabled) => {
                  if (agent.agentType !== 'shell') update({ enabledAgents: { [agent.agentType]: enabled } });
                }}
                onOpenDocs={() => void showDocs(agent)}
              />
            ))}
          </ul>
        ) : !error ? (
          <p className="py-2 text-sm text-muted-foreground">Detecting agents…</p>
        ) : null}
        <PreferenceErrorLine error={prefsError} testId="agents-enabled-error" />
      </PanelContent>
    </Panel>
  );
}

interface AgentRowProps {
  agent: AgentInfo;
  /** Enabled for new sessions (always true for the shell). */
  enabled: boolean;
  busy: boolean;
  onToggle: (enabled: boolean) => void;
  onOpenDocs: () => void;
}

function AgentRow({ agent, enabled, busy, onToggle, onOpenDocs }: AgentRowProps) {
  const ok = agent.status === 'available';
  const isShell = agent.agentType === 'shell';
  return (
    <li
      data-testid="agent-row"
      data-agent-type={agent.agentType}
      data-agent-status={agent.status}
      data-enabled={enabled ? 'true' : 'false'}
      className="grid grid-cols-[150px_minmax(0,1fr)_auto] items-start gap-4 py-2.5"
    >
      <span className="flex min-w-0 items-center gap-2 text-sm text-foreground/90">
        <AgentIcon
          agentType={agent.agentType}
          className={cn('size-3.5 shrink-0', agent.agentType === 'shell' ? 'text-muted-foreground' : 'text-primary')}
        />
        <span className="truncate">{agent.name}</span>
      </span>
      <div className="grid min-w-0 gap-0.5">
        <span className="flex flex-wrap items-center gap-2">
          <Badge variant={ok ? 'success' : agent.status === 'missing' ? 'secondary' : 'warning'}>
            <StatusIndicator state={ok ? 'running' : agent.status === 'missing' ? 'neutral' : 'recovery_required'} />
            {AGENT_STATUS_LABEL[agent.status]}
          </Badge>
          {agent.version ? (
            <span data-testid="agent-row-version" className="font-mono text-xs text-foreground/80 select-text">
              {agent.version}
            </span>
          ) : null}
        </span>
        {agent.path ? (
          <span data-testid="agent-row-path" className="font-mono text-xs break-all text-muted-foreground select-text">
            {agent.path}
          </span>
        ) : null}
        {agent.reason ? (
          <span data-testid="agent-row-reason" className="text-xs break-words text-muted-foreground select-text">
            {agent.reason}
          </span>
        ) : null}
        <span className="mt-1 flex items-center gap-2">
          <Switch
            checked={enabled}
            disabled={isShell || busy}
            onChange={onToggle}
            label={`${agent.name}: enabled for new sessions`}
            testId="agent-row-enabled"
          />
          <span data-testid="agent-row-enabled-label" className="text-xs text-muted-foreground">
            {isShell
              ? 'Enabled for new sessions (always)'
              : enabled
                ? 'Enabled for new sessions'
                : 'Disabled for new sessions; existing sessions are not affected'}
          </span>
        </span>
      </div>
      {agent.agentType !== 'shell' ? (
        <Button
          variant="ghost"
          size="sm"
          data-testid="agent-row-docs"
          title={`Open the official ${agent.name} documentation in your browser`}
          onClick={onOpenDocs}
        >
          <BookOpen />
          {ok ? 'Docs' : 'Install guide'}
        </Button>
      ) : (
        <span />
      )}
    </li>
  );
}
