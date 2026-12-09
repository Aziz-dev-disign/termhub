import type { ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';

import { Button } from '@renderer/components/ui/button';
import { Panel, PanelContent, PanelHeader } from '@renderer/components/ui/panel';
import { describeUpdateState, formatUpdateTime } from '@renderer/lib/update-notice';
import { cn } from '@renderer/lib/utils';
import { useUpdatesStore } from '@renderer/stores/updates-store';
import { errorMessage } from '@renderer/lib/app-error';
import { LOCALE } from '@renderer/lib/i18n/format';
import { useLanguage, useMessages } from '@renderer/stores/language-store';

/**
 * Settings > Updates: on/off (persisted by Main), "Check now", last check.
 * TermHub only tells the user about a new release; it never updates itself.
 */
export function UpdatesSection() {
  const t = useMessages().updates;
  const language = useLanguage();
  const status = useUpdatesStore((s) => s.status);
  const error = useUpdatesStore((s) => s.error);
  const busy = useUpdatesStore((s) => s.busy);
  const checkNow = useUpdatesStore((s) => s.checkNow);
  const setEnabled = useUpdatesStore((s) => s.setEnabled);
  const openNotice = useUpdatesStore((s) => s.openNotice);

  const checking = status?.state === 'checking';
  const canCheck = status !== null && status.enabled && status.state !== 'unsupported' && !checking && !busy;
  const checkedAt = formatUpdateTime(status?.checkedAt ?? null, LOCALE[language]);

  return (
    <Panel data-testid="updates-panel">
      <PanelHeader
        title={t.section.title}
        description={t.section.description}
        aside={
          <Button variant="ghost" size="sm" data-testid="updates-check-now" disabled={!canCheck} onClick={() => void checkNow()}>
            <RefreshCw className={cn(checking && 'animate-spin')} />
            {checking ? t.section.checking : t.section.checkNow}
          </Button>
        }
      />
      <PanelContent>
        {status ? (
          <dl>
            <Row label={t.section.checkForUpdates}>
              <Switch
                checked={status.enabled}
                disabled={busy}
                onChange={(enabled) => void setEnabled(enabled)}
                label={t.section.switchLabel}
              />
            </Row>
            <Row label={t.section.currentVersion}>
              <span data-testid="updates-current-version" className="font-mono text-sm text-foreground/90 select-text">
                {status.currentVersion}
              </span>
            </Row>
            <Row label={t.section.status}>
              <span
                data-testid="updates-state"
                data-state={status.state}
                data-error-code={status.errorCode ?? undefined}
                className={cn(
                  'text-sm select-text',
                  status.state === 'error' ? 'text-warning' : status.state === 'available' ? 'text-primary' : 'text-foreground/85',
                )}
              >
                {describeUpdateState(status, t)}
              </span>
              {status.state === 'available' ? (
                <Button variant="link" size="sm" className="h-auto px-0" data-testid="updates-show-notice" onClick={openNotice}>
                  {t.section.howToUpdate}
                </Button>
              ) : null}
            </Row>
            <Row label={t.section.lastChecked}>
              <span data-testid="updates-checked-at" className="text-sm text-muted-foreground">
                {checkedAt ?? t.section.notThisSession}
              </span>
            </Row>
          </dl>
        ) : !error ? (
          <p className="py-2 text-sm text-muted-foreground">{t.section.loading}</p>
        ) : null}
        {error ? (
          <p data-testid="updates-error" className="py-2 text-sm text-destructive select-text">
            <span className="font-mono text-2xs">{error.code}</span> — {errorMessage(error, language)}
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
