import { useEffect, useMemo, useState } from 'react';
import type { ShellHistoryEntry } from '@termhub/shared';
import { Check, Clipboard, History, RefreshCw, TextCursorInput, Trash2, X } from 'lucide-react';

import { Button } from '@renderer/components/ui/button';
import { EmptyState } from '@renderer/components/ui/empty-state';
import { IconButton } from '@renderer/components/ui/icon-button';
import type { PaneSession } from '@renderer/hooks/use-shown-session';
import { formatRelative } from '@renderer/lib/i18n/format';
import { copyText } from '@renderer/lib/clipboard';
import { terminalActions } from '@renderer/lib/terminal-registry';
import { cn } from '@renderer/lib/utils';
import { useLanguage, useMessages } from '@renderer/stores/language-store';
import { useShellHistoryStore } from '@renderer/stores/shell-history-store';
import { useUiStore } from '@renderer/stores/ui-store';

const POLL_MS = 2000;

/**
 * Commands run in the ACTIVE pane's shell session, as recorded by the shell
 * itself. "Insert" puts a command on the prompt like a paste: it is NEVER
 * run by this panel (no Enter is sent), so the user reviews it first.
 */
export function ShellHistoryPanel({ pane }: { pane: PaneSession | null }) {
  const m = useMessages().shellHistory;
  const lang = useLanguage();
  const record = pane?.record ?? null;
  const sessionId = record?.agentType === 'shell' ? record.id : null;
  const closeHistory = useUiStore((s) => s.closeHistory);
  const { listing, loading, error, show, refresh, clear } = useShellHistoryStore();
  const [filter, setFilter] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    void show(sessionId);
    setConfirming(false);
    setFilter('');
    return () => {
      void show(null);
    };
  }, [sessionId, show]);

  useEffect(() => {
    if (sessionId === null) return;
    const timer = setInterval(() => {
      setNow(Date.now());
      void refresh();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [sessionId, refresh]);

  const current = listing && listing.sessionId === sessionId ? listing : null;
  const shown = useMemo(() => {
    const entries = current?.entries ?? [];
    const q = filter.trim().toLowerCase();
    return q === '' ? entries : entries.filter((e) => e.command.toLowerCase().includes(q) || e.cwd.toLowerCase().includes(q));
  }, [current, filter]);
  const canInsert = pane?.state === 'attached' && pane.paneId !== undefined;

  const insert = (entry: ShellHistoryEntry): void => {
    if (!pane) return;
    terminalActions(pane.paneId)?.insert(entry.command);
  };
  const copy = (entry: ShellHistoryEntry): void => {
    if (copyText(entry.command)) {
      setCopiedId(entry.id);
      setTimeout(() => setCopiedId((id) => (id === entry.id ? null : id)), 1500);
    }
  };

  const body = (() => {
    if (!record) return <EmptyState className="w-full" icon={<History />} title={m.empty.noSession.title} description={m.empty.noSession.description} />;
    if (record.agentType !== 'shell') return <EmptyState className="w-full" icon={<History />} title={m.empty.notShell.title} description={m.empty.notShell.description} />;
    if (!current) {
      if (error) return <p role="alert" className="px-3 py-3 text-xs text-destructive">{m.error(error)}</p>;
      return <p data-testid="history-loading" className="px-3 py-3 text-xs text-muted-foreground">{m.loading}</p>;
    }
    if (current.status === 'not-recorded')
      return <EmptyState className="w-full" icon={<History />} title={m.empty.notRecorded.title} description={m.empty.notRecorded.description} />;
    if (current.status === 'unsupported-shell')
      return <EmptyState className="w-full" icon={<History />} title={m.empty.unsupported.title} description={m.empty.unsupported.description} />;
    if (current.entries.length === 0)
      return <EmptyState className="w-full" icon={<History />} title={m.empty.none.title} description={m.empty.none.description} />;
    return (
      <>
        {error ? <p role="alert" className="border-b border-destructive/30 bg-destructive/8 px-3 py-2 text-xs text-destructive">{m.error(error)}</p> : null}
        <ul data-testid="history-list" className="min-h-0 flex-1 overflow-y-auto">
          {shown.length === 0 ? <li className="px-3 py-3 text-xs text-muted-foreground">{m.noMatch}</li> : null}
          {shown.map((entry) => (
            <li key={entry.id} data-testid="history-entry" data-exit-code={entry.exitCode ?? ''} className="group border-b border-border-subtle px-3 py-2">
              <div className="flex items-start gap-2">
                <span
                  className={cn('mt-1 size-1.5 shrink-0 rounded-full', entry.exitCode === null ? 'bg-primary' : entry.exitCode === 0 ? 'bg-success' : 'bg-destructive')}
                  title={entry.exitCode === null ? m.running : entry.exitCode === 0 ? m.exitOk : m.exitFail(entry.exitCode)}
                />
                <code data-testid="history-command" className="min-w-0 flex-1 font-mono text-xs break-words whitespace-pre-wrap select-text">
                  {entry.command}
                </code>
              </div>
              <div className="mt-1 flex items-center gap-2 pl-3.5">
                <span className="min-w-0 flex-1 truncate font-mono text-2xs text-subtle-foreground" title={entry.cwd}>
                  {entry.cwd}
                </span>
                <span className="shrink-0 text-2xs text-subtle-foreground">
                  {entry.exitCode === null ? m.running : formatRelative(lang, entry.startedAt - now)}
                </span>
                <Button size="sm" variant="outline" data-testid="history-insert" disabled={!canInsert} title={canInsert ? m.insertTitle : m.notAttached} onClick={() => insert(entry)}>
                  <TextCursorInput aria-hidden />
                  {m.insert}
                </Button>
                <IconButton label={copiedId === entry.id ? m.copied : m.copy} data-testid="history-copy" onClick={() => copy(entry)}>
                  {copiedId === entry.id ? <Check /> : <Clipboard />}
                </IconButton>
              </div>
            </li>
          ))}
          {current.truncated ? <li className="px-3 py-2 text-2xs text-subtle-foreground">{m.more}</li> : null}
        </ul>
      </>
    );
  })();

  return (
    <aside
      data-testid="history-panel"
      data-session-id={sessionId ?? undefined}
      aria-label={m.title}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented) {
          event.preventDefault();
          closeHistory();
        }
      }}
      className="flex w-[360px] max-w-[45%] min-w-[280px] shrink-0 flex-col border-l border-border-subtle bg-background outline-none"
    >
      <header className="flex h-9 shrink-0 items-center gap-2 border-b border-border-subtle px-3">
        <History className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <h2 className="min-w-0 flex-1 truncate text-sm font-medium">{m.title}</h2>
        {sessionId !== null ? (
          <>
            <IconButton label={m.refresh} data-testid="history-refresh" disabled={loading} onClick={() => void refresh()}>
              <RefreshCw />
            </IconButton>
            <IconButton label={m.clearTitle} data-testid="history-clear" disabled={!current || current.entries.length === 0} onClick={() => setConfirming(true)}>
              <Trash2 />
            </IconButton>
          </>
        ) : null}
        <IconButton label={m.close} data-testid="history-close" onClick={closeHistory}>
          <X />
        </IconButton>
      </header>
      {confirming ? (
        <div data-testid="history-confirm" role="alertdialog" className="flex flex-col gap-2 border-b border-border-subtle bg-surface px-3 py-2">
          <p className="text-xs">{m.clearConfirm}</p>
          <div className="flex gap-2">
            <Button size="sm" variant="destructive" data-testid="history-confirm-yes" onClick={() => void clear().then(() => setConfirming(false))}>
              {m.clearConfirmYes}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setConfirming(false)}>
              {m.clearConfirmNo}
            </Button>
          </div>
        </div>
      ) : null}
      {sessionId !== null && current && current.status === 'supported' ? (
        <div className="border-b border-border-subtle px-3 py-2">
          <input
            data-testid="history-filter"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder={m.search}
            aria-label={m.search}
            className="h-7 w-full rounded-md border border-border bg-surface px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
          />
          <p className="mt-1.5 text-2xs text-subtle-foreground">{m.insertHint}</p>
        </div>
      ) : null}
      {body}
    </aside>
  );
}
