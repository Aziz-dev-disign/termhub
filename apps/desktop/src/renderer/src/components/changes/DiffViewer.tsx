import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import type { ChangeEntry, ChangesRepository, DiffHunk, DiffLine } from '@termhub/shared';
import { MAX_DIFF_LINES } from '@termhub/shared/constants';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Binary,
  ChevronDown,
  Copy,
  FileDiff,
  FolderSearch,
  GitMerge,
  RotateCw,
} from 'lucide-react';

import { Button } from '@renderer/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@renderer/components/ui/dropdown-menu';
import { EmptyState } from '@renderer/components/ui/empty-state';
import { IconButton } from '@renderer/components/ui/icon-button';
import { errorMessage } from '@renderer/lib/app-error';
import { copyText } from '@renderer/lib/clipboard';
import {
  absolutePath,
  baseAttribute,
  baseLabel,
  canReveal,
  diffBase,
  diffSummary,
  formatBytes,
  formatLineNumber,
  gutterDigits,
  hunkCopyText,
  lineDisplayText,
  lineType,
  type BaseLabel,
  type ShownDiff,
  type ViewerKind,
} from '@renderer/lib/diff-display';
import type { Messages } from '@renderer/lib/i18n/messages';
import { cn } from '@renderer/lib/utils';
import { useChangesStore, type ChangesFetchError, type DiffState } from '@renderer/stores/changes-store';
import { useLanguage, useMessages } from '@renderer/stores/language-store';

import { LineCounts, StatusLetter } from './changes-ui';

type ChangesMessages = Messages['changes'];

function baseText(label: BaseLabel, t: ChangesMessages['diff']['base']): string {
  switch (label.key) {
    case 'indexVsHead':
      return t.indexVsHead(label.oid);
    case 'indexVsEmpty':
      return t.indexVsEmpty;
    case 'worktreeVsIndex':
      return t.worktreeVsIndex;
    case 'untracked':
      return t.untracked;
  }
}

/** Copy feedback shown next to the buttons (and announced). */
type Feedback = { kind: 'ok'; text: string } | { kind: 'error'; text: string } | null;

function useFeedback(): [Feedback, (next: Feedback) => void] {
  const [feedback, setFeedback] = useState<Feedback>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const show = (next: Feedback): void => {
    clearTimeout(timer.current);
    setFeedback(next);
    if (next) timer.current = setTimeout(() => setFeedback(null), 2000);
  };
  return [feedback, show];
}

interface DiffViewerProps {
  projectId: string;
  repo: ChangesRepository;
  entry: ChangeEntry;
  diffState: DiffState;
  viewerRef: RefObject<HTMLDivElement | null>;
  /** Esc: focus back to the list. */
  onBackToList: () => void;
  onStep: (delta: 1 | -1) => void;
  hasPrevious: boolean;
  hasNext: boolean;
}

/**
 * Unified diff of ONE entry (staged and unstaged versions of a file are
 * separate entries, each with its own base). Actions are limited to copying
 * (paths, hunks) and revealing in Finder: there is deliberately no "open".
 */
