import { OS } from '@renderer/lib/platform';
import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, CaseSensitive, Regex, X } from 'lucide-react';

import { IconButton } from '@renderer/components/ui/icon-button';
import { cn } from '@renderer/lib/utils';
import type { Messages } from '@renderer/lib/i18n/messages';
import { useMessages } from '@renderer/stores/language-store';

export interface SearchQuery {
  text: string;
  caseSensitive: boolean;
  regex: boolean;
}

export interface SearchResults {
  /** -1 when the highlight limit is exceeded (count is then a lower bound). */
  resultIndex: number;
  resultCount: number;
}

interface TerminalSearchOverlayProps {
  query: SearchQuery;
  results: SearchResults | null;
  /** Set when the regex does not compile. */
  invalid: boolean;
  /** Bumped by the parent to re-focus and select the input (Cmd+F while open). */
  focusSignal: number;
  onQueryChange: (query: SearchQuery) => void;
  onNext: () => void;
  onPrevious: () => void;
  onClose: () => void;
}

function describeResults(
  query: SearchQuery,
  results: SearchResults | null,
  invalid: boolean,
  t: Messages['terminal']['search'],
): string {
  if (query.text === '') return '';
  if (invalid) return t.invalidRegex;
  if (!results || results.resultCount === 0) return t.noResults;
  if (results.resultIndex < 0) return t.manyMatches(results.resultCount);
  return t.position(results.resultIndex + 1, results.resultCount);
}

function ToggleButton({
  pressed,
  label,
  onToggle,
  children,
  testId,
}: {
  pressed: boolean;
  label: string;
  onToggle: () => void;
  children: ReactNode;
  testId: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      data-testid={testId}
      onClick={onToggle}
      className={cn(
        'inline-flex size-5 shrink-0 items-center justify-center rounded-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/60 [&_svg]:size-3.5',
        pressed
          ? 'bg-primary/20 text-primary'
          : 'text-muted-foreground hover:bg-surface-3 hover:text-foreground',
      )}
    >
      {children}
    </button>
  );
}

/**
 * Compact find bar floating over the terminal (xterm SearchAddon).
 * Enter / Shift+Enter: next / previous. Cmd+G / Cmd+Shift+G too. Esc closes.
 */
export function TerminalSearchOverlay({
  query,
  results,
  invalid,
  focusSignal,
  onQueryChange,
  onNext,
  onPrevious,
  onClose,
}: TerminalSearchOverlayProps) {
  const t = useMessages().terminal.search;
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [focusSignal]);

  /**
   * Overlay-wide keys (Esc, Cmd+G / Cmd+Shift+G) are handled on the container
   * so they keep working when focus is on a toggle or next/prev button.
   */
  const onContainerKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    // macOS: ⌘F / ⌘G / ⇧⌘G. Windows, Linux: Ctrl+Shift+F, F3 / Shift+F3.
    const mac = OS === 'mac';
    const meta = mac && event.metaKey && !event.ctrlKey && !event.altKey;
    const findKey = mac ? meta && event.code === 'KeyF' : event.ctrlKey && event.shiftKey && !event.metaKey && !event.altKey && event.code === 'KeyF';
    const nextKey = mac ? meta && event.code === 'KeyG' : event.key === 'F3' && !event.ctrlKey && !event.metaKey && !event.altKey;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    } else if (nextKey) {
      event.preventDefault();
      if (event.shiftKey) onPrevious();
      else onNext();
    } else if (findKey) {
      event.preventDefault();
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  };

  /** Input-only keys: Enter / Shift+Enter (buttons keep their native Enter = click). */
  const onInputKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter') {
      event.preventDefault();
      if (event.shiftKey) onPrevious();
      else onNext();
    }
  };

  const summary = describeResults(query, results, invalid, t);
  const hasMatches = !invalid && (results?.resultCount ?? 0) > 0;

  return (
    <div
      role="search"
      data-testid="terminal-search"
      onKeyDown={onContainerKeyDown}
      className="app-no-drag absolute top-1.5 right-4 z-10 flex h-8 items-center gap-1 rounded-md border border-border-strong bg-surface/95 py-1 pr-1 pl-2 shadow-(--th-shadow-overlay) backdrop-blur-sm"
    >
      <input
        ref={inputRef}
        data-testid="terminal-search-input"
        aria-label={t.label}
        aria-invalid={invalid || undefined}
        placeholder={t.placeholder}
        spellCheck={false}
        autoComplete="off"
        value={query.text}
        onChange={(event) => onQueryChange({ ...query, text: event.target.value })}
        onKeyDown={onInputKeyDown}
        className={cn(
          'h-6 w-44 min-w-0 bg-transparent font-mono text-sm text-foreground outline-none placeholder:text-subtle-foreground',
          invalid && 'text-destructive',
        )}
      />
      <span
        data-testid="terminal-search-count"
        aria-live="polite"
        className={cn(
          'min-w-[4.5rem] shrink-0 text-right font-mono text-2xs tabular-nums whitespace-nowrap',
          invalid || (query.text !== '' && !hasMatches) ? 'text-warning' : 'text-muted-foreground',
        )}
      >
        {summary}
      </span>
      <div className="mx-0.5 h-4 w-px bg-border" aria-hidden />
      <ToggleButton
        testId="terminal-search-case"
        label={t.matchCase}
        pressed={query.caseSensitive}
        onToggle={() => onQueryChange({ ...query, caseSensitive: !query.caseSensitive })}
      >
        <CaseSensitive />
      </ToggleButton>
      <ToggleButton
        testId="terminal-search-regex"
        label={t.regex}
        pressed={query.regex}
        onToggle={() => onQueryChange({ ...query, regex: !query.regex })}
      >
        <Regex />
      </ToggleButton>
      <div className="mx-0.5 h-4 w-px bg-border" aria-hidden />
      <IconButton
        size="sm"
        label={t.previous}
        data-testid="terminal-search-prev"
        disabled={!hasMatches}
        onClick={onPrevious}
      >
        <ArrowUp />
      </IconButton>
      <IconButton
        size="sm"
        label={t.next}
        data-testid="terminal-search-next"
        disabled={!hasMatches}
        onClick={onNext}
      >
        <ArrowDown />
      </IconButton>
      <IconButton size="sm" label={t.close} data-testid="terminal-search-close" onClick={onClose}>
        <X />
      </IconButton>
    </div>
  );
}
