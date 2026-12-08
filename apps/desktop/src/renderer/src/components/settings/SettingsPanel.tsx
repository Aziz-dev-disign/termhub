import { useEffect, useState, type ReactNode } from 'react';
import { AlertTriangle, BookOpen, RefreshCw, X } from 'lucide-react';
import type { AgentInfo, DatabaseStatus, SystemInfo } from '@termhub/shared';

import { AgentIcon } from '@renderer/components/agents/AgentIcon';
import { DatabaseErrorDetails, DatabaseRecoveredDetails } from '@renderer/components/recovery/DatabaseNotice';
import { Badge } from '@renderer/components/ui/badge';
import { Button } from '@renderer/components/ui/button';
import { EmptyState } from '@renderer/components/ui/empty-state';
import { IconButton } from '@renderer/components/ui/icon-button';
import { Kbd } from '@renderer/components/ui/kbd';
import { Panel, PanelContent, PanelHeader } from '@renderer/components/ui/panel';
import { ScrollArea } from '@renderer/components/ui/scroll-area';
import { StatusIndicator } from '@renderer/components/ui/status-indicator';
import { TerminalArtSettings } from '@renderer/components/settings/TerminalArtSettings';
import { UpdatesSection } from '@renderer/components/updates/UpdatesSection';
import { AGENT_STATUS_LABEL } from '@renderer/lib/agents';
import type { AppError } from '@renderer/lib/app-error';
import { cn } from '@renderer/lib/utils';
import { useAgentsStore } from '@renderer/stores/agents-store';
import { useRecoveryStore } from '@renderer/stores/recovery-store';
import { useSystemStore } from '@renderer/stores/system-store';
import { useUiStore } from '@renderer/stores/ui-store';

/** Settings view: read-only System information (Phase 1), agent detection (Phase 5), update notice settings. */
export function SettingsPanel() {
  const info = useSystemStore((s) => s.info);
  const error = useSystemStore((s) => s.error);
  const loading = useSystemStore((s) => s.loading);
  const load = useSystemStore((s) => s.load);
  const navigate = useUiStore((s) => s.navigate);

  return (
    <section data-testid="view-settings" aria-label="Settings" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="app-drag flex h-titlebar shrink-0 items-center gap-2 border-b border-border-subtle pr-2.5 pl-4">
        <h1 className="flex-1 text-base font-semibold tracking-tight">Settings</h1>
        <Button variant="ghost" size="sm" disabled={loading} onClick={() => void load()}>
          <RefreshCw className={cn(loading && 'animate-spin')} />
          Refresh
        </Button>
        <IconButton label="Close settings (Esc)" onClick={() => navigate('workspace')}>
          <X />
        </IconButton>
      </header>

      <ScrollArea className="flex-1">
        <div className="mx-auto w-full max-w-[720px] space-y-4 px-6 py-6">
          {error ? (
            <Panel>
              <EmptyState
                className="h-auto py-10"
                tone="destructive"
                icon={<AlertTriangle />}
                title="System information unavailable"
                description={
                  <span className="select-text">
                    <span className="font-mono text-2xs">{error.code}</span> — {error.message}
                  </span>
                }
                actions={
                  <Button variant="outline" disabled={loading} onClick={() => void load()}>
                    Retry
                  </Button>
                }
              />
            </Panel>
          ) : info ? (
            <SystemSections info={info} />
          ) : (
            <p className="text-sm text-muted-foreground">Loading system information…</p>
          )}
          <AgentsSection />
          <UpdatesSection />
          <TerminalArtSettings />
          <p className="flex items-center gap-1.5 text-xs text-subtle-foreground">
            <Kbd>⌘,</Kbd> opens settings · <Kbd>Esc</Kbd> returns to the workspace
          </p>
        </div>
      </ScrollArea>
    </section>
  );
}

