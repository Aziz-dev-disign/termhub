import { AlertTriangle, RefreshCw } from 'lucide-react';
import type { DatabaseStatus, SystemInfo } from '@termhub/shared';

import { DatabaseErrorDetails, DatabaseRecoveredDetails } from '@renderer/components/recovery/DatabaseNotice';
import { Button } from '@renderer/components/ui/button';
import { EmptyState } from '@renderer/components/ui/empty-state';
import { Panel, PanelContent, PanelHeader } from '@renderer/components/ui/panel';
import { cn } from '@renderer/lib/utils';
import { useRecoveryStore } from '@renderer/stores/recovery-store';
import { useSystemStore } from '@renderer/stores/system-store';
import { useUiStore } from '@renderer/stores/ui-store';

import { Mono, Row, StateBadge } from './settings-ui';

/**
 * Settings > Diagnostics: application runtime, tmux engine and database
 * (read-only; Refresh re-reads Main's system information and never touches
 * a terminal session). Agent detection lives in Settings > Agents & CLI.
 */
export function DiagnosticsSection() {
  const info = useSystemStore((s) => s.info);
  const error = useSystemStore((s) => s.error);
  const loading = useSystemStore((s) => s.loading);
  const load = useSystemStore((s) => s.load);
  const openSettings = useUiStore((s) => s.openSettings);

  return (
    <>
      <div className="flex justify-end">
        <Button
          variant="ghost"
          size="sm"
          data-testid="diagnostics-refresh"
          disabled={loading}
          onClick={() => void load()}
        >
          <RefreshCw className={cn(loading && 'animate-spin')} />
          Refresh
        </Button>
      </div>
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
      <p className="text-xs text-subtle-foreground">
        Agent detection (path, version, availability) is in{' '}
        <Button
          variant="link"
          size="sm"
          className="h-auto px-0 text-xs"
          data-testid="diagnostics-agents-link"
          onClick={() => openSettings('agents')}
        >
          Agents &amp; CLI
        </Button>
        .
      </p>
    </>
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
