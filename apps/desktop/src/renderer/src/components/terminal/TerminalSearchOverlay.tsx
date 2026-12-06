import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, CaseSensitive, Regex, X } from 'lucide-react';

import { IconButton } from '@renderer/components/ui/icon-button';
import { cn } from '@renderer/lib/utils';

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

function describeResults(query: SearchQuery, results: SearchResults | null, invalid: boolean): string {
  if (query.text === '') return '';
  if (invalid) return 'Invalid regex';
  if (!results || results.resultCount === 0) return 'No results';
  if (results.resultIndex < 0) return `${results.resultCount}+ matches`;
  return `${results.resultIndex + 1} of ${results.resultCount}`;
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
    const meta = event.metaKey && !event.ctrlKey && !event.altKey;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    } else if (meta && event.code === 'KeyG') {
      event.preventDefault();
      if (event.shiftKey) onPrevious();
      else onNext();
    } else if (meta && event.code === 'KeyF') {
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

  const summary = describeResults(query, results, invalid);
  const hasMatches = !invalid && (results?.resultCount ?? 0) > 0;

  return (
    <div
      role="search"
      data-testid="terminal-search"
      onKeyDown={onContainerKeyDown}
      className="app-no-drag absolute top-1.5 right-4 z-10 flex h-8 items-center gap-1 rounded-md border border-border-strong bg-surface/95 py-1 pr-1 pl-2 shadow-[0_8px_24px_rgba(0,0,0,0.45)] backdrop-blur-sm"
    >
      <input
        ref={inputRef}
        data-testid="terminal-search-input"
        aria-label="Find in terminal"
        aria-invalid={invalid || undefined}
        placeholder="Find"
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
        label="Match case"
        pressed={query.caseSensitive}
        onToggle={() => onQueryChange({ ...query, caseSensitive: !query.caseSensitive })}
      >
        <CaseSensitive />
      </ToggleButton>
      <ToggleButton
        testId="terminal-search-regex"
        label="Use regular expression"
        pressed={query.regex}
        onToggle={() => onQueryChange({ ...query, regex: !query.regex })}
      >
        <Regex />
      </ToggleButton>
      <div className="mx-0.5 h-4 w-px bg-border" aria-hidden />
      <IconButton
        size="sm"
        label="Previous match (Shift+Enter)"
        data-testid="terminal-search-prev"
        disabled={!hasMatches}
        onClick={onPrevious}
      >
        <ArrowUp />
      </IconButton>
      <IconButton
        size="sm"
        label="Next match (Enter)"
        data-testid="terminal-search-next"
        disabled={!hasMatches}
        onClick={onNext}
      >
        <ArrowDown />
      </IconButton>
      <IconButton size="sm" label="Close (Esc)" data-testid="terminal-search-close" onClick={onClose}>
        <X />
      </IconButton>
    </div>
  );
}