function SystemSections({ info }: { info: SystemInfo }) {
  return (
    <>
      <Panel>
        <PanelHeader title="Application" description="Build and runtime of this TermHub window." />
        <PanelContent>
          <dl>
            <Row label="TermHub version">
              <Mono testId="settings-app-version">{info.appVersion}</Mono>
            </Row>
            <Row label="Platform">
              <Mono>
                {info.platform} · {info.arch}
              </Mono>
            </Row>
            <Row label="Electron">
              <Mono>{info.versions.electron}</Mono>
            </Row>
            <Row label="Node.js">
              <Mono>{info.versions.node}</Mono>
            </Row>
            <Row label="Chromium">
              <Mono>{info.versions.chrome}</Mono>
            </Row>
          </dl>
        </PanelContent>
      </Panel>

      <Panel>
        <PanelHeader
          title="Terminal engine"
          description="tmux keeps sessions alive when views detach or TermHub quits."
          aside={
            info.tmux.available ? (
              <StateBadge ok label="Available" />
            ) : (
              <StateBadge ok={false} label="Unavailable" />
            )
          }
        />
        <PanelContent>
          <dl>
            {info.tmux.available ? (
              <>
                <Row label="tmux version">
                  <Mono>{info.tmux.version}</Mono>
                </Row>
                <Row label="Executable">
                  <Mono>{info.tmux.path}</Mono>
                </Row>
              </>
            ) : (
              <Row label="Reason">
                <span className="text-destructive">{info.tmux.reason}</span>
              </Row>
            )}
            <Row label="Socket">
              <Mono>{info.socketName}</Mono>
            </Row>
          </dl>
        </PanelContent>
      </Panel>

      <DatabaseSection database={info.database} />
    </>
  );
}

function DatabaseSection({ database }: { database: DatabaseStatus }) {
  const recovery = useRecoveryStore((s) => s.databaseRecovery);
  return (
    <Panel>
      <PanelHeader
        title="Database"
        description="Local SQLite metadata store."
        aside={
          database.status === 'ready' ? (
            <StateBadge ok label="Ready" />
          ) : (
            <StateBadge ok={false} label="Error" />
          )
        }
      />
      <PanelContent>
        <dl>
          <Row label="File">
            <Mono testId="settings-db-path">{database.path}</Mono>
          </Row>
          {database.status === 'ready' ? (
            <>
              <Row label="SQLite version">
                <Mono>{database.sqliteVersion}</Mono>
              </Row>
              <Row label="Applied migrations">
                <Mono testId="settings-db-migrations">{database.appliedMigrations}</Mono>
              </Row>
              <Row label="Latest migration">
                {database.latestMigration ? (
                  <Mono>{database.latestMigration}</Mono>
                ) : (
                  <span className="text-muted-foreground">None</span>
                )}
              </Row>
            </>
          ) : (
            <Row label="Error">
              <span className="text-destructive select-text">{database.message}</span>
            </Row>
          )}
        </dl>
        {database.status === 'error' ? (
          <div className="border-t border-border-subtle/70 py-2.5">
            <DatabaseErrorDetails database={database} showPath={false} />
          </div>
        ) : recovery.phase === 'done' ? (
          <div className="border-t border-border-subtle/70 py-2.5">
            <DatabaseRecoveredDetails backupPath={recovery.backupPath} />
          </div>
        ) : null}
      </PanelContent>
    </Panel>
  );
}

/** Detected agent CLIs (Main's cached detection; Refresh re-runs it). Read-only: TermHub never installs an agent. */
function AgentsSection() {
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

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[150px_minmax(0,1fr)] items-baseline gap-4 border-b border-border-subtle/70 py-2 last:border-b-0">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

function Mono({ children, testId }: { children: ReactNode; testId?: string }) {
  return (
    <span data-testid={testId} className="font-mono text-sm break-all text-foreground/90 select-text">
      {children}
    </span>
  );
}

function StateBadge({ ok, label }: { ok: boolean; label: string }) {
  return (
    <Badge variant={ok ? 'success' : 'destructive'}>
      <StatusIndicator state={ok ? 'running' : 'error'} />
      {label}
    </Badge>
  );
}
