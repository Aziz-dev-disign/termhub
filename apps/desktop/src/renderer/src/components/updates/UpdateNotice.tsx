import { ArrowUpCircle } from 'lucide-react';

import { CopyableCommand } from '@renderer/components/onboarding/CopyableCommand';
import { Button } from '@renderer/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@renderer/components/ui/dialog';
import { formatUpdateDate, shouldShowUpdatePill } from '@renderer/lib/update-notice';
import { useUpdatesStore } from '@renderer/stores/updates-store';
import { LOCALE } from '@renderer/lib/i18n/format';
import { useLanguage, useMessages } from '@renderer/stores/language-store';

/** Status bar pill "Update available: X.Y.Z" (hidden once dismissed for that version). Opens the notice. */
export function UpdatePill() {
  const t = useMessages().updates;
  const status = useUpdatesStore((s) => s.status);
  const dismissedVersion = useUpdatesStore((s) => s.dismissedVersion);
  const openNotice = useUpdatesStore((s) => s.openNotice);
  if (!shouldShowUpdatePill(status, dismissedVersion) || !status?.latest) return null;
  const { version } = status.latest;
  return (
    <button
      type="button"
      data-testid="update-pill"
      data-version={version}
      title={t.pill.title(version)}
      onClick={openNotice}
      className="flex h-[18px] min-w-0 items-center gap-1.5 rounded-xs bg-primary/15 px-1.5 whitespace-nowrap text-primary outline-none hover:bg-primary/25 focus-visible:ring-1 focus-visible:ring-ring/60"
    >
      <ArrowUpCircle className="size-3" />
      {t.pill.label}
      <span className="font-mono tabular-nums">{version}</span>
    </button>
  );
}

/**
 * What's new and how to update. TermHub does not update itself and opens no
 * link: the release page address is selectable text, the Homebrew command is
 * copied for the user to run in their own terminal.
 */
export function UpdateNoticeDialog() {
  const t = useMessages().updates;
  const language = useLanguage();
  const open = useUpdatesStore((s) => s.noticeOpen);
  const status = useUpdatesStore((s) => s.status);
  const close = useUpdatesStore((s) => s.closeNotice);
  const dismiss = useUpdatesStore((s) => s.dismiss);
  const latest = status?.state === 'available' ? status.latest : null;
  if (!open || !status || !latest) return null;
  const published = formatUpdateDate(latest.publishedAt, LOCALE[language]);

  return (
    <Dialog open onOpenChange={(next) => (next ? undefined : close())}>
      <DialogContent data-testid="update-notice" data-version={latest.version}>
        <DialogHeader>
          <DialogTitle>{t.notice.title(latest.version)}</DialogTitle>
          <DialogDescription>
            {t.notice.youHave(status.currentVersion)}
            {published ? t.notice.released(published) : ''}
            {t.notice.noSelfUpdate}
          </DialogDescription>
        </DialogHeader>

        {status.upgradeCommand !== null ? (
          <div className="grid gap-1.5">
            <span className="text-xs font-medium text-muted-foreground">{t.notice.homebrew}</span>
            <CopyableCommand command={status.upgradeCommand} copyTestId="update-copy-command" />
            <span className="text-xs text-subtle-foreground">{t.notice.dmg}</span>
          </div>
        ) : (
          <div className="grid gap-1.5">
            <span className="text-xs text-subtle-foreground" data-testid="update-installer-hint">
              {t.notice.installer}
            </span>
          </div>
        )}

        <div className="grid gap-1">
          <span className="text-xs font-medium text-muted-foreground">{t.notice.whatsNew}</span>
          <span
            data-testid="update-release-url"
            className="rounded-md border border-border bg-background px-3 py-1.5 font-mono text-xs break-all text-foreground/90 select-text"
          >
            {latest.url}
          </span>
        </div>

        <DialogFooter>
          <Button variant="ghost" data-testid="update-dismiss" onClick={dismiss}>
            {t.notice.later}
          </Button>
          <Button data-testid="update-notice-close" autoFocus onClick={close}>
            {t.notice.close}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
