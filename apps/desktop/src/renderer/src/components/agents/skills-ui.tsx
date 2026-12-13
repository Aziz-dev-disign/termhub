import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';
import type { SkillEntry } from '@termhub/shared';

import { skillBadges, type BadgeTone, type SkillBadge } from '@renderer/lib/skills-display';
import { cn } from '@renderer/lib/utils';
import { useMessages } from '@renderer/stores/language-store';

const TONE_CLASS: Record<BadgeTone, string> = {
  neutral: 'border-border text-muted-foreground',
  primary: 'border-primary/40 bg-primary/12 text-primary',
  success: 'border-success/35 bg-success/10 text-success',
  warning: 'border-warning/35 bg-warning/10 text-warning',
  destructive: 'border-destructive/35 bg-destructive/10 text-destructive',
};

/** One small status chip (list rows, detail header). */
export function Chip({ tone, title, children, testId }: { tone: BadgeTone; title?: string; children: string; testId?: string }) {
  return (
    <span
      data-testid={testId}
      title={title}
      className={cn('inline-flex h-4 shrink-0 items-center rounded-xs border px-1 text-2xs leading-none font-medium whitespace-nowrap', TONE_CLASS[tone])}
    >
      {children}
    </span>
  );
}

function badgeText(badge: SkillBadge, entry: SkillEntry, m: ReturnType<typeof useMessages>['skills']): string {
  switch (badge.id) {
    case 'warnings':
      return m.badges.warnings(badge.count ?? entry.warnings.length);
    case 'state':
      return m.states[entry.state];
    default:
      return m.badges[badge.id];
  }
}

/** The badges of a skill (legacy command, experimental, inferred, duplicate / shadowed, new / modified, warnings, state). */
/**
 * `max`: at most this many chips; the rest is summarised by a "+n" chip whose
 * title lists them (list rows: never clipped, whatever the language).
 */
export function SkillBadges({
  entry,
  className,
  firstIndexing = false,
  max,
}: {
  entry: SkillEntry;
  className?: string;
  firstIndexing?: boolean;
  max?: number;
}) {
  const m = useMessages().skills;
  const badges = skillBadges(entry, firstIndexing);
  if (badges.length === 0) return null;
  const limit = max !== undefined && badges.length > max ? Math.max(1, max - 1) : badges.length;
  const shown = badges.slice(0, limit);
  const hidden = badges.slice(limit);
  return (
    <span className={cn('flex shrink-0 items-center gap-1', className)}>
      {shown.map((badge) => (
        <Chip key={badge.id} tone={badge.tone} title={m.badgeTitles[badge.id]} testId={`skill-badge-${badge.id}`}>
          {badgeText(badge, entry, m)}
        </Chip>
      ))}
      {hidden.length > 0 ? (
        <Chip tone="neutral" title={hidden.map((badge) => badgeText(badge, entry, m)).join(' · ')} testId="skill-badge-more">
          {`+${hidden.length}`}
        </Chip>
      ) : null}
    </span>
  );
}

/** Copy feedback shown next to the buttons (and announced). */
export type Feedback = { kind: 'ok'; text: string } | { kind: 'error'; text: string } | null;

export function useFeedback(): [Feedback, (next: Feedback) => void] {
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

const LIST_WIDTH = { min: 240, maxRatio: 0.6 } as const;
export const SKILLS_LIST_INITIAL_WIDTH = 360;

/** Vertical splitter between the list and the detail: drag, or ←/→ when focused (same as Changes). */
export function Splitter({
  containerRef,
  width,
  onResize,
}: {
  containerRef: RefObject<HTMLDivElement | null>;
  width: number;
  onResize: (width: number) => void;
}) {
  const clamp = (value: number): number => {
    const total = containerRef.current?.clientWidth ?? 1000;
    return Math.round(Math.min(Math.max(value, LIST_WIDTH.min), Math.max(LIST_WIDTH.min, total * LIST_WIDTH.maxRatio)));
  };
  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = width;
    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);
    const move = (e: globalThis.PointerEvent): void => onResize(clamp(startWidth + e.clientX - startX));
    const up = (): void => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', up);
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', up);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      onResize(clamp(width + (event.key === 'ArrowRight' ? 24 : -24)));
    }
  };
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-valuenow={width}
      tabIndex={0}
      data-testid="skills-splitter"
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      className="app-no-drag -ml-px w-1 shrink-0 cursor-col-resize bg-transparent outline-none hover:bg-primary/30 focus-visible:bg-primary/40"
    />
  );
}
