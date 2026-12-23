import type { ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, RefreshCw, SquareTerminal, X } from 'lucide-react';

import { Button } from '@renderer/components/ui/button';
import { IconButton } from '@renderer/components/ui/icon-button';
import {
  HOMEBREW_INSTALL_COMMAND,
  LINUX_TMUX_INSTALL_COMMANDS,
  recheckOutcome,
  TMUX_INSTALL_COMMAND,
} from '@renderer/lib/onboarding';
import { cn } from '@renderer/lib/utils';
import { useOnboardingStore } from '@renderer/stores/onboarding-store';
import { useSystemStore } from '@renderer/stores/system-store';
import { useUiStore } from '@renderer/stores/ui-store';

import { CopyableCommand } from './CopyableCommand';
import { WslInstallPanel } from './WslInstallPanel';
import { useLanguage, useMessages } from '@renderer/stores/language-store';

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <li className="grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-2.5 gap-y-1.5">
      <span className="mt-px flex size-5 items-center justify-center rounded-full border border-primary/40 bg-primary/10 font-mono text-2xs text-primary">
        {n}
      </span>
      <p className="text-sm font-medium text-foreground/90">{title}</p>
      <div className="col-start-2 grid gap-1.5">{children}</div>
    </li>
  );
}

/**
 * Phase 10: tmux is a prerequisite. Covers the main area (the sidebar stays
 * usable: projects can be managed) while Main reports tmux as unavailable.
 * TermHub detects nothing itself and installs nothing: it shows the commands
 * and asks Main to look again.
 */
