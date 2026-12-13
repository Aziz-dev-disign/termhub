import { useEffect, useMemo, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import type { SkillContent, SkillEntry, SkillsReady } from '@termhub/shared';
import { MAX_SKILL_CONTENT_BYTES } from '@termhub/shared/constants';
import { AlertTriangle, Binary, Copy, FileWarning, FolderSearch, Info, RotateCw } from 'lucide-react';

import { Button } from '@renderer/components/ui/button';
import { EmptyState } from '@renderer/components/ui/empty-state';
import { errorMessage } from '@renderer/lib/app-error';
import { copyText } from '@renderer/lib/clipboard';
import { formatBytes } from '@renderer/lib/diff-display';
import { formatDateTime } from '@renderer/lib/i18n/format';
import type { Messages } from '@renderer/lib/i18n/messages';
import {
  isInformationalWarning,
  relatedSkills,
  renderableBody,
  sourceText,
  supportingTotal,
} from '@renderer/lib/skills-display';
import { skillKeyOf, type SkillKey } from '@renderer/lib/skills-filter';
import { cn } from '@renderer/lib/utils';
import { useLanguage, useMessages } from '@renderer/stores/language-store';
import { useSkillsStore, type ContentMode, type SkillDetail as DetailState, type SkillsFetchError } from '@renderer/stores/skills-store';

import { SkillMarkdown } from './SkillMarkdown';
import { SkillBadges, useFeedback } from './skills-ui';

type SkillsMessages = Messages['skills'];

interface SkillDetailProps {
  projectId: string | null;
  data: SkillsReady;
  entry: SkillEntry;
  detail: DetailState;
  viewerRef: RefObject<HTMLDivElement | null>;
  /** Esc: focus back to the list. */
  onBackToList: () => void;
  onSelect: (key: SkillKey) => void;
}

/**
 * Detail of ONE skill: metadata, warnings explained, related skills, content
 * (Rendered / Source). Actions are limited to copying and revealing in Finder
 * (D8): there is deliberately no open, edit, delete, install or copy-to-agent.
 */
export function SkillDetail({ projectId, data, entry, detail, viewerRef, onBackToList, onSelect }: SkillDetailProps) {
  const m = useMessages().skills;
  const language = useLanguage();
  const [feedback, showFeedback] = useFeedback();
  const [revealError, setRevealError] = useState<SkillsFetchError | null>(null);
  const reveal = useSkillsStore((s) => s.reveal);
  const reloadDetail = useSkillsStore((s) => s.reloadDetail);
  const mode = useSkillsStore((s) => s.contentMode);
  const setMode = useSkillsStore((s) => s.setContentMode);

  // A new skill: forget the previous reveal error.
  useEffect(() => setRevealError(null), [entry.path, entry.agent, entry.format]);

  const content = detail.key !== null ? detail.content : null;
  const outdated = detail.status === 'loading' && content !== null;

  const copy = (text: string): void => {
    const ok = copyText(text);
    showFeedback(ok ? { kind: 'ok', text: m.detail.copied } : { kind: 'error', text: m.detail.copyFailed });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
    if (event.key === 'Escape' && !event.defaultPrevented) {
      event.preventDefault();
      onBackToList();
    }
  };

  return (
    <div
      ref={viewerRef}
      tabIndex={-1}
      data-testid="skill-detail"
      data-name={entry.name}
      data-fingerprint={entry.fingerprint}
      data-outdated={outdated ? 'true' : 'false'}
      aria-label={m.detail.label}
      aria-busy={detail.status === 'loading'}
      onKeyDown={onKeyDown}
      className="flex min-h-0 min-w-0 flex-1 flex-col outline-none"
    >
      <header className="flex shrink-0 flex-col gap-1 border-b border-border-subtle px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="min-w-0 truncate text-sm font-semibold select-text" title={entry.name}>
            {entry.name}
          </h2>
          {entry.invocation ? <span className="min-w-0 shrink truncate font-mono text-xs text-muted-foreground select-text">{entry.invocation}</span> : null}
          <div className="relative ml-auto flex shrink-0 items-center gap-1">
            {feedback ? (
              <span
                data-testid="skills-copy-feedback"
                className={cn(
                  'pointer-events-none absolute right-full mr-2 text-2xs whitespace-nowrap',
                  feedback.kind === 'ok' ? 'text-success' : 'text-destructive',
                )}
              >
                {feedback.text}
              </span>
            ) : null}
            <Button size="sm" variant="outline" data-testid="skill-copy-path" onClick={() => copy(entry.path)}>
              <Copy aria-hidden />
              {m.detail.copyPath}
            </Button>
            <Button
              size="sm"
              variant="outline"
              data-testid="skill-copy-invocation"
              disabled={entry.invocation === null}
              title={entry.invocation ?? m.detail.noInvocation}
              onClick={() => {
                if (entry.invocation) copy(entry.invocation);
              }}
            >
              <Copy aria-hidden />
              {m.detail.copyInvocation}
            </Button>
            <Button
              size="sm"
              variant="outline"
              data-testid="skill-reveal"
              onClick={() => {
                setRevealError(null);
                void reveal(projectId, skillKeyOf(entry)).then(setRevealError);
              }}
            >
              <FolderSearch aria-hidden />
              {m.detail.reveal}
            </Button>
          </div>
        </div>
        <SkillBadges entry={entry} firstIndexing={data.indexedBefore === null} className="flex-wrap" />
        {revealError ? (
          <p role="alert" data-testid="skill-reveal-error" className="text-xs text-destructive">
            {m.detail.revealFailed(errorMessage(revealError, language))}
          </p>
        ) : null}
      </header>

      {outdated ? (
        <p role="status" data-testid="skill-updating" className="shrink-0 border-b border-border-subtle bg-surface-2 px-3 py-1 text-2xs text-muted-foreground">
          {m.detail.updating}
        </p>
      ) : null}

      <div className={cn('min-h-0 flex-1 overflow-y-auto', outdated && 'opacity-45')}>
        <Metadata entry={entry} />
        <Warnings entry={entry} />
        <Related entry={entry} data={data} onSelect={onSelect} />
        <section className="border-t border-border-subtle px-3 py-2">
          <div className="mb-1.5 flex items-center gap-2">
            <h3 className="text-2xs font-semibold tracking-wide text-muted-foreground uppercase">{m.detail.contentTitle}</h3>
            <ModeToggle mode={mode} onChange={setMode} />
            <span className="min-w-0 truncate text-2xs text-subtle-foreground" title={m.detail.untrusted}>
              {m.detail.untrusted}
            </span>
          </div>
          <div className={cn(outdated && 'pointer-events-none')}>
            <ContentBody detail={detail} content={content} mode={mode} onRetry={() => reloadDetail(projectId)} />
          </div>
        </section>
      </div>
      <span className="sr-only" aria-live="polite">
        {feedback?.text ?? ''}
      </span>
    </div>
  );
}

function ModeToggle({ mode, onChange }: { mode: ContentMode; onChange: (mode: ContentMode) => void }) {
  const m = useMessages().skills.detail;
  const segment = (value: ContentMode, label: string): ReactNode => (
    <span
      className={cn(
        'rounded-xs px-1.5 py-px',
        mode === value ? 'bg-primary/15 text-foreground' : 'text-muted-foreground',
      )}
    >
      {label}
    </span>
  );
  // One button: each press switches between Rendered and Source.
  return (
    <button
      type="button"
      data-testid="skill-view-toggle"
      data-mode={mode}
      aria-label={`${m.viewToggle}: ${mode === 'rendered' ? m.modeRendered : m.modeSource}`}
      aria-pressed={mode === 'source'}
      onClick={() => onChange(mode === 'rendered' ? 'source' : 'rendered')}
      className="app-no-drag flex h-5 shrink-0 items-center gap-0.5 rounded-sm border border-border p-px text-2xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
    >
      {segment('rendered', m.modeRendered)}
      {segment('source', m.modeSource)}
    </button>
  );
}

function Row({ label, children, testId }: { label: string; children: ReactNode; testId?: string }) {
  return (
    <>
      <dt className="text-subtle-foreground">{label}</dt>
      <dd data-testid={testId} className="min-w-0 text-foreground/90 [overflow-wrap:anywhere]">
        {children}
      </dd>
    </>
  );
}

function Metadata({ entry }: { entry: SkillEntry }) {
  const m = useMessages().skills;
  const language = useLanguage();
  const agent = m.agents[entry.agent];
  const files = entry.supportingFiles;
  const total = supportingTotal(files);
  return (
    <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 px-3 py-2 text-xs">
      <Row label={m.detail.agent}>{agent}</Row>
      <Row label={m.detail.format}>{m.formats[entry.format]}</Row>
      <Row label={m.detail.scope}>{m.scopes[entry.scope]}</Row>
      <Row label={m.detail.compatibility}>
        <span data-testid="skill-compatibility" data-value={entry.compatibility}>
          <span className={cn('font-medium', entry.compatibility === 'confirmed' ? 'text-success' : 'text-muted-foreground')}>
            {m.compatibility[entry.compatibility]}
          </span>
          <span className="block text-2xs text-subtle-foreground">{m.compatibilityExplanations[entry.compatibility](agent)}</span>
        </span>
      </Row>
      <Row label={m.detail.source}>
        <span data-testid="skill-source-status" data-value={entry.source}>
          <span className={cn('font-medium', entry.source === 'detected-locally' && 'text-warning')}>{m.sources[entry.source]}</span>
          <span className="block text-2xs text-subtle-foreground">{m.sourceExplanations[entry.source]}</span>
        </span>
      </Row>
      <Row label={m.detail.invocation}>
        <span className="font-mono select-text">{entry.invocation ?? m.detail.noInvocation}</span>
        <span className="ml-1.5 text-2xs text-subtle-foreground">({m.detail.nameFrom[entry.nameOrigin]})</span>
      </Row>
      <Row label={m.detail.path}>
        <span data-testid="skill-path" className="font-mono select-text">
          {entry.path}
        </span>
      </Row>
      {entry.symlinkTarget !== null ? (
        <Row label={m.detail.symlink}>
          <span data-testid="skill-symlink" className="font-mono select-text">
            {entry.symlinkTarget}
          </span>
        </Row>
      ) : null}
      <Row label={m.detail.modified}>{formatDateTime(language, entry.modifiedAt, { dateStyle: 'medium', timeStyle: 'medium' })}</Row>
      <Row label={m.detail.size}>{formatBytes(entry.size) ?? '—'}</Row>
      <Row label={m.detail.state}>{m.states[entry.state]}</Row>
      <Row label={m.detail.fields}>
        <span className="font-mono">{entry.fields.length > 0 ? entry.fields.join(', ') : m.detail.noFields}</span>
      </Row>
      <Row label={m.detail.supporting}>
        <span data-testid="skill-supporting" data-total={total} data-truncated={files.truncated ? 'true' : 'false'}>
          {total === 0 && !files.truncated ? m.detail.supportingNone : m.detail.supportingCounts(files.scripts, files.references, files.assets, files.other)}
          {files.truncated ? <span className="ml-1.5 text-2xs text-warning">{m.detail.supportingTruncated}</span> : null}
          <span className="block text-2xs text-subtle-foreground">{m.detail.supportingNever}</span>
        </span>
      </Row>
    </dl>
  );
}

function Warnings({ entry }: { entry: SkillEntry }) {
  const m = useMessages().skills;
  if (entry.warnings.length === 0) return null;
  return (
    <section className="border-t border-border-subtle px-3 py-2">
      <h3 className="mb-1 text-2xs font-semibold tracking-wide text-muted-foreground uppercase">{m.detail.warningsTitle(entry.warnings.length)}</h3>
      <ul className="flex flex-col gap-1.5">
        {entry.warnings.map((warning, index) => {
          const info = isInformationalWarning(warning.code);
          return (
            <li key={`${warning.code}:${index}`} data-testid="skill-warning" data-code={warning.code} className="flex gap-2 text-xs">
              {info ? (
                <Info aria-hidden className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
              ) : (
                <AlertTriangle aria-hidden className="mt-0.5 size-3.5 shrink-0 text-warning" />
              )}
              <span className="min-w-0">
                <span className="font-medium">{m.warnings[warning.code]}</span>
                {warning.detail ? <span className="ml-1.5 font-mono text-2xs text-muted-foreground select-text">{warning.detail}</span> : null}
                <span className="block text-2xs text-subtle-foreground">{m.warningExplanations[warning.code]}</span>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Related({ entry, data, onSelect }: { entry: SkillEntry; data: SkillsReady; onSelect: (key: SkillKey) => void }) {
  const m = useMessages().skills;
  const related = relatedSkills(entry, data.entries);
  if (related.length === 0) return null;
  return (
    <section className="border-t border-border-subtle px-3 py-2">
      <h3 className="mb-1 text-2xs font-semibold tracking-wide text-muted-foreground uppercase">{m.detail.relatedTitle}</h3>
      <ul className="flex flex-col gap-1">
        {related.map((item) => (
          <li key={`${item.kind}:${item.key}`} className="text-xs">
            <button
              type="button"
              data-testid="skill-related"
              data-kind={item.kind}
              data-target-key={item.key}
              title={m.detail.relatedExplanations[item.kind]}
              onClick={() => onSelect(item.key)}
              className="app-no-drag flex max-w-full items-baseline gap-1.5 rounded-sm px-1 text-left outline-none hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              <span className={cn('shrink-0 text-2xs', item.kind === 'shadowed-by' ? 'text-warning' : 'text-muted-foreground')}>
                {m.detail.related[item.kind]}
              </span>
              <span className="shrink-0 font-medium text-primary">{item.entry.name}</span>
              <span className="min-w-0 truncate text-2xs text-subtle-foreground">
                {m.agents[item.entry.agent]} · {m.scopes[item.entry.scope]} · {item.entry.path}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function ContentState({ kind, children }: { kind: string; children: ReactNode }) {
  return (
    <div data-testid="skill-content-state" data-kind={kind} className="flex min-h-32 items-center justify-center">
      {children}
    </div>
  );
}

function ContentBody({
  detail,
  content,
  mode,
  onRetry,
}: {
  detail: DetailState;
  content: SkillContent | null;
  mode: ContentMode;
  onRetry: () => void;
}) {
  const m = useMessages().skills;
  const language = useLanguage();
  const retry = (
    <Button size="sm" variant="outline" onClick={onRetry} data-testid="skill-content-retry">
      <RotateCw aria-hidden />
      {m.content.retry}
    </Button>
  );

  if (detail.status === 'error' && detail.error) {
    const text = detail.error.code === 'STALE_RETRY' ? m.content.staleRetry : errorMessage(detail.error, language);
    return (
      <ContentState kind="error">
        <EmptyState tone="destructive" icon={<AlertTriangle />} title={m.content.error.title} description={<span className="select-text">{text}</span>} actions={retry} />
      </ContentState>
    );
  }
  if (!content) {
    return (
      <ContentState kind="loading">
        <span className="text-xs text-subtle-foreground">{m.content.loading}</span>
      </ContentState>
    );
  }
  return <ContentView content={content} mode={mode} m={m} retry={retry} />;
}

function ContentView({ content, mode, m, retry }: { content: SkillContent; mode: ContentMode; m: SkillsMessages; retry: ReactNode }) {
  switch (content.kind) {
    case 'too-large':
      return (
        <ContentState kind="too-large">
          <EmptyState tone="warning" icon={<FileWarning />} title={m.content.tooLarge.title} description={m.content.tooLarge.description(formatBytes(content.size) ?? '—')} />
        </ContentState>
      );
    case 'binary':
      return (
        <ContentState kind="binary">
          <EmptyState icon={<Binary />} title={m.content.binary.title} description={m.content.binary.description} />
        </ContentState>
      );
    case 'stale':
      return (
        <ContentState kind="stale">
          <EmptyState tone="warning" icon={<RotateCw />} title={m.content.stale.title} description={m.content.stale.description} />
        </ContentState>
      );
    case 'error':
      return (
        <ContentState kind="error">
          <EmptyState tone="destructive" icon={<AlertTriangle />} title={m.content.error.title} description={<span className="select-text">{m.content.error.description(m.content.errorReasons[content.message] ?? content.message)}</span>} actions={retry} />
        </ContentState>
      );
    case 'markdown':
      return <MarkdownContent content={content} mode={mode} m={m} />;
  }
}

function Note({ testId, children }: { testId: string; children: ReactNode }) {
  return (
    <p data-testid={testId} className="mb-1.5 rounded-sm border border-warning/25 bg-warning/8 px-2 py-1 text-2xs text-foreground/85">
      {children}
    </p>
  );
}

function MarkdownContent({ content, mode, m }: { content: Extract<SkillContent, { kind: 'markdown' }>; mode: ContentMode; m: SkillsMessages }) {
  const rendered = useMemo(() => renderableBody(content.body), [content.body]);
  const source = useMemo(() => sourceText(content), [content]);
  const notes = (
    <>
      {content.truncated ? <Note testId="skill-content-truncated">{m.content.truncated(formatBytes(MAX_SKILL_CONTENT_BYTES) ?? '')}</Note> : null}
      {content.invalidUtf8 ? <Note testId="skill-content-invalid-utf8">{m.content.invalidUtf8}</Note> : null}
    </>
  );
  if (mode === 'source') {
    return (
      <>
        {notes}
        <pre
          data-testid="skill-source"
          className="overflow-x-auto rounded-md border border-border-subtle bg-surface-2 p-2.5 font-mono text-xs leading-relaxed whitespace-pre-wrap text-foreground/90 select-text [overflow-wrap:anywhere]"
        >
          {source}
        </pre>
      </>
    );
  }
  return (
    <>
      {notes}
      {rendered.capped ? <Note testId="skill-render-capped">{m.content.renderCapped}</Note> : null}
      {content.body.trim().length === 0 ? (
        <ContentState kind="empty">
          <span className="text-xs text-subtle-foreground">{m.content.empty}</span>
        </ContentState>
      ) : (
        <SkillMarkdown fingerprint={content.fingerprint} text={rendered.text} />
      )}
    </>
  );
}