export function DiffViewer({
  projectId,
  repo,
  entry,
  diffState,
  viewerRef,
  onBackToList,
  onStep,
  hasPrevious,
  hasNext,
}: DiffViewerProps) {
  const m = useMessages().changes;
  const language = useLanguage();
  const [feedback, showFeedback] = useFeedback();
  const [revealError, setRevealError] = useState<ChangesFetchError | null>(null);
  const reveal = useChangesStore((s) => s.reveal);
  const reloadDiff = useChangesStore((s) => s.reloadDiff);

  // A new file: forget the previous reveal error.
  useEffect(() => setRevealError(null), [entry.area, entry.path]);

  const diff = diffState.diff;
  const updating = diffState.status === 'loading' && diff !== null;
  const base = diffBase(diff);
  const viewerKind: ViewerKind =
    diffState.status === 'error' ? 'error' : diff ? diff.kind : 'loading';
  const summary = diff?.kind === 'text' ? diffSummary(diff.hunks) : null;
  const lines = entry.lines ?? (summary ? { added: summary.added, deleted: summary.deleted } : null);
  const revealable = canReveal(entry);

  // `container`: inside the Copy ▾ menu, the temporary textarea must live in the
  // menu content, otherwise its focus trap pulls focus back and the copy is empty.
  const copy = (text: string, done: string, container?: HTMLElement | null): void => {
    const ok = copyText(text, document, container);
    showFeedback(ok ? { kind: 'ok', text: done } : { kind: 'error', text: m.diff.copyFailed });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    // Keys from portaled menus (Copy ▾) bubble through React: they are not ours.
    if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
    if (event.key === 'Escape' && !event.defaultPrevented) {
      event.preventDefault();
      onBackToList();
    } else if (event.altKey && !event.metaKey && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      onStep(event.key === 'ArrowDown' ? 1 : -1);
    }
  };

  return (
    <div
      ref={viewerRef}
      tabIndex={-1}
      data-testid="diff-viewer"
      data-kind={viewerKind}
      data-base={baseAttribute(base)}
      data-path={entry.path}
      data-area={entry.area}
      data-outdated={updating ? 'true' : 'false'}
      aria-label={m.diff.label}
      aria-busy={diffState.status === 'loading'}
      onKeyDown={onKeyDown}
      className="flex min-h-0 min-w-0 flex-1 flex-col outline-none"
    >
      <header className="flex shrink-0 flex-col gap-1 border-b border-border-subtle px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <StatusLetter entry={entry} />
          <span data-testid="diff-path" className="min-w-0 flex-1 truncate font-mono text-sm select-text" title={entry.path}>
            {entry.path}
          </span>
          <div className="relative flex shrink-0 items-center gap-1">
            {feedback ? (
              // Absolutely positioned: showing / hiding it must not move the
              // Copy button (its open menu would follow the shift).
              <span
                className={cn(
                  'pointer-events-none absolute right-full mr-2 text-2xs whitespace-nowrap',
                  feedback.kind === 'ok' ? 'text-success' : 'text-destructive',
                )}
                data-testid="changes-copy-feedback"
              >
                {feedback.text}
              </span>
            ) : null}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="outline" data-testid="changes-copy-path" aria-label={m.diff.copyMenu}>
                  <Copy aria-hidden />
                  {m.diff.copy}
                  <ChevronDown aria-hidden className="size-3" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  data-testid="changes-copy-relative"
                  onSelect={(event) => copy(entry.path, m.diff.copied, event.currentTarget as HTMLElement)}
                >
                  {m.diff.copyRelative}
                </DropdownMenuItem>
                <DropdownMenuItem
                  data-testid="changes-copy-absolute"
                  onSelect={(event) =>
                    copy(absolutePath(repo.root, entry.path), m.diff.copied, event.currentTarget as HTMLElement)
                  }
                >
                  {m.diff.copyAbsolute}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button
              size="sm"
              variant="outline"
              data-testid="changes-reveal"
              disabled={!revealable}
              title={revealable ? m.diff.reveal : m.diff.revealNotOnDisk}
              onClick={() => {
                setRevealError(null);
                void reveal(projectId, { area: entry.area, path: entry.path }).then(setRevealError);
              }}
            >
              <FolderSearch aria-hidden />
              {m.diff.reveal}
            </Button>
            <IconButton label={m.diff.previous} data-testid="changes-previous" disabled={!hasPrevious} onClick={() => onStep(-1)}>
              <ArrowUp />
            </IconButton>
            <IconButton label={m.diff.next} data-testid="changes-next" disabled={!hasNext} onClick={() => onStep(1)}>
              <ArrowDown />
            </IconButton>
          </div>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
          {base ? (
            <span data-testid="diff-base" title={m.diff.baseTitle} className="rounded-xs bg-surface-2 px-1.5 font-mono text-2xs">
              {baseText(baseLabel(base), m.diff.base)}
            </span>
          ) : null}
          <span className="text-subtle-foreground">{m.areas[entry.area]}</span>
          {lines ? <LineCounts lines={lines} /> : null}
          {entry.originalPath ? (
            <span className="min-w-0 truncate font-mono text-2xs" title={`${entry.originalPath} → ${entry.path}`}>
              {entry.kind === 'copied'
                ? m.diff.copiedFrom(entry.originalPath, entry.path)
                : m.diff.renamed(entry.originalPath, entry.path)}
            </span>
          ) : null}
        </div>
        {revealError ? (
          <p role="alert" data-testid="changes-reveal-error" className="text-xs text-destructive">
            {m.diff.revealFailed(errorMessage(revealError, language))}
          </p>
        ) : null}
      </header>

      {updating ? (
        <p role="status" data-testid="diff-updating" className="shrink-0 border-b border-border-subtle bg-surface-2 px-3 py-1 text-2xs text-muted-foreground">
          {m.diff.updating}
        </p>
      ) : null}

      <div className={cn('flex min-h-0 flex-1 flex-col', updating && 'pointer-events-none opacity-45')}>
        <DiffBody
          entry={entry}
          diffState={diffState}
          diff={diff}
          onRetry={() => reloadDiff(projectId)}
          onCopyHunk={(hunk) => copy(hunkCopyText(hunk), m.diff.hunkCopied)}
        />
      </div>
      <span className="sr-only" aria-live="polite">
        {feedback?.text ?? ''}
      </span>
    </div>
  );
}