export function TmuxMissingScreen() {
  const t = useMessages().onboarding.tmuxMissing;
  const language = useLanguage();
  const reason = useSystemStore((s) => (s.info && !s.info.tmux.available ? s.info.tmux.reason : null));
  const setup = useSystemStore((s) => (s.info && !s.info.tmux.available ? (s.info.tmux.setup ?? null) : null));
  const platform = useSystemStore((s) => s.info?.platform ?? null);
  const settingsOpen = useUiStore((s) => s.view === 'settings');
  const recheck = useOnboardingStore((s) => s.tmuxRecheck);
  const runRecheck = useOnboardingStore((s) => s.recheckTmux);

  if (reason === null || settingsOpen) return null;
  const running = recheck.phase === 'running';
  const outcome = recheckOutcome(recheck, language);

  return (
    <section
      data-testid="tmux-missing-screen"
      aria-labelledby="tmux-missing-title"
      className="absolute inset-0 z-20 flex flex-col overflow-y-auto bg-background"
    >
      <div className="app-drag h-titlebar shrink-0" />
      <div className="mx-auto grid w-full max-w-xl gap-5 px-8 pt-6 pb-10">
        <header className="grid gap-2">
          <div className="flex size-10 items-center justify-center rounded-lg border border-warning/30 bg-warning/8 text-warning [&_svg]:size-[18px]">
            <SquareTerminal />
          </div>
          <h1 id="tmux-missing-title" className="text-lg font-semibold tracking-tight">
            {setup ? t.wsl.title : t.title}
          </h1>
          <p className="text-sm text-muted-foreground">
            {setup ? t.wsl.description : t.description}
          </p>
          <p className="font-mono text-2xs break-words text-subtle-foreground select-text">{reason}</p>
        </header>

        <ol className="grid gap-4">
          {setup ? (
            <Step n={1} title={`${t.wsl.problems[setup.problem]}${setup.distro ? ` (${setup.distro})` : ''}`}>
              <WslInstallPanel installable={setup.installable} />
              <p className="text-xs text-muted-foreground">{t.wsl.commandsStep}</p>
              {setup.commands.map((command, i) => (
                <CopyableCommand key={command} command={command} copyTestId={`wsl-setup-copy-btn-${i}`} />
              ))}
              {setup.problem === 'wsl-missing' || setup.problem === 'no-distro' ? (
                <p className="text-xs text-muted-foreground">{t.wsl.restartHint}</p>
              ) : null}
            </Step>
          ) : null}
          {setup ? null : platform === 'linux' ? (
            <Step n={1} title={t.linux.step}>
              <p className="text-xs text-muted-foreground">{t.linux.hint}</p>
              <p className="text-2xs text-subtle-foreground">{t.linux.debian}</p>
              <CopyableCommand command={LINUX_TMUX_INSTALL_COMMANDS.debian} copyTestId="tmux-install-copy-btn-debian" />
              <p className="text-2xs text-subtle-foreground">{t.linux.fedora}</p>
              <CopyableCommand command={LINUX_TMUX_INSTALL_COMMANDS.fedora} copyTestId="tmux-install-copy-btn-fedora" />
              <p className="text-2xs text-subtle-foreground">{t.linux.arch}</p>
              <CopyableCommand command={LINUX_TMUX_INSTALL_COMMANDS.arch} copyTestId="tmux-install-copy-btn-arch" />
            </Step>
          ) : (
          <>
          <Step n={1} title={t.homebrewStep}>
            <p className="text-xs text-muted-foreground">
              {t.homebrewHint}
              <span className="font-mono">brew --version</span>
              {t.homebrewHintAfter}
            </p>
            <CopyableCommand command={HOMEBREW_INSTALL_COMMAND} copyTestId="homebrew-install-copy-btn" />
          </Step>
          <Step n={2} title={t.tmuxStep}>
            <CopyableCommand command={TMUX_INSTALL_COMMAND} copyTestId="tmux-install-copy-btn" />
          </Step>
          </>
          )}
          <Step n={setup ? 2 : platform === 'linux' ? 2 : 3} title={t.recheckStep}>
            <p className="text-xs text-muted-foreground">No restart needed: TermHub looks for tmux again.</p>
            <Button
              className="w-fit"
              data-testid="tmux-recheck-btn"
              disabled={running}
              aria-busy={running}
              onClick={() => void runRecheck()}
            >
              {running ? <Loader2 className="animate-spin" /> : <RefreshCw />}
              {running ? t.checking : t.checkAgain}
            </Button>
            {outcome ? (
              <p
                role="status"
                data-testid="tmux-recheck-result"
                data-available={outcome.available ? 'true' : 'false'}
                {...(outcome.errorCode ? { 'data-error-code': outcome.errorCode } : {})}
                className={cn(
                  'flex items-start gap-1.5 text-xs break-words select-text',
                  outcome.errorCode ? 'text-destructive' : 'text-muted-foreground',
                )}
              >
                <AlertTriangle className="mt-px size-3 shrink-0" />
                {outcome.message}
              </p>
            ) : null}
          </Step>
        </ol>
      </div>
    </section>
  );
}

/** Confirmation after "Check again" found tmux (the missing screen is gone then). */
export function TmuxFoundNotice() {
  const t = useMessages().onboarding.tmuxMissing;
  const language = useLanguage();
  const recheck = useOnboardingStore((s) => s.tmuxRecheck);
  const dismissed = useOnboardingStore((s) => s.tmuxFoundNoticeDismissed);
  const dismiss = useOnboardingStore((s) => s.dismissTmuxFoundNotice);
  const outcome = recheckOutcome(recheck, language);
  if (dismissed || !outcome?.available) return null;
  return (
    <section
      role="status"
      data-testid="tmux-recheck-result"
      data-available="true"
      className="animate-in fade-in slide-in-from-top-2 absolute top-[calc(var(--spacing-titlebar)+8px)] right-3 z-30 flex w-[min(26rem,calc(100%-1.5rem))] items-start gap-2 rounded-lg border border-success/35 bg-surface px-3.5 py-3 text-sm shadow-(--th-shadow-floating)"
    >
      <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-success" />
      <span className="min-w-0 flex-1 break-words">{outcome.message}</span>
      <IconButton label={t.dismiss} data-testid="tmux-recheck-result-dismiss" onClick={dismiss}>
        <X />
      </IconButton>
    </section>
  );
}
