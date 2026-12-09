import type { CSSProperties, ReactNode } from 'react';
import type { TerminalAppearance, TerminalTheme } from '@termhub/shared';

import { terminalFontStack, terminalFontWeights } from '@renderer/lib/terminal-appearance';
import { cn } from '@renderer/lib/utils';

/** Small color swatch of a theme (background, foreground and the 8 normal ANSI colors). */
export function ThemeSwatch({ theme, className }: { theme: TerminalTheme; className?: string }) {
  const c = theme.colors;
  return (
    <div
      aria-hidden
      className={cn('flex h-10 flex-col justify-between rounded-sm border border-black/30 p-1.5', className)}
      style={{ backgroundColor: c.background }}
    >
      <div className="flex items-center gap-1">
        <span className="h-1 w-5 rounded-full" style={{ backgroundColor: c.foreground }} />
        <span className="h-1 w-3 rounded-full" style={{ backgroundColor: c.ansi[2] }} />
        <span className="h-1.5 w-1 rounded-[1px]" style={{ backgroundColor: c.cursor }} />
      </div>
      <div className="flex gap-0.5">
        {c.ansi.slice(0, 8).map((color, index) => (
          <span key={index} className="h-1.5 flex-1 rounded-[1px]" style={{ backgroundColor: color }} />
        ))}
      </div>
    </div>
  );
}

/**
 * Static sample of a terminal with this appearance and theme: prompt, the
 * 16 ANSI colors, a selection and the cursor. Nothing here is a real
 * terminal: real terminals update live from the same settings.
 */
export function TerminalPreview({
  appearance,
  theme,
  testId = 'terminal-appearance-preview',
  className,
}: {
  appearance: TerminalAppearance;
  theme: TerminalTheme;
  testId?: string;
  className?: string;
}) {
  const c = theme.colors;
  const { fontWeight, fontWeightBold } = terminalFontWeights(appearance.fontWeight);
  const style: CSSProperties = {
    backgroundColor: c.background,
    color: c.foreground,
    fontFamily: terminalFontStack(appearance.fontFamily),
    fontSize: `${appearance.fontSize}px`,
    fontWeight: Number(fontWeight),
    lineHeight: appearance.lineHeight,
    letterSpacing: `${appearance.letterSpacing}px`,
  };
  const bold = { fontWeight: Number(fontWeightBold) };
  const fg = (index: number, children: ReactNode, extra?: CSSProperties) => (
    <span style={{ color: c.ansi[index], ...extra }}>{children}</span>
  );

  const cursorStyle: CSSProperties =
    appearance.cursorStyle === 'block'
      ? { backgroundColor: c.cursor, color: c.cursorAccent }
      : appearance.cursorStyle === 'underline'
        ? { boxShadow: `inset 0 -2px 0 ${c.cursor}` }
        : { boxShadow: `inset 2px 0 0 ${c.cursor}` };

  return (
    <div
      data-testid={testId}
      data-theme-id={theme.id}
      className={cn('overflow-hidden rounded-md border border-border px-3 py-2.5 whitespace-pre select-none', className)}
      style={style}
    >
      <div>
        {fg(2, 'dev@termhub', bold)} {fg(4, '~/project', bold)} {fg(5, '(main)')} $ ls
      </div>
      <div>
        {fg(4, 'src/', bold)} {fg(2, 'build.sh', bold)} README.md {fg(3, 'notes.txt')} {fg(1, 'error.log')}
      </div>
      <div>
        {c.ansi.slice(0, 8).map((color, index) => (
          <span key={index} style={{ color }}>
            ■{' '}
          </span>
        ))}
        {fg(8, 'normal')}
      </div>
      <div>
        {c.ansi.slice(8, 16).map((color, index) => (
          <span key={index} style={{ color }}>
            ■{' '}
          </span>
        ))}
        {fg(8, 'bright')}
      </div>
      <div>
        $ echo <span style={{ backgroundColor: c.selectionBackground }}>&quot;selected text&quot;</span>
      </div>
      <div>
        ${' '}
        <span
          data-testid={`${testId}-cursor`}
          data-cursor-style={appearance.cursorStyle}
          className={cn(appearance.cursorBlink && 'th-cursor-blink')}
          style={cursorStyle}
        >
          {' '}
        </span>
      </div>
    </div>
  );
}
