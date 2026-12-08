import { useEffect, useRef, useState } from 'react';

import { useTerminalArtStore } from '@renderer/stores/terminal-art-store';

/** Font size of the backdrop text, in pixels. */
const FONT_SIZE_PX = 9;
/** Monospace glyphs are narrower than they are tall; an approximation is enough for a decorative background. */
const CHAR_WIDTH_RATIO = 0.6;
const MIN_COLUMNS = 20;
const MAX_COLUMNS = 240;

/**
 * Phase 12 — discreet ASCII art background.
 *
 * Mounted behind every pane state, including an attached, active terminal
 * (TerminalView makes xterm.js's own background transparent for it — see
 * `terminalTheme()`). It is a plain decorative `<pre>`, `pointer-events-none`
 * and `aria-hidden`: it is never typed into, never read by xterm.js or tmux,
 * and never affects what a program or agent sees or receives.
 *
 * Sized to the pane's actual width (requested user change, 2026-12-08): a
 * `ResizeObserver` turns the container's pixel width into a column count, so
 * the rendered ASCII art spans the full pane instead of a small fixed block.
 */
export function TerminalArtBackdrop() {
  const rendered = useTerminalArtStore((s) => s.rendered);
  const preferences = useTerminalArtStore((s) => s.preferences);
  const load = useTerminalArtStore((s) => s.load);
  const fetchRendered = useTerminalArtStore((s) => s.fetchRendered);
  const containerRef = useRef<HTMLDivElement>(null);
  const [columns, setColumns] = useState<number | null>(null);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return undefined;
    const update = (): void => {
      const width = el.clientWidth;
      if (width <= 0) return;
      const charWidth = FONT_SIZE_PX * CHAR_WIDTH_RATIO;
      setColumns(Math.min(MAX_COLUMNS, Math.max(MIN_COLUMNS, Math.floor(width / charWidth))));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (preferences?.enabled && columns !== null) void fetchRendered(columns);
  }, [preferences?.enabled, preferences?.imageId, columns, fetchRendered]);

  if (!preferences?.enabled) return null;

  return (
    <div
      ref={containerRef}
      aria-hidden
      data-testid="terminal-art-backdrop"
      className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden"
    >
      {rendered?.available ? (
        <pre
          style={{ fontSize: FONT_SIZE_PX, lineHeight: 1.05 }}
          className="w-full font-mono whitespace-pre text-primary/[0.16] select-none"
        >
          {rendered.lines.join('\n')}
        </pre>
      ) : null}
    </div>
  );
}
