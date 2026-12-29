import { OS } from '@renderer/lib/platform';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import type { TerminalAppearance, TerminalBehavior, TerminalTheme } from '@termhub/shared';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon, type ISearchOptions } from '@xterm/addon-search';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { ArrowDownToLine } from 'lucide-react';

import { runAppAction } from '@renderer/hooks/use-global-shortcuts';
import { modalSurfaceOpen } from '@renderer/lib/focus-guard';
import { isAppShortcut } from '@renderer/lib/shortcuts';
import { getTermHubApi } from '@renderer/lib/termhub-api';
import { dropText } from '@renderer/lib/shell-quote';
import { findPathMatches } from '@renderer/lib/terminal-path-links';
import { subscribeTerminalData } from '@renderer/lib/terminal-data-bus';
import {
  fontLoadDescriptors,
  fontMetricsKey,
  liveTerminalOptions,
  metricsChanged,
  type LiveTerminalOptions,
} from '@renderer/lib/terminal-appearance';
import { registerTerminal, rememberFit, setCellSize } from '@renderer/lib/terminal-registry';
import { cn } from '@renderer/lib/utils';
import { useTerminalArtStore } from '@renderer/stores/terminal-art-store';
import { useTerminalStore } from '@renderer/stores/terminal-store';

import { TerminalContextMenu } from './TerminalContextMenu';
import { TerminalSearchOverlay, type SearchQuery, type SearchResults } from './TerminalSearchOverlay';
import { useMessages } from '@renderer/stores/language-store';

const RESIZE_DEBOUNCE_MS = 50;
/** Keep each IPC write well under MAX_WRITE_LENGTH (large pastes are chunked). */
const WRITE_CHUNK_SIZE = 64 * 1024;
/** Max length of a selection used to prefill the search field. */
const SEARCH_PREFILL_MAX = 200;

/** Match highlights (backgrounds must be #RRGGBB for the SearchAddon). */
const SEARCH_DECORATIONS: NonNullable<ISearchOptions['decorations']> = {
  matchBackground: '#3D3466',
  matchBorder: '#6B58B8',
  matchOverviewRuler: '#9B80F5',
  activeMatchBackground: '#8A6420',
  activeMatchBorder: '#F0CA8A',
  activeMatchColorOverviewRuler: '#E5B567',
};

interface TerminalViewProps {
  /** Workspace pane owning this terminal (size reporting, action registry). */
  paneId: string;
  clientId: string;
  /** Size the client was attached with: xterm starts at exactly this size (see AttachedClient.attachSize). */
  initialSize: { cols: number; rows: number };
  /** Take keyboard focus once opened (the active pane). */
  autoFocus?: boolean;
  /**
   * Called once, on the frame after xterm rendered the first output of this
   * client (the attach snapshot). The pane hides its loader then.
   */
  onFirstOutput?: () => void;
  /**
   * Called once when the FIRST fit gives a size different from `initialSize`:
   * the attach snapshot was drawn for another size, so the screen may be off
   * by the difference. The pane re-attaches at the fitted size.
   */
  onAttachSizeMismatch?: () => void;
  /**
   * Settings lot 2: effective appearance of this terminal's session, its
   * theme and the global behavior. Changes are applied live through
   * `term.options` — the Terminal, its tmux client, its buffer and its
   * scrollback are kept. `behavior.scrollback` only applies to terminals
   * created afterwards.
   */
  appearance: TerminalAppearance;
  theme: TerminalTheme;
  behavior: TerminalBehavior;
  className?: string;
}

/**
 * Waits until the terminal fonts (chosen + bundled fallback, regular and bold
 * weights) are usable so xterm measures cells correctly.
 */
async function waitForTerminalFont(appearance: TerminalAppearance): Promise<void> {
  try {
    await Promise.all(fontLoadDescriptors(appearance).map((font) => document.fonts.load(font)));
    await document.fonts.ready;
  } catch {
    // Font loading failure is non-fatal: xterm falls back to the next family.
  }
}

