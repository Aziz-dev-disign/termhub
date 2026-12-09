import { useEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';

import { IconButton } from '@renderer/components/ui/icon-button';
import { copyText } from '@renderer/lib/clipboard';
import { cn } from '@renderer/lib/utils';
import { useMessages } from '@renderer/stores/language-store';

/**
 * A shell command shown verbatim, selectable, with a copy button. TermHub
 * never runs it: the user pastes it in their own terminal.
 */
export function CopyableCommand({
  command,
  copyTestId,
  className,
}: {
  command: string;
  copyTestId: string;
  className?: string;
}) {
  const t = useMessages().onboarding.copy;
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // The copy textarea stays inside this component (and so inside a dialog's focus trap).
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = (): void => {
    if (!copyText(command, document, root.current)) {
      // Copy refused: the command stays selectable.
      setFailed(true);
      return;
    }
    setFailed(false);
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div ref={root} className={cn('grid gap-1', className)}>
      <div className="flex items-center gap-1 rounded-md border border-border bg-background py-1 pr-1 pl-3">
        <code className="min-w-0 flex-1 overflow-x-auto font-mono text-xs whitespace-nowrap text-foreground/90 select-text">
          {command}
        </code>
        <IconButton
          label={copied ? t.copied : t.copyCommand}
          data-testid={copyTestId}
          data-copied={copied ? 'true' : 'false'}
          onClick={copy}
        >
          {copied ? <Check className="text-success" /> : <Copy />}
        </IconButton>
      </div>
      {failed ? (
        <span className="text-2xs text-subtle-foreground">{t.failed}</span>
      ) : null}
    </div>
  );
}
