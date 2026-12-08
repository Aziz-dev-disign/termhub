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

/** Detected agent CLIs (Main's cached detection; Refresh re-runs it). Read-only: TermHub never installs an agent. */
export function AgentsSection() {
  const agents = useAgentsStore((s) => s.agents);
  const error = useAgentsStore((s) => s.error);
  const loading = useAgentsStore((s) => s.loading);
  const load = useAgentsStore((s) => s.load);
  const openDocs = useAgentsStore((s) => s.openDocs);
  const [docsError, setDocsError] = useState<AppError | null>(null);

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
        description="CLI agents found in your login shell PATH. TermHub never installs or signs in to an agent."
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
              <AgentRow key={agent.agentType} agent={agent} onOpenDocs={() => void showDocs(agent)} />
            ))}
          </ul>
        ) : !error ? (
          <p className="py-2 text-sm text-muted-foreground">Detecting agents…</p>
        ) : null}
      </PanelContent>
    </Panel>
  );
}

function AgentRow({ agent, onOpenDocs }: { agent: AgentInfo; onOpenDocs: () => void }) {
  const ok = agent.status === 'available';
  return (
    <li
      data-testid="agent-row"
      data-agent-type={agent.agentType}
      data-agent-status={agent.status}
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