/**
 * Copies the terminal selection. `execCommand('copy')` fires a native `copy`
 * event that xterm answers with its own selection; it needs no permission
 * (Main denies all permission checks, which can block the async Clipboard
 * API). The async API is only a fallback.
 */
function copySelection(term: Terminal, onCopied?: (length: number) => void): void {
  const length = term.getSelection().length;
  if (document.execCommand('copy')) {
    onCopied?.(length);
    return;
  }
  void navigator.clipboard.writeText(term.getSelection()).then(
    () => onCopied?.(length),
    () => {
      // Nothing else to try; the selection stays visible for a manual retry.
    },
  );
}

/**
 * Pastes the clipboard (context menu): Main runs the native paste on this
 * window (`webContents.paste()`), so xterm's focused textarea receives a real
 * `paste` event, exactly like Cmd+V (bracketed paste when enabled). The page
 * never reads the clipboard itself (no clipboard permission is granted).
 */
function pasteClipboard(term: Terminal): void {
  term.focus();
  void getTermHubApi()?.edit.paste();
}

function isValidRegex(source: string): boolean {
  try {
    new RegExp(source);
    return true;
  } catch {
    return false;
  }
}

const EMPTY_QUERY: SearchQuery = { text: '', caseSensitive: false, regex: false };

/**
 * One xterm.js instance bound to one attached client. Mount with
 * `key={clientId}` so a new client always gets a fresh terminal.
 *
 * Local shortcuts (handled before xterm, never sent to the PTY):
 * - Cmd+F             open the find bar (Cmd+G / Cmd+Shift+G: next / previous)
 * - Cmd+C             copy the selection (falls through when nothing is selected)
 * - Cmd+V             paste (native `paste` event; xterm applies bracketed paste)
 * - Cmd+A             select the whole terminal buffer
 * - Cmd+Shift+K       clear xterm's viewport and scrollback (handled by the
 *                     global shortcut listener through the terminal registry,
 *                     also in the right-click menu). Local only: the tmux pane
 *                     history is untouched and comes back (prefilled) on the
 *                     next attach.
 * - Shift+PageUp/Down scroll one page; Cmd+Up/Down scroll to top / bottom
 * - App shortcuts (Cmd+K palette, Cmd+N, Cmd+T, Cmd+D, Cmd+W, Cmd+1…9, …):
 *   never typed into the terminal.
 *
 * Right click opens a context menu: Copy, Paste, Select all, Clear, Find.
 */