interface DiffBodyProps {
  entry: ChangeEntry;
  diffState: DiffState;
  diff: ShownDiff | null;
  onRetry: () => void;
  onCopyHunk: (hunk: DiffHunk) => void;
}

function Panel({ testId, children }: { testId: string; children: ReactNode }) {
  return (
    <div data-testid={testId} className="flex min-h-0 flex-1 items-center justify-center overflow-auto">
      {children}
    </div>
  );
}

function DiffBody({ entry, diffState, diff, onRetry, onCopyHunk }: DiffBodyProps) {
  const m = useMessages().changes;
  const language = useLanguage();

  if (diffState.status === 'error' && diffState.error) {
    const text =
      diffState.error.code === 'STALE_RETRY' ? m.diff.staleRetry : m.diff.failed(errorMessage(diffState.error, language));
    return (
      <Panel testId="diff-error">
        <EmptyState
          tone="destructive"
          icon={<AlertTriangle />}
          title={m.diff.error.title}
          description={<span className="select-text">{text}</span>}
          actions={
            <Button size="sm" variant="outline" onClick={onRetry} data-testid="diff-retry">
              <RotateCw aria-hidden />
              {m.diff.retry}
            </Button>
          }
        />
      </Panel>
    );
  }

  if (!diff) return <DiffSkeleton />;

  switch (diff.kind) {
    case 'binary':
      return (
        <Panel testId="diff-binary">
          <EmptyState icon={<Binary />} title={m.diff.binary.title} description={m.diff.binary.description} />
        </Panel>
      );
    case 'too-large':
      return (
        <Panel testId="diff-too-large">
          <EmptyState
            tone="warning"
            icon={<FileDiff />}
            title={m.diff.tooLarge.title}
            description={m.diff.tooLarge.description(formatBytes(diff.bytes))}
          />
        </Panel>
      );
    case 'conflict':
      return (
        <Panel testId="diff-conflict">
          <EmptyState
            tone="destructive"
            icon={<GitMerge />}
            title={m.diff.conflict.title(m.conflicts[diff.conflict])}
            description={m.diff.conflict.description}
          />
        </Panel>
      );
    case 'error':
      return (
        <Panel testId="diff-error">
          <EmptyState
            tone="destructive"
            icon={<AlertTriangle />}
            title={m.diff.error.title}
            description={<span className="select-text">{m.diff.error.description(diff.reason)}</span>}
            actions={
              <Button size="sm" variant="outline" onClick={onRetry} data-testid="diff-retry">
                <RotateCw aria-hidden />
                {m.diff.retry}
              </Button>
            }
          />
        </Panel>
      );
    case 'text':
      return <TextDiff entry={entry} diff={diff} onCopyHunk={onCopyHunk} />;
  }
}

function DiffSkeleton() {
  const m = useMessages().changes;
  return (
    <div data-testid="diff-loading" aria-label={m.diff.loading} className="flex flex-col gap-2 p-4">
      {[72, 55, 88, 40, 64, 30].map((width, i) => (
        <div key={i} className="h-3 animate-pulse rounded-xs bg-surface-3" style={{ width: `${width}%` }} />
      ))}
      <span className="sr-only">{m.diff.loading}</span>
    </div>
  );
}

function Note({ testId, tone = 'info', children }: { testId: string; tone?: 'info' | 'warning'; children: ReactNode }) {
  return (
    <p
      data-testid={testId}
      className={cn(
        'border-b border-border-subtle px-3 py-1 text-2xs',
        tone === 'warning' ? 'bg-warning/8 text-warning' : 'bg-surface-2 text-muted-foreground',
      )}
    >
      {children}
    </p>
  );
}

