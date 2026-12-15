import { useEffect, useState, type ReactNode } from 'react';
import type { Field, FieldSource } from '@termhub/shared/inspector';
import { Check, Copy } from 'lucide-react';

import { Badge } from '@renderer/components/ui/badge';
import { IconButton } from '@renderer/components/ui/icon-button';
import { copyText } from '@renderer/lib/clipboard';
import { formatDateTime, formatRelative } from '@renderer/lib/i18n/format';
import { STATE_VARIANT, isStale, sectionStale, sectionTiming } from '@renderer/lib/inspector-display';
import { useLanguage, useMessages } from '@renderer/stores/language-store';

/** Re-renders every `ms` so relative times and the "out of date" marks keep up with the clock. */
export function useNow(ms: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

/** "source: tmux · checked 2 minutes ago" (plain text only). */
export function Provenance({
  sources,
  checkedAt,
  now,
  testId,
}: {
  sources: readonly FieldSource[];
  checkedAt: number | null;
  now: number;
  testId?: string;
}) {
  const m = useMessages().inspector;
  const language = useLanguage();
  const source = sources.map((s) => m.sources[s]).join(', ');
  return (
    <span data-testid={testId} className="text-2xs text-subtle-foreground">
      {m.sourceLabel(source)}
      {checkedAt !== null ? (
        <>
          {' · '}
          <span title={m.checkedAtTitle(formatDateTime(language, checkedAt))}>
            {m.checkedAt(formatRelative(language, checkedAt - now))}
          </span>
        </>
      ) : null}
    </span>
  );
}

export function StaleMark({ id }: { id: string }) {
  const m = useMessages().inspector;
  return (
    <Badge variant="warning" data-testid={`inspector-stale-${id}`} title={m.staleTitle} className="text-2xs">
      {m.stale}
    </Badge>
  );
}

/** Copy button (working directory and tmux name only): a native copy, never anything else. */
export function CopyButton({ text, label, testId }: { text: string; label: string; testId: string }) {
  const m = useMessages().inspector.copy;
  const [feedback, setFeedback] = useState<'ok' | 'error' | null>(null);
  useEffect(() => {
    if (!feedback) return undefined;
    const id = setTimeout(() => setFeedback(null), 1500);
    return () => clearTimeout(id);
  }, [feedback]);
  return (
    <IconButton
      size="sm"
      label={feedback === 'ok' ? m.copied : feedback === 'error' ? m.failed : label}
      data-testid={testId}
      onClick={() => setFeedback(copyText(text) ? 'ok' : 'error')}
    >
      {feedback === 'ok' ? <Check className="text-success" /> : <Copy />}
    </IconButton>
  );
}

interface FieldRowProps<T> {
  /** Test id suffix: `inspector-field-<id>`. */
  id: string;
  label: string;
  field: Field<T>;
  now: number;
  /** The whole snapshot is out of date (a later refresh failed). */
  snapshotStale: boolean;
  /** The section's fields were read at different times / sources: show this row's own. */
  showProvenance: boolean;
  render: (value: T) => ReactNode;
  /** Copy action for available values. */
  actions?: (value: T) => ReactNode;
}

/** One field: its value when available, otherwise its state badge and translated reason. Always its source and time when they differ. */
export function FieldRow<T>({ id, label, field, now, snapshotStale, showProvenance, render, actions }: FieldRowProps<T>) {
  const m = useMessages().inspector;
  const stale = snapshotStale || isStale(field.checkedAt, now);
  return (
    <div
      data-testid={`inspector-field-${id}`}
      data-state={field.state}
      data-stale={stale ? 'true' : undefined}
      className="grid grid-cols-[6.5rem_1fr] gap-x-2 py-1"
    >
      <dt className="text-xs text-subtle-foreground">{label}</dt>
      <dd className="min-w-0 text-xs select-text">
        {field.state === 'available' ? (
          <div className="flex min-w-0 items-start gap-1">
            <div className="min-w-0 flex-1 break-words">{render(field.value)}</div>
            {actions ? actions(field.value) : null}
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <Badge variant={STATE_VARIANT[field.state]} data-testid={`inspector-badge-${id}`}>
              {m.states[field.state]}
            </Badge>
            <span data-testid={`inspector-reason-${id}`} className="text-muted-foreground">
              {m.reasons[field.reason]}
            </span>
          </div>
        )}
        {stale ? (
          <div className="mt-0.5">
            <StaleMark id={id} />
          </div>
        ) : null}
        {showProvenance ? <Provenance sources={[field.source]} checkedAt={field.checkedAt} now={now} /> : null}
      </dd>
    </div>
  );
}

interface SectionProps {
  id: string;
  title: string;
  fields: readonly Field<unknown>[];
  now: number;
  snapshotStale: boolean;
  children: (showProvenance: boolean) => ReactNode;
}

/** A section: title, one source/time line (or per-row lines when they differ), stale mark. */
export function Section({ id, title, fields, now, snapshotStale, children }: SectionProps) {
  const m = useMessages().inspector;
  const timing = sectionTiming(fields);
  const stale = sectionStale(fields, now, snapshotStale);
  return (
    <section
      data-testid={`inspector-section-${id}`}
      data-stale={stale ? 'true' : undefined}
      className="border-b border-border-subtle px-3 py-2"
    >
      <div className="mb-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
        <h3 className="text-2xs font-semibold tracking-wide text-muted-foreground uppercase">{title}</h3>
        {stale ? <StaleMark id={id} /> : null}
      </div>
      {timing.mixed ? (
        <p data-testid={`inspector-differs-${id}`} className="text-2xs text-subtle-foreground">
          {m.fieldsDiffer}
        </p>
      ) : (
        <Provenance sources={timing.sources} checkedAt={timing.checkedAt} now={now} testId={`inspector-provenance-${id}`} />
      )}
      <dl>{children(timing.mixed)}</dl>
    </section>
  );
}
