import { useRef, useState, type ReactNode } from 'react';
import { ContextMenu } from 'radix-ui';
import { ClipboardPaste, Copy, Eraser, Search, TextSelect } from 'lucide-react';

import { Kbd } from '@renderer/components/ui/kbd';
import { cn } from '@renderer/lib/utils';

interface TerminalContextMenuProps {
  /** Read when the menu opens (Copy is disabled without a selection). */
  hasSelection: () => boolean;
  onCopy: () => void;
  onPaste: () => void;
  onSelectAll: () => void;
  onClear: () => void;
  onFind: () => void;
  /** The menu closed without an action (focus goes back to the terminal). */
  onClosed: () => void;
  children: ReactNode;
}

type Action = 'copy' | 'paste' | 'select-all' | 'clear' | 'find';

const ITEM_CLASS =
  "relative flex h-7 cursor-default items-center gap-2 rounded-sm px-2 text-sm outline-none select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-45 data-[highlighted]:bg-surface-3 data-[highlighted]:text-foreground [&_svg]:size-3.5 [&_svg]:shrink-0 [&_svg]:text-muted-foreground";

/**
 * Right-click menu of a terminal (`terminal-context-menu`). The chosen action
 * runs once the menu has closed and focus is back in xterm, so copy / paste
 * target the terminal and not the menu.
 */
export function TerminalContextMenu({
  hasSelection,
  onCopy,
  onPaste,
  onSelectAll,
  onClear,
  onFind,
  onClosed,
  children,
}: TerminalContextMenuProps) {
  const [selection, setSelection] = useState(false);
  const pending = useRef<Action | null>(null);
  const choose = (action: Action) => (): void => {
    pending.current = action;
  };

  const runPending = (): void => {
    const action = pending.current;
    pending.current = null;
    onClosed();
    switch (action) {
      case 'copy':
        onCopy();
        break;
      case 'paste':
        onPaste();
        break;
      case 'select-all':
        onSelectAll();
        break;
      case 'clear':
        onClear();
        break;
      case 'find':
        onFind();
        break;
      case null:
        break;
    }
  };

  return (
    <ContextMenu.Root
      modal={false}
      onOpenChange={(open) => {
        if (open) setSelection(hasSelection());
      }}
    >
      <ContextMenu.Trigger asChild>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content
          data-testid="terminal-context-menu"
          aria-label="Terminal actions"
          className={cn(
            'app-no-drag z-50 min-w-[12rem] overflow-hidden rounded-md border border-border-strong bg-popover p-1 text-popover-foreground shadow-[0_8px_24px_rgba(0,0,0,0.5)]',
            'data-[state=open]:animate-in data-[state=open]:fade-in-0',
          )}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            runPending();
          }}
        >
          <ContextMenu.Item data-testid="terminal-menu-copy" className={ITEM_CLASS} disabled={!selection} onSelect={choose('copy')}>
            <Copy />
            Copy
            <Kbd className="ml-auto">⌘C</Kbd>
          </ContextMenu.Item>
          <ContextMenu.Item data-testid="terminal-menu-paste" className={ITEM_CLASS} onSelect={choose('paste')}>
            <ClipboardPaste />
            Paste
            <Kbd className="ml-auto">⌘V</Kbd>
          </ContextMenu.Item>
          <ContextMenu.Item data-testid="terminal-menu-select-all" className={ITEM_CLASS} onSelect={choose('select-all')}>
            <TextSelect />
            Select all
            <Kbd className="ml-auto">⌘A</Kbd>
          </ContextMenu.Item>
          <ContextMenu.Separator className="-mx-1 my-1 h-px bg-border-subtle" />
          <ContextMenu.Item data-testid="terminal-menu-clear" className={ITEM_CLASS} onSelect={choose('clear')}>
            <Eraser />
            Clear
            <Kbd className="ml-auto">⇧⌘K</Kbd>
          </ContextMenu.Item>
          <ContextMenu.Item data-testid="terminal-menu-find" className={ITEM_CLASS} onSelect={choose('find')}>
            <Search />
            Find…
            <Kbd className="ml-auto">⌘F</Kbd>
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}
