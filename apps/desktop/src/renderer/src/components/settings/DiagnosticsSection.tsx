import { AlertTriangle, RefreshCw } from 'lucide-react';
import type { DatabaseStatus, SystemInfo } from '@termhub/shared';

import { DatabaseErrorDetails, DatabaseRecoveredDetails } from '@renderer/components/recovery/DatabaseNotice';
import { Button } from '@renderer/components/ui/button';
import { EmptyState } from '@renderer/components/ui/empty-state';
import { Panel, PanelContent, PanelHeader } from '@renderer/components/ui/panel';
import { errorMessage } from '@renderer/lib/app-error';
import { cn } from '@renderer/lib/utils';
import { useLanguage, useMessages } from '@renderer/stores/language-store';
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
  const m = useMessages();
  const t = m.settings.diagnostics;
  const language = useLanguage();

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
          {m.settings.common.refresh}
        </Button>
      </div>
      {error ? (
        <Panel>
          <EmptyState
            className="h-auto py-10"
            tone="destructive"
            icon={<AlertTriangle />}
            title={t.unavailable}
            description={
              <span className="select-text">
                <span className="font-mono text-2xs">{error.code}</span> — {errorMessage(error, language)}
              </span>
            }
            actions={
              <Button variant="outline" disabled={loading} onClick={() => void load()}>
                {m.settings.common.retry}
              </Button>
            }
          />
        </Panel>
      ) : info ? (
        <SystemSections info={info} />
      ) : (
        <p className="text-sm text-muted-foreground">{t.loading}</p>
      )}
      <p className="text-xs text-subtle-foreground">
        {t.agentsLinkBefore}{' '}
        <Button
          variant="link"
          size="sm"
          className="h-auto px-0 text-xs"
          data-testid="diagnostics-agents-link"
          onClick={() => openSettings('agents')}
        >
          {m.settings.sections.agents.label}
        </Button>
        {t.agentsLinkAfter}
      </p>
    </>
  );
}

function SystemSections({ info }: { info: SystemInfo }) {
  const t = useMessages().settings.diagnostics;
  return (
    <>
      <Panel>
        <PanelHeader title={t.applicationTitle} description={t.applicationDescription} />
        <PanelContent>
          <dl>
            <Row label={t.version}>
              <Mono testId="settings-app-version">{info.appVersion}</Mono>
            </Row>
            <Row label={t.platform}>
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
          title={t.engineTitle}
          description={t.engineDescription}
          aside={
            info.tmux.available ? (
              <StateBadge ok label={t.available} />
            ) : (
              <StateBadge ok={false} label={t.unavailableBadge} />
            )
          }
        />
        <PanelContent>
          <dl>
            {info.tmux.available ? (
              <>
                <Row label={t.tmuxVersion}>
                  <Mono>{info.tmux.version}</Mono>
                </Row>
                <Row label={t.executable}>
                  <Mono>{info.tmux.path}</Mono>
                </Row>
              </>
            ) : (
              <Row label={t.reason}>
                <span className="text-destructive">{info.tmux.reason}</span>
              </Row>
            )}
            <Row label={t.socket}>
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
  const t = useMessages().settings.diagnostics;
  return (
    <Panel>
      <PanelHeader
        title={t.databaseTitle}
        description={t.databaseDescription}
        aside={
          database.status === 'ready' ? (
            <StateBadge ok label={t.ready} />
          ) : (
            <StateBadge ok={false} label={t.error} />
          )
        }
      />
      <PanelContent>
        <dl>
          <Row label={t.file}>
            <Mono testId="settings-db-path">{database.path}</Mono>
          </Row>
          {database.status === 'ready' ? (
            <>
              <Row label={t.sqliteVersion}>
                <Mono>{database.sqliteVersion}</Mono>
              </Row>
              <Row label={t.appliedMigrations}>
                <Mono testId="settings-db-migrations">{database.appliedMigrations}</Mono>
              </Row>
              <Row label={t.latestMigration}>
                {database.latestMigration ? (
                  <Mono>{database.latestMigration}</Mono>
                ) : (
                  <span className="text-muted-foreground">{t.none}</span>
                )}
              </Row>
            </>
          ) : (
            <Row label={t.error}>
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