function TextDiff({
  entry,
  diff,
  onCopyHunk,
}: {
  entry: ChangeEntry;
  diff: Extract<ShownDiff, { kind: 'text' }>;
  onCopyHunk: (hunk: DiffHunk) => void;
}) {
  const m = useMessages().changes;
  const digits = gutterDigits(diff.hunks);
  const gutter = { width: `${digits + 2}ch` };
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {diff.truncated ? (
        <Note testId="diff-truncated" tone="warning">
          {m.diff.truncated(MAX_DIFF_LINES)}
        </Note>
      ) : null}
      {diff.modeChange ? <Note testId="diff-mode-change">{m.diff.modeChange(diff.modeChange.from, diff.modeChange.to)}</Note> : null}
      {diff.symlink ? <Note testId="diff-symlink">{m.diff.symlink}</Note> : null}
      {entry.kind === 'type-changed' ? <Note testId="diff-type-changed">{m.diff.typeChanged}</Note> : null}
      {diff.encoding === 'lossy' ? (
        <Note testId="diff-lossy" tone="warning">
          {m.diff.lossy}
        </Note>
      ) : null}
      <div
        data-testid="diff-scroll"
        tabIndex={0}
        aria-label={m.diff.label}
        className="min-h-0 flex-1 overflow-auto font-mono text-xs leading-5 outline-none select-text focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/40"
      >
        {diff.hunks.length === 0 ? (
          <p data-testid="diff-no-content" className="px-3 py-3 font-sans text-sm text-muted-foreground">
            {m.diff.noContentChange}
          </p>
        ) : (
          <div className="min-w-max">
            {diff.hunks.map((hunk, index) => (
              <Hunk key={index} hunk={hunk} gutter={gutter} onCopy={() => onCopyHunk(hunk)} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function Hunk({ hunk, gutter, onCopy }: { hunk: DiffHunk; gutter: { width: string }; onCopy: () => void }) {
  const m = useMessages().changes;
  return (
    <section data-testid="diff-hunk" data-old-start={hunk.oldStart} data-new-start={hunk.newStart}>
      <div className="sticky top-0 z-10 flex items-center gap-2 border-y border-border-subtle bg-surface-2 pr-2 text-info">
        <span className="sticky left-0 flex min-w-0 items-center gap-2 bg-surface-2 py-0.5 pl-3">
          <span className="whitespace-pre text-2xs">{hunk.header}</span>
        </span>
        <button
          type="button"
          data-testid="diff-copy-hunk"
          title={m.diff.copyHunkTitle}
          onClick={onCopy}
          className="app-no-drag sticky right-2 ml-auto flex h-5 items-center gap-1 rounded-sm bg-surface-2 px-1.5 font-sans text-2xs text-muted-foreground outline-none hover:bg-surface-3 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          <Copy aria-hidden className="size-3" />
          {m.diff.copyHunk}
        </button>
      </div>
      {hunk.lines.map((line, index) => (
        <Line key={index} line={line} gutter={gutter} />
      ))}
    </section>
  );
}

const LINE_TONE = {
  context: '',
  added: 'bg-success/10',
  removed: 'bg-destructive/10',
  'no-newline': '',
} as const;

const SIGN: Record<ReturnType<typeof lineType>, string> = { context: ' ', added: '+', removed: '−', 'no-newline': '' };

function Line({ line, gutter }: { line: DiffLine; gutter: { width: string } }) {
  const m = useMessages().changes;
  const type = lineType(line);
  if (line.t === '\\') {
    return (
      <div data-testid="diff-line" data-type={type} className="flex text-subtle-foreground italic">
        <span aria-hidden className="shrink-0 select-none" style={gutter} />
        <span aria-hidden className="shrink-0 select-none" style={gutter} />
        <span className="px-2 font-sans text-2xs">⏎̸ {m.diff.noNewline}</span>
      </div>
    );
  }
  return (
    <div data-testid="diff-line" data-type={type} className={cn('flex', LINE_TONE[type])}>
      <span
        aria-label={line.old !== null ? `${m.diff.oldLine} ${line.old}` : undefined}
        className="sticky left-0 shrink-0 bg-background pr-2 text-right text-subtle-foreground select-none"
        style={gutter}
      >
        {formatLineNumber(line.old)}
      </span>
      <span
        aria-label={line.new !== null ? `${m.diff.newLine} ${line.new}` : undefined}
        className="shrink-0 border-r border-border-subtle pr-2 text-right text-subtle-foreground select-none"
        style={gutter}
      >
        {formatLineNumber(line.new)}
      </span>
      <span
        aria-hidden
        className={cn(
          'w-5 shrink-0 text-center select-none',
          type === 'added' && 'text-success',
          type === 'removed' && 'text-destructive',
        )}
      >
        {SIGN[type]}
      </span>
      <span data-diff-text className="pr-4 whitespace-pre" title={line.cut ? m.diff.cutLine : undefined}>
        {lineDisplayText(line)}
      </span>
    </div>
  );
}
