import { useState } from 'react';
import { AlertTriangle, CheckCircle2, Circle, Loader2, XCircle } from 'lucide-react';

import { Button } from '@renderer/components/ui/button';
import { useMessages } from '@renderer/stores/language-store';
import { useOnboardingStore } from '@renderer/stores/onboarding-store';

/**
 * Windows: "Install for me". Nothing starts before the explicit confirmation;
 * Main runs the steps (and asks Windows for administrator approval itself).
 * The panel only shows the plan, the live progress and the last output lines.
 */
export function WslInstallPanel({ installable }: { installable: boolean }) {
  const t = useMessages().onboarding.tmuxMissing.wsl;
  const status = useOnboardingStore((s) => s.wslInstall);
  const install = useOnboardingStore((s) => s.installWsl);
  const [confirming, setConfirming] = useState(false);

  if (!installable) return null;
  const phase = status?.phase ?? 'idle';

  if (phase === 'running') {
    return (
      <div data-testid="wsl-install-progress" className="grid gap-2 rounded-md border border-border bg-surface px-3 py-2.5">
        <p className="flex items-center gap-2 text-sm font-medium">
          <Loader2 className="size-3.5 animate-spin" />
          {t.installRunning}
        </p>
        <ul className="grid gap-1 text-xs">
          {(status?.steps ?? []).map((step) => (
            <li key={step.id} data-step={step.id} data-state={step.state} className="flex items-center gap-2">
              {step.state === 'done' ? (
                <CheckCircle2 className="size-3 text-success" />
              ) : step.state === 'running' ? (
                <Loader2 className="size-3 animate-spin" />
              ) : step.state === 'failed' ? (
                <XCircle className="size-3 text-destructive" />
              ) : (
                <Circle className="size-3 text-muted-foreground" />
              )}
              {t.installSteps[step.id]}
            </li>
          ))}
        </ul>
        {status && status.log.length > 0 ? (
          <pre className="max-h-28 overflow-y-auto font-mono text-2xs break-words whitespace-pre-wrap text-subtle-foreground select-text">
            {status.log.slice(-8).join('\n')}
          </pre>
        ) : null}
      </div>
    );
  }

  const stopped = phase === 'failed' || phase === 'needs-restart';
  return (
    <div className="grid gap-2" data-testid="wsl-install">
      {stopped ? (
        <p
          role="status"
          data-testid="wsl-install-result"
          data-phase={phase}
          className="flex items-start gap-1.5 text-xs break-words text-warning select-text"
        >
          <AlertTriangle className="mt-px size-3 shrink-0" />
          <span>
            <strong>{phase === 'needs-restart' ? t.installNeedsRestart : t.installFailed}.</strong> {status?.messageCode ? t.installMessages[status.messageCode] : status?.message}
          </span>
        </p>
      ) : null}
      {confirming ? (
        <div className="grid gap-2 rounded-md border border-primary/40 bg-primary/5 px-3 py-2.5" data-testid="wsl-install-confirm">
          <p className="text-xs text-muted-foreground">{t.installIntro}</p>
          <ol className="list-decimal pl-4 text-xs text-foreground/90">
            {t.installWillDo.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ol>
          <div className="flex gap-2">
            <Button
              data-testid="wsl-install-confirm-btn"
              onClick={() => {
                setConfirming(false);
                void install();
              }}
            >
              {t.installConfirm}
            </Button>
            <Button variant="ghost" onClick={() => setConfirming(false)}>
              {t.installCancel}
            </Button>
          </div>
        </div>
      ) : (
        <Button className="w-fit" data-testid="wsl-install-btn" onClick={() => setConfirming(true)}>
          {phase === 'needs-restart' ? t.installContinue : t.installButton}
        </Button>
      )}
    </div>
  );
}
