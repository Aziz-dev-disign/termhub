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

/** Status bar pill "Update available: X.Y.Z" (hidden once dismissed for that version). Opens the notice. */
export function UpdatePill() {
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
      title={`TermHub ${version} is available. Click for how to update.`}
      onClick={openNotice}
      className="flex h-[18px] min-w-0 items-center gap-1.5 rounded-xs bg-primary/15 px-1.5 whitespace-nowrap text-primary outline-none hover:bg-primary/25 focus-visible:ring-1 focus-visible:ring-ring/60"
    >
      <ArrowUpCircle className="size-3" />
      Update available: <span className="font-mono tabular-nums">{version}</span>
    </button>
  );
}

/**
 * What's new and how to update. TermHub does not update itself and opens no
 * link: the release page address is selectable text, the Homebrew command is
 * copied for the user to run in their own terminal.
 */
export function UpdateNoticeDialog() {
  const open = useUpdatesStore((s) => s.noticeOpen);
  const status = useUpdatesStore((s) => s.status);
  const close = useUpdatesStore((s) => s.closeNotice);
  const dismiss = useUpdatesStore((s) => s.dismiss);
  const latest = status?.state === 'available' ? status.latest : null;
  if (!open || !status || !latest) return null;
  const published = formatUpdateDate(latest.publishedAt);

  return (
    <Dialog open onOpenChange={(next) => (next ? undefined : close())}>
      <DialogContent data-testid="update-notice" data-version={latest.version}>
        <DialogHeader>
          <DialogTitle>TermHub {latest.version} is available</DialogTitle>
          <DialogDescription>
            You have {status.currentVersion}
            {published ? ` · released ${published}` : ''}. TermHub does not update itself: nothing is downloaded or
            installed until you run the update.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-1.5">
          <span className="text-xs font-medium text-muted-foreground">Update with Homebrew (in your terminal)</span>
          <CopyableCommand command={status.upgradeCommand} copyTestId="update-copy-command" />
          <span className="text-xs text-subtle-foreground">
            Installed from the DMG? Download the new DMG from the release page below and replace the app. Your
            projects and running tmux sessions are kept.
          </span>
        </div>

        <div className="grid gap-1">
          <span className="text-xs font-medium text-muted-foreground">What's new: release page</span>
          <span
            data-testid="update-release-url"
            className="rounded-md border border-border bg-background px-3 py-1.5 font-mono text-xs break-all text-foreground/90 select-text"
          >
            {latest.url}
          </span>
        </div>

        <DialogFooter>
          <Button variant="ghost" data-testid="update-dismiss" onClick={dismiss}>
            Later
          </Button>
          <Button data-testid="update-notice-close" autoFocus onClick={close}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