export function TerminalView({
  paneId,
  clientId,
  initialSize,
  autoFocus = true,
  onFirstOutput,
  onAttachSizeMismatch,
  appearance,
  theme,
  behavior,
  className,
}: TerminalViewProps) {
  const m = useMessages();
  const messagesRef = useRef(m);
  messagesRef.current = m;
  const containerRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const searchAddonRef = useRef<SearchAddon | null>(null);

  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState<SearchQuery>(EMPTY_QUERY);
  const [results, setResults] = useState<SearchResults | null>(null);
  const [invalidRegex, setInvalidRegex] = useState(false);
  const [focusSignal, setFocusSignal] = useState(0);
  const [atBottom, setAtBottom] = useState(true);
  const [focused, setFocused] = useState(false);
  const [dropActive, setDropActive] = useState(false);
  // Transient "Copied N characters" chip after a copy (selection, Cmd+C, menu).
  const [copiedLength, setCopiedLength] = useState<number | null>(null);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const notifyCopiedRef = useRef<(length: number) => void>(() => undefined);
  notifyCopiedRef.current = (length: number): void => {
    clearTimeout(copiedTimerRef.current);
    setCopiedLength(length);
    copiedTimerRef.current = setTimeout(() => setCopiedLength(null), 1800);
  };
  useEffect(() => () => clearTimeout(copiedTimerRef.current), []);
  // Transient notice after Cmd+click on a file path (revealed, not found…).
  const [pathNotice, setPathNotice] = useState<string | null>(null);
  const pathNoticeTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const notifyPathRef = useRef<(text: string) => void>(() => undefined);
  notifyPathRef.current = (text: string): void => {
    clearTimeout(pathNoticeTimerRef.current);
    setPathNotice(text);
    pathNoticeTimerRef.current = setTimeout(() => setPathNotice(null), 2500);
  };
  useEffect(() => () => clearTimeout(pathNoticeTimerRef.current), []);

  const terminalArtActive = useTerminalArtStore((s) => Boolean(s.preferences?.enabled && s.rendered?.available));

  // Settings lot 2: options derived from the effective appearance. Terminal
  // Art (Phase 12) keeps making xterm's own background transparent.
  const liveOptions = useMemo(
    () => liveTerminalOptions(appearance, theme, behavior, { transparentBackground: terminalArtActive }),
    [appearance, theme, behavior, terminalArtActive],
  );
  const liveOptionsRef = useRef(liveOptions);
  liveOptionsRef.current = liveOptions;
  const appearanceRef = useRef(appearance);
  appearanceRef.current = appearance;
  const behaviorRef = useRef(behavior);
  behaviorRef.current = behavior;
  /** Options last applied to xterm, and the font metrics its cells were measured with. */
  const appliedOptionsRef = useRef<LiveTerminalOptions | null>(null);
  const metricsKeyRef = useRef(fontMetricsKey(appearance));
  /** Refit + tmux resize of the mounted terminal (set by the creation effect). */
  const refitRef = useRef<(() => void) | null>(null);

  const autoFocusRef = useRef(autoFocus);
  autoFocusRef.current = autoFocus;
  const onFirstOutputRef = useRef(onFirstOutput);
  onFirstOutputRef.current = onFirstOutput;
  const onMismatchRef = useRef(onAttachSizeMismatch);
  onMismatchRef.current = onAttachSizeMismatch;
  const queryRef = useRef(query);
  const searchOpenRef = useRef(searchOpen);
  searchOpenRef.current = searchOpen;

  const runSearch = useCallback((direction: 'next' | 'previous', incremental = false): void => {
    const addon = searchAddonRef.current;
    const q = queryRef.current;
    if (!addon) return;
    if (q.text === '') {
      addon.clearDecorations();
      setResults(null);
      setInvalidRegex(false);
      return;
    }
    if (q.regex && !isValidRegex(q.text)) {
      addon.clearDecorations();
      setResults(null);
      setInvalidRegex(true);
      return;
    }
    setInvalidRegex(false);
    const options: ISearchOptions = {
      caseSensitive: q.caseSensitive,
      regex: q.regex,
      incremental: direction === 'next' && incremental,
      decorations: SEARCH_DECORATIONS,
    };
    if (direction === 'next') addon.findNext(q.text, options);
    else addon.findPrevious(q.text, options);
  }, []);

  const changeQuery = useCallback(
    (next: SearchQuery): void => {
      queryRef.current = next;
      setQuery(next);
      runSearch('next', true);
    },
    [runSearch],
  );

  const openSearch = useCallback((): void => {
    const term = termRef.current;
    const selection = term?.getSelection() ?? '';
    if (selection !== '' && selection.length <= SEARCH_PREFILL_MAX && !selection.includes('\n')) {
      queryRef.current = { ...queryRef.current, text: selection };
      setQuery(queryRef.current);
    }
    setSearchOpen(true);
    setFocusSignal((n) => n + 1);
    // Re-run the kept query so highlights come back on re-open.
    runSearch('next', true);
  }, [runSearch]);

  const closeSearch = useCallback((): void => {
    searchAddonRef.current?.clearDecorations();
    setSearchOpen(false);
    setResults(null);
    termRef.current?.focus();
  }, []);

  /** Latest callbacks for the xterm key handler, which is installed once. */
  const actionsRef = useRef({ openSearch, runSearch });
  actionsRef.current = { openSearch, runSearch };

  useEffect(() => {
    const container = containerRef.current;
    const api = getTermHubApi();
    if (!container || !api) return;

    let disposed = false;
    const cleanups: Array<() => void> = [];

    const createdOptions = liveOptionsRef.current;
    const createdAppearance = appearanceRef.current;
    const term = new Terminal({
      // Must equal the attach size: the attach snapshot positions rows
      // absolutely for that size. Fitting to the container happens afterwards
      // and resizes both xterm (reflow) and the tmux pane.
      cols: initialSize.cols,
      rows: initialSize.rows,
      ...createdOptions,
      // Required by `term.unicode` (Unicode11Addon) and by the decorations
      // API the SearchAddon uses to highlight matches.
      allowProposedApi: true,
      // Fixed for this terminal's lifetime (Settings > Terminal says so).
      scrollback: behaviorRef.current.scrollback,
    });
    termRef.current = term;
    appliedOptionsRef.current = createdOptions;
    metricsKeyRef.current = fontMetricsKey(createdAppearance);
    const fitAddon = new FitAddon();
    const searchAddon = new SearchAddon();
    searchAddonRef.current = searchAddon;
    // Opening URLs needs a validated main-process IPC that does not exist
    // yet: links are detected and underlined, but activation is a no-op.
    const webLinksAddon = new WebLinksAddon(() => {});
    term.loadAddon(fitAddon);
    term.loadAddon(searchAddon);
    term.loadAddon(new Unicode11Addon());
    term.loadAddon(webLinksAddon);
    // File paths in the output: Cmd+click opens them (validated in Main).
    const pathLinks = term.registerLinkProvider({
      provideLinks: (lineNumber, callback) => {
        if (disposed) return callback(undefined);
        const buffer = term.buffer.active;
        let first = lineNumber - 1;
        while (first > 0 && buffer.getLine(first)?.isWrapped) first -= 1;
        let last = lineNumber - 1;
        while (buffer.getLine(last + 1)?.isWrapped) last += 1;
        let text = '';
        for (let row = first; row <= last; row += 1) text += buffer.getLine(row)?.translateToString(row === last) ?? '';
        const cols = term.cols;
        const at = (offset: number): { x: number; y: number } => ({
          x: (offset % cols) + 1,
          y: first + Math.floor(offset / cols) + 1,
        });
        const links = findPathMatches(text)
          .map((m) => ({ m, start: at(m.start), end: at(m.end - 1) }))
          .filter(({ start, end }) => start.y <= lineNumber && end.y >= lineNumber)
          .map(({ m, start, end }) => ({
            range: { start, end },
            text: m.path,
            activate: (event: MouseEvent, path: string): void => {
              // Cmd+click only: a plain click must never open anything.
              if (!(OS === 'mac' ? event.metaKey : event.ctrlKey)) return;
              void getTermHubApi()
                ?.terminal.openPath({ path })
                .then((result) => {
                  if (disposed || !result.ok) return;
                  const outcome = result.data.outcome;
                  if (outcome === 'opened') return;
                  notifyPathRef.current(
                    outcome === 'revealed'
                      ? messagesRef.current.terminal.pathRevealed
                      : outcome === 'not-found'
                        ? messagesRef.current.terminal.pathNotFound
                        : messagesRef.current.terminal.pathFailed,
                  );
                });
            },
          }));
        callback(links.length > 0 ? links : undefined);
      },
    });
    cleanups.push(() => pathLinks.dispose());
    term.unicode.activeVersion = '11';

    const resultsDisposable = searchAddon.onDidChangeResults((event) => {
      if (!disposed) setResults({ resultIndex: event.resultIndex, resultCount: event.resultCount });
    });
    cleanups.push(() => resultsDisposable.dispose());

    // "Scroll to bottom" button visibility.
    let scrollFrame = 0;
    const updateAtBottom = (): void => {
      if (scrollFrame) return;
      scrollFrame = requestAnimationFrame(() => {
        scrollFrame = 0;
        if (disposed) return;
        const buffer = term.buffer.active;
        setAtBottom(buffer.viewportY >= buffer.baseY);
      });
    };
    const scrollDisposables = [
      term.onScroll(updateAtBottom),
      term.onWriteParsed(updateAtBottom),
      term.buffer.onBufferChange(updateAtBottom),
    ];
    cleanups.push(() => {
      cancelAnimationFrame(scrollFrame);
      for (const d of scrollDisposables) d.dispose();
    });

    const consume = (event: KeyboardEvent): false => {
      event.preventDefault();
      event.stopPropagation();
      return false;
    };

    // Returning false stops xterm from handling the key (nothing reaches the
    // PTY); preventDefault also keeps the default app menu from acting on it.
    term.attachCustomKeyEventHandler((event) => {
      if (event.type !== 'keydown') return true;
      const { metaKey, shiftKey, altKey, ctrlKey } = event;

      if (shiftKey && !metaKey && !altKey && !ctrlKey) {
        if (event.key === 'PageUp') {
          term.scrollPages(-1);
          return consume(event);
        }
        if (event.key === 'PageDown') {
          term.scrollPages(1);
          return consume(event);
        }
      }

      if (OS !== 'mac') {
        // Windows / Linux: a terminal owns plain Ctrl+letter (Ctrl+C interrupts), so the app
        // and the terminal actions are Ctrl+Shift+<key> (see lib/pc-shortcuts).
        if (event.key === 'F3' && !ctrlKey && !metaKey && !altKey) {
          if (!searchOpenRef.current) return true;
          actionsRef.current.runSearch(shiftKey ? 'previous' : 'next');
          return consume(event);
        }
        if (!ctrlKey || metaKey || altKey) return true;
        if (!shiftKey && event.key === 'Home') {
          term.scrollToTop();
          return consume(event);
        }
        if (!shiftKey && event.key === 'End') {
          term.scrollToBottom();
          return consume(event);
        }
        if (isAppShortcut(event)) return false;
        if (!shiftKey) {
          // Windows only: Ctrl+C copies a selection (else it interrupts, as always), Ctrl+V pastes.
          if (OS === 'windows' && event.code === 'KeyC' && term.hasSelection()) {
            copySelection(term, (n) => notifyCopiedRef.current(n));
            return consume(event);
          }
          return OS === 'windows' && event.code === 'KeyV' ? false : true;
        }
        switch (event.code) {
          case 'KeyF':
            actionsRef.current.openSearch();
            return consume(event);
          case 'KeyC':
            if (term.hasSelection()) {
              copySelection(term, (n) => notifyCopiedRef.current(n));
              return consume(event);
            }
            return true;
          case 'KeyV':
            return false;
          case 'KeyA':
            term.selectAll();
            return consume(event);
          default:
            return true;
        }
      }

      if (!metaKey || ctrlKey || altKey) return true;

      if (event.key === 'ArrowUp' && !shiftKey) {
        term.scrollToTop();
        return consume(event);
      }
      if (event.key === 'ArrowDown' && !shiftKey) {
        term.scrollToBottom();
        return consume(event);
      }

      // App shortcuts belong to the window-level listener: never sent to the PTY.
      if (isAppShortcut(event)) return false;

      switch (event.code) {
        case 'KeyF':
          if (!shiftKey) {
            actionsRef.current.openSearch();
            return consume(event);
          }
          return true;
        case 'KeyG':
          if (searchOpenRef.current) {
            actionsRef.current.runSearch(shiftKey ? 'previous' : 'next');
            return consume(event);
          }
          return true;
        case 'KeyC':
          if (!shiftKey && term.hasSelection()) {
            copySelection(term, (n) => notifyCopiedRef.current(n));
            return consume(event);
          }
          return true;
        case 'KeyV':
          // Let the browser fire `paste` on xterm's textarea (bracketed paste
          // is applied by xterm when the program enabled it).
          return false;
        case 'KeyA':
          if (!shiftKey) {
            term.selectAll();
            return consume(event);
          }
          return true;
        default:
          return true;
      }
    });

    // Keystrokes / pastes -> PTY.
    const dataDisposable = term.onData((data) => {
      for (let offset = 0; offset < data.length; offset += WRITE_CHUNK_SIZE) {
        api.terminal.write({ clientId, data: data.slice(offset, offset + WRITE_CHUNK_SIZE) });
      }
    });
    cleanups.push(() => dataDisposable.dispose());

    // PTY -> screen. Buffered output is flushed on subscribe; the bus acks
    // each chunk once xterm has processed it (flow control).
    // The pane's loader is lifted once the first output is rendered AND the
    // first fit confirmed the attach size (else the pane re-attaches and the
    // loader stays: a mis-sized snapshot is never shown).
    let firstOutputSeen = false;
    let revealState: 'pending' | 'fit-ok' | 'mismatch' = 'pending';
    let revealed = false;
    const maybeReveal = (): void => {
      if (revealed || !firstOutputSeen || revealState !== 'fit-ok') return;
      revealed = true;
      // xterm paints on the next frame: reveal the terminal after it.
      requestAnimationFrame(() => {
        if (!disposed) onFirstOutputRef.current?.();
      });
    };
    cleanups.push(
      subscribeTerminalData(clientId, (data, onProcessed) =>
        term.write(data, () => {
          onProcessed();
          if (firstOutputSeen) return;
          firstOutputSeen = true;
          maybeReveal();
        }),
      ),
    );

    let lastSent: { cols: number; rows: number } | null = null;
    let firstFitChecked = false;
    const fitAndResize = (): void => {
      if (disposed) return;
      // Skip while hidden / zero-sized: fitting would produce bogus dims.
      if (container.clientWidth === 0 || container.clientHeight === 0) return;
      try {
        fitAddon.fit();
      } catch {
        return;
      }
      const { cols, rows } = term;
      setCellSize(metricsKeyRef.current, container.clientWidth / cols, container.clientHeight / rows);
      rememberFit(metricsKeyRef.current, container.clientWidth, container.clientHeight, { cols, rows });
      if (!firstFitChecked) {
        firstFitChecked = true;
        if (cols !== initialSize.cols || rows !== initialSize.rows) {
          revealState = 'mismatch';
          onMismatchRef.current?.();
        } else {
          revealState = 'fit-ok';
          maybeReveal();
        }
      }
      useTerminalStore.getState().setPaneSize(paneId, { cols, rows });
      if (lastSent && lastSent.cols === cols && lastSent.rows === rows) return;
      lastSent = { cols, rows };
      api.terminal.resize({ clientId, cols, rows });
    };

    let resizeTimer: ReturnType<typeof setTimeout> | undefined;
    const resizeObserver = new ResizeObserver(() => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(fitAndResize, RESIZE_DEBOUNCE_MS);
    });
    cleanups.push(() => {
      clearTimeout(resizeTimer);
      resizeObserver.disconnect();
    });

    // Focus indicator: the container only holds xterm's own elements.
    const onFocusIn = (): void => setFocused(true);
    const onFocusOut = (): void => setFocused(false);
    container.addEventListener('focusin', onFocusIn);
    container.addEventListener('focusout', onFocusOut);
    cleanups.push(() => {
      container.removeEventListener('focusin', onFocusIn);
      container.removeEventListener('focusout', onFocusOut);
    });

    let opened = false;
    refitRef.current = () => {
      if (opened) fitAndResize();
    };
    cleanups.push(() => {
      refitRef.current = null;
    });

    void waitForTerminalFont(createdAppearance).then(() => {
      if (disposed) return;
      term.open(container);
      opened = true;
      fitAndResize();
      resizeObserver.observe(container);
      // Not behind an open modal (palette, dialog): its keystrokes would reach the shell.
      if (autoFocusRef.current && !modalSurfaceOpen()) term.focus();
    });

    // Copy on selection (Settings > Terminal): after a MOUSE selection in
    // this focused terminal, copy it through the usual copy path. Keyboard
    // selections (Cmd+A) are not copied implicitly.
    let copyTimer: ReturnType<typeof setTimeout> | undefined;
    const onMouseUp = (event: MouseEvent): void => {
      if (event.button !== 0 || !behaviorRef.current.copyOnSelection) return;
      clearTimeout(copyTimer);
      // xterm finalizes the selection in its own mouseup handler.
      copyTimer = setTimeout(() => {
        if (disposed || !behaviorRef.current.copyOnSelection) return;
        if (term.hasSelection() && container.contains(document.activeElement)) copySelection(term, (n) => notifyCopiedRef.current(n));
      }, 0);
    };
    container.addEventListener('mouseup', onMouseUp);
    cleanups.push(() => {
      clearTimeout(copyTimer);
      container.removeEventListener('mouseup', onMouseUp);
    });

    // Files dropped from the Finder: their quoted paths are TYPED at the
    // prompt (like Terminal.app), never run. term.paste honours bracketed
    // paste, so a shell or an agent sees a paste, not keystrokes.
    const hasFiles = (event: DragEvent): boolean => event.dataTransfer?.types.includes('Files') ?? false;
    let dragDepth = 0;
    const onDragEnter = (event: DragEvent): void => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      dragDepth += 1;
      setDropActive(true);
    };
    const onDragOver = (event: DragEvent): void => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    };
    const onDragLeave = (event: DragEvent): void => {
      if (!hasFiles(event)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) setDropActive(false);
    };
    const onDrop = (event: DragEvent): void => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      event.stopPropagation();
      dragDepth = 0;
      setDropActive(false);
      const files = Array.from(event.dataTransfer?.files ?? []);
      const text = dropText(files.map((file) => api.terminal.pathForDroppedFile(file)));
      if (text === '') return;
      term.paste(text);
      term.focus();
    };
    container.addEventListener('dragenter', onDragEnter);
    container.addEventListener('dragover', onDragOver);
    container.addEventListener('dragleave', onDragLeave);
    container.addEventListener('drop', onDrop);
    cleanups.push(() => {
      container.removeEventListener('dragenter', onDragEnter);
      container.removeEventListener('dragover', onDragOver);
      container.removeEventListener('dragleave', onDragLeave);
      container.removeEventListener('drop', onDrop);
    });

    const clear = (): void => {
      term.clear();
      updateAtBottom();
    };
    cleanups.push(
      registerTerminal(paneId, {
        focus: () => term.focus(),
        clear,
        find: () => actionsRef.current.openSearch(),
        insert: (text) => {
          term.paste(text);
          term.focus();
        },
        hasFocus: () => container.contains(document.activeElement),
      }),
    );

    return () => {
      disposed = true;
      for (const cleanup of cleanups) cleanup();
      termRef.current = null;
      searchAddonRef.current = null;
      // Disposing the terminal also disposes its loaded addons.
      term.dispose();
    };
  // initialSize is fixed for a given client (the view is keyed by clientId).
  }, [clientId, paneId]);

  // Appearance / behavior changes (Settings, or Terminal Art on/off) update
  // the open terminal live, without recreating it: only xterm options change
  // (never the tmux client, the buffer or the scrollback). A font metric
  // change waits for the font, then refits through the normal path, which
  // resizes the tmux pane exactly like a window resize.
  useEffect(() => {
    const term = termRef.current;
    const previous = appliedOptionsRef.current;
    if (!term || !previous || previous === liveOptions) return;
    const next = liveOptions;
    const nextAppearance = appearance;
    const apply = (): void => {
      const current = appliedOptionsRef.current ?? previous;
      const changed: Partial<LiveTerminalOptions> = {};
      for (const key of Object.keys(next) as Array<keyof LiveTerminalOptions>) {
        if (current[key] !== next[key]) Object.assign(changed, { [key]: next[key] });
      }
      term.options = changed;
      appliedOptionsRef.current = next;
      if (metricsChanged(current, next)) {
        metricsKeyRef.current = fontMetricsKey(nextAppearance);
        refitRef.current?.();
      }
    };
    if (!metricsChanged(previous, next)) {
      apply();
      return;
    }
    let cancelled = false;
    void waitForTerminalFont(nextAppearance).then(() => {
      if (!cancelled && termRef.current === term) apply();
    });
    return () => {
      cancelled = true;
    };
    // `appearance` changes always come with a new `liveOptions` (derived from it).
  }, [liveOptions]);

  const scrollToBottom = (): void => {
    termRef.current?.scrollToBottom();
    termRef.current?.focus();
  };

  return (
    <div
      data-testid="terminal-view"
      data-focused={focused ? 'true' : 'false'}
      className={cn('relative h-full w-full', className)}
    >
      <TerminalContextMenu
        hasSelection={() => termRef.current?.hasSelection() ?? false}
        onCopy={() => {
          const term = termRef.current;
          if (term?.hasSelection()) copySelection(term, (n) => notifyCopiedRef.current(n));
        }}
        onPaste={() => {
          if (termRef.current) pasteClipboard(termRef.current);
        }}
        onSelectAll={() => termRef.current?.selectAll()}
        onClear={() => {
          termRef.current?.clear();
          setAtBottom(true);
        }}
        onFind={openSearch}
        onSplit={(direction) => runAppAction({ type: 'split', direction })}
        onNewTab={() => runAppAction({ type: 'new-tab' })}
        onClosePane={() => runAppAction({ type: 'close-pane' })}
        onClosed={() => {
          if (!searchOpenRef.current) termRef.current?.focus();
        }}
      >
        <div
          ref={containerRef}
          data-testid="terminal-container"
          data-client-id={clientId}
          data-drop-active={dropActive ? 'true' : 'false'}
          className="h-full w-full overflow-hidden"
        />
      </TerminalContextMenu>
      {searchOpen ? (
        <TerminalSearchOverlay
          query={query}
          results={results}
          invalid={invalidRegex}
          focusSignal={focusSignal}
          onQueryChange={changeQuery}
          onNext={() => runSearch('next')}
          onPrevious={() => runSearch('previous')}
          onClose={closeSearch}
        />
      ) : null}
      {copiedLength !== null ? (
        <div
          role="status"
          data-testid="terminal-copied"
          data-length={copiedLength}
          className="pointer-events-none absolute top-3 right-5 z-10 inline-flex h-7 items-center rounded-full border border-border-strong bg-surface/95 px-2.5 text-xs font-medium text-muted-foreground shadow-(--th-shadow-chip) backdrop-blur-sm"
        >
          {m.terminal.copied(copiedLength)}
        </div>
      ) : null}
      {pathNotice !== null ? (
        <div
          role="status"
          data-testid="terminal-path-notice"
          className="pointer-events-none absolute top-3 right-5 z-10 inline-flex h-7 items-center rounded-full border border-border-strong bg-surface/95 px-2.5 text-xs font-medium text-muted-foreground shadow-(--th-shadow-chip) backdrop-blur-sm"
        >
          {pathNotice}
        </div>
      ) : null}
      {!atBottom ? (
        <button
          type="button"
          data-testid="terminal-scroll-bottom"
          aria-label={m.terminal.scrollToBottom}
          title={m.terminal.scrollToBottomTitle}
          onClick={scrollToBottom}
          className="app-no-drag absolute right-5 bottom-3 z-10 inline-flex h-7 items-center gap-1.5 rounded-full border border-border-strong bg-surface/95 px-2.5 text-xs font-medium text-muted-foreground shadow-(--th-shadow-chip) backdrop-blur-sm transition-colors outline-none hover:bg-surface-3 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 [&_svg]:size-3.5"
        >
          <ArrowDownToLine />
          {m.terminal.bottom}
        </button>
      ) : null}
      {dropActive ? (
        <div
          data-testid="terminal-drop-hint"
          className="pointer-events-none absolute inset-0 z-10 flex items-end justify-center rounded-sm pb-4 shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--primary)_70%,transparent)]"
        >
          <span className="rounded-full border border-border-strong bg-surface/95 px-2.5 py-1 text-xs text-muted-foreground shadow-(--th-shadow-chip)">
            Drop to insert the path — it is not run
          </span>
        </div>
      ) : null}
    </div>
  );
}
