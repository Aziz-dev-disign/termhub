import { useEffect, useRef } from 'react';
import { Terminal, type ITheme } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';

import { getTermHubApi } from '@renderer/lib/termhub-api';
import { subscribeTerminalData } from '@renderer/lib/terminal-data-bus';
import { cn } from '@renderer/lib/utils';
import { useTerminalStore } from '@renderer/stores/terminal-store';

const TERMINAL_FONT_FAMILY = '"JetBrains Mono", ui-monospace, Menlo, monospace';
const TERMINAL_FONT_SIZE = 13;
const RESIZE_DEBOUNCE_MS = 50;
/** Keep each IPC write well under MAX_WRITE_LENGTH (large pastes are chunked). */
const WRITE_CHUNK_SIZE = 64 * 1024;

const TERMINAL_THEME: ITheme = {
  background: '#171719',
  foreground: '#F4F4F5',
  cursor: '#9B80F5',
  cursorAccent: '#171719',
  selectionBackground: 'rgba(155, 128, 245, 0.35)',
  selectionInactiveBackground: 'rgba(155, 128, 245, 0.2)',
  black: '#252529',
  red: '#F06C6C',
  green: '#55C58A',
  yellow: '#E5B567',
  blue: '#6CA0F0',
  magenta: '#9B80F5',
  cyan: '#5FC4D0',
  white: '#D4D4D8',
  brightBlack: '#85858F',
  brightRed: '#FF8A8A',
  brightGreen: '#74D9A2',
  brightYellow: '#F0CA8A',
  brightBlue: '#8DB8F7',
  brightMagenta: '#B7A2F8',
  brightCyan: '#86D7E0',
  brightWhite: '#F4F4F5',
};

interface TerminalViewProps {
  clientId: string;
  className?: string;
}

/** Waits until the terminal font is usable so xterm measures cells correctly. */
async function waitForTerminalFont(): Promise<void> {
  try {
    await document.fonts.load(`${TERMINAL_FONT_SIZE}px "JetBrains Mono"`);
    await document.fonts.load(`bold ${TERMINAL_FONT_SIZE}px "JetBrains Mono"`);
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
function copySelection(term: Terminal): void {
  if (document.execCommand('copy')) return;
  void navigator.clipboard.writeText(term.getSelection()).catch(() => {
    // Nothing else to try; the selection stays visible for a manual retry.
  });
}

/**
 * One xterm.js instance bound to one attached client. Mount with
 * `key={clientId}` so a new client always gets a fresh terminal.
 */
export function TerminalView({ clientId, className }: TerminalViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    const api = getTermHubApi();
    if (!container || !api) return;

    let disposed = false;
    const cleanups: Array<() => void> = [];

    const term = new Terminal({
      fontFamily: TERMINAL_FONT_FAMILY,
      fontSize: TERMINAL_FONT_SIZE,
      lineHeight: 1.15,
      cursorBlink: true,
      cursorStyle: 'block',
      allowProposedApi: false,
      scrollback: 5000,
      macOptionIsMeta: true,
      theme: TERMINAL_THEME,
    });
    const fitAddon = new FitAddon();
    // Opening URLs needs a validated main-process IPC that does not exist
    // yet: links are detected and underlined, but activation is a no-op.
    const webLinksAddon = new WebLinksAddon(() => {});
    term.loadAddon(fitAddon);
    term.loadAddon(webLinksAddon);

    // Cmd+C copies the selection when there is one; otherwise the key falls
    // through to the terminal. Cmd+V is left to the native `paste` event that
    // xterm handles on its hidden textarea (requires the app menu's Edit
    // role), so it is not intercepted here.
    term.attachCustomKeyEventHandler((event) => {
      if (event.type !== 'keydown' || !event.metaKey) return true;
      const key = event.key.toLowerCase();
      if (key === 'c' && term.hasSelection()) {
        copySelection(term);
        event.preventDefault();
        return false;
      }
      if (key === 'v') return false; // let the browser fire `paste`
      return true;
    });

    // Keystrokes / pastes -> PTY.
    const dataDisposable = term.onData((data) => {
      for (let offset = 0; offset < data.length; offset += WRITE_CHUNK_SIZE) {
        api.terminal.write({ clientId, data: data.slice(offset, offset + WRITE_CHUNK_SIZE) });
      }
    });
    cleanups.push(() => dataDisposable.dispose());

    // PTY -> screen (buffered output is flushed on subscribe).
    cleanups.push(subscribeTerminalData(clientId, (data) => term.write(data)));

    let lastSent: { cols: number; rows: number } | null = null;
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
      useTerminalStore.getState().setTerminalSize({ cols, rows });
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

    void waitForTerminalFont().then(() => {
      if (disposed) return;
      term.open(container);
      fitAndResize();
      resizeObserver.observe(container);
      term.focus();
    });

    return () => {
      disposed = true;
      for (const cleanup of cleanups) cleanup();
      // Disposing the terminal also disposes its loaded addons.
      term.dispose();
    };
  }, [clientId]);

  return (
    <div
      ref={containerRef}
      data-testid="terminal-container"
      data-client-id={clientId}
      className={cn('h-full w-full overflow-hidden', className)}
    />
  );
}
