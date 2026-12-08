import type { ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';

import { Button } from '@renderer/components/ui/button';
import { Panel, PanelContent, PanelHeader } from '@renderer/components/ui/panel';
import { describeUpdateState, formatUpdateTime } from '@renderer/lib/update-notice';
import { cn } from '@renderer/lib/utils';
import { useUpdatesStore } from '@renderer/stores/updates-store';

/**
 * Settings > Updates: on/off (persisted by Main), "Check now", last check.
 * TermHub only tells the user about a new release; it never updates itself.
 */
export function UpdatesSection() {
  const status = useUpdatesStore((s) => s.status);
  const error = useUpdatesStore((s) => s.error);
  const busy = useUpdatesStore((s) => s.busy);
  const checkNow = useUpdatesStore((s) => s.checkNow);
  const setEnabled = useUpdatesStore((s) => s.setEnabled);
  const openNotice = useUpdatesStore((s) => s.openNotice);

  const checking = status?.state === 'checking';
  const canCheck = status !== null && status.enabled && status.state !== 'unsupported' && !checking && !busy;
  const checkedAt = formatUpdateTime(status?.checkedAt ?? null);

  return (
    <Panel data-testid="updates-panel">
      <PanelHeader
        title="Updates"
        description="TermHub asks GitHub once a day whether a newer release exists. It never downloads or installs anything by itself."
        aside={
          <Button variant="ghost" size="sm" data-testid="updates-check-now" disabled={!canCheck} onClick={() => void checkNow()}>
            <RefreshCw className={cn(checking && 'animate-spin')} />
            {checking ? 'Checking…' : 'Check now'}
          </Button>
        }
      />
      <PanelContent>
        {status ? (
          <dl>
            <Row label="Check for updates">
              <Switch
                checked={status.enabled}
                disabled={busy}
                onChange={(enabled) => void setEnabled(enabled)}
                label="Check GitHub for new TermHub releases"
              />
            </Row>
            <Row label="Current version">
              <span data-testid="updates-current-version" className="font-mono text-sm text-foreground/90 select-text">
                {status.currentVersion}
              </span>
            </Row>
            <Row label="Status">
              <span
                data-testid="updates-state"
                data-state={status.state}
                data-error-code={status.errorCode ?? undefined}
                className={cn(
                  'text-sm select-text',
                  status.state === 'error' ? 'text-warning' : status.state === 'available' ? 'text-primary' : 'text-foreground/85',
                )}
              >
                {describeUpdateState(status)}
              </span>
              {status.state === 'available' ? (
                <Button variant="link" size="sm" className="h-auto px-0" data-testid="updates-show-notice" onClick={openNotice}>
                  How to update
                </Button>
              ) : null}
            </Row>
            <Row label="Last checked">
              <span data-testid="updates-checked-at" className="text-sm text-muted-foreground">
                {checkedAt ?? 'Not during this session'}
              </span>
            </Row>
          </dl>
        ) : !error ? (
          <p className="py-2 text-sm text-muted-foreground">Loading update settings…</p>
        ) : null}
        {error ? (
          <p data-testid="updates-error" className="py-2 text-sm text-destructive select-text">
            <span className="font-mono text-2xs">{error.code}</span> — {error.message}
          </p>
        ) : null}
      </PanelContent>
    </Panel>
  );
}

function Switch({
  checked,
  disabled,
  onChange,
  label,
}: {
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      data-testid="updates-enabled-toggle"
      data-checked={checked ? 'true' : 'false'}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative inline-flex h-4 w-7 shrink-0 items-center rounded-full border transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/60 disabled:opacity-45',
        checked ? 'border-primary bg-primary' : 'border-border-strong bg-surface-3',
      )}
    >
      <span
        className={cn(
          'inline-block size-3 rounded-full bg-foreground shadow transition-transform',
          checked ? 'translate-x-3' : 'translate-x-0.5',
        )}
      />
    </button>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[150px_minmax(0,1fr)] items-baseline gap-4 border-b border-border-subtle/70 py-2 last:border-b-0">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="flex min-w-0 flex-wrap items-baseline gap-x-2">{children}</dd>
    </div>
  );
}
