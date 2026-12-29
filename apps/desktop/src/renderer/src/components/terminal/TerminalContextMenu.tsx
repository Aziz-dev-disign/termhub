import { hint } from '@renderer/lib/key-hint';
import { useRef, useState, type ReactNode } from 'react';
import { ContextMenu } from 'radix-ui';
import {
  ClipboardPaste,
  Columns2,
  Copy,
  Eraser,
  Rows2,
  Search,
  SquarePlus,
  TextSelect,
  X,
} from 'lucide-react';

import { Kbd } from '@renderer/components/ui/kbd';
import { cn } from '@renderer/lib/utils';
import { useMessages } from '@renderer/stores/language-store';

interface TerminalContextMenuProps {
  /** Read when the menu opens (Copy is disabled without a selection). */
  hasSelection: () => boolean;
  onCopy: () => void;
  onPaste: () => void;
  onSelectAll: () => void;
  onClear: () => void;
  onFind: () => void;
  /** Workspace actions (same code path as ⌘D / ⌘⇧D / ⌘T / ⌘W; the right-clicked pane is the active one). */
  onSplit: (direction: 'row' | 'column') => void;
  onNewTab: () => void;
  /** Detach only: the tmux session keeps running. */
  onClosePane: () => void;
  /** The menu closed without an action (focus goes back to the terminal). */
  onClosed: () => void;
  children: ReactNode;
}

type Action = 'copy' | 'paste' | 'select-all' | 'clear' | 'find' | 'split-right' | 'split-down' | 'new-tab' | 'close-pane';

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
  onSplit,
  onNewTab,
  onClosePane,
  onClosed,
  children,
}: TerminalContextMenuProps) {
  const t = useMessages().terminal.menu;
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
      case 'split-right':
        onSplit('row');
        break;
      case 'split-down':
        onSplit('column');
        break;
      case 'new-tab':
        onNewTab();
        break;
      case 'close-pane':
        onClosePane();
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
          aria-label={t.ariaLabel}
          className={cn(
            'app-no-drag z-50 min-w-[12rem] overflow-hidden rounded-md border border-border-strong bg-popover p-1 text-popover-foreground shadow-(--th-shadow-popover)',
            'data-[state=open]:animate-in data-[state=open]:fade-in-0',
          )}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            runPending();
          }}
        >
          <ContextMenu.Item data-testid="terminal-menu-copy" className={ITEM_CLASS} disabled={!selection} onSelect={choose('copy')}>
            <Copy />
            {t.copy}
            <Kbd className="ml-auto">{hint('⌘C')}</Kbd>
          </ContextMenu.Item>
          <ContextMenu.Item data-testid="terminal-menu-paste" className={ITEM_CLASS} onSelect={choose('paste')}>
            <ClipboardPaste />
            {t.paste}
            <Kbd className="ml-auto">{hint('⌘V')}</Kbd>
          </ContextMenu.Item>
          <ContextMenu.Item data-testid="terminal-menu-select-all" className={ITEM_CLASS} onSelect={choose('select-all')}>
            <TextSelect />
            {t.selectAll}
            <Kbd className="ml-auto">{hint('⌘A')}</Kbd>
          </ContextMenu.Item>
          <ContextMenu.Separator className="-mx-1 my-1 h-px bg-border-subtle" />
          <ContextMenu.Item data-testid="terminal-menu-clear" className={ITEM_CLASS} onSelect={choose('clear')}>
            <Eraser />
            {t.clear}
            <Kbd className="ml-auto">{hint('⇧⌘K')}</Kbd>
          </ContextMenu.Item>
          <ContextMenu.Item data-testid="terminal-menu-find" className={ITEM_CLASS} onSelect={choose('find')}>
            <Search />
            {t.find}
            <Kbd className="ml-auto">{hint('⌘F')}</Kbd>
          </ContextMenu.Item>
          <ContextMenu.Separator className="-mx-1 my-1 h-px bg-border-subtle" />
          <ContextMenu.Item data-testid="terminal-menu-split-right" className={ITEM_CLASS} onSelect={choose('split-right')}>
            <Columns2 />
            {t.splitRight}
            <Kbd className="ml-auto">{hint('⌘D')}</Kbd>
          </ContextMenu.Item>
          <ContextMenu.Item data-testid="terminal-menu-split-down" className={ITEM_CLASS} onSelect={choose('split-down')}>
            <Rows2 />
            {t.splitDown}
            <Kbd className="ml-auto">{hint('⇧⌘D')}</Kbd>
          </ContextMenu.Item>
          <ContextMenu.Item data-testid="terminal-menu-new-tab" className={ITEM_CLASS} onSelect={choose('new-tab')}>
            <SquarePlus />
            {t.newTab}
            <Kbd className="ml-auto">{hint('⌘T')}</Kbd>
          </ContextMenu.Item>
          <ContextMenu.Separator className="-mx-1 my-1 h-px bg-border-subtle" />
          <ContextMenu.Item
            data-testid="terminal-menu-close-pane"
            className={ITEM_CLASS}
            title={t.closePaneTitle}
            onSelect={choose('close-pane')}
          >
            <X />
            {t.closePane}
            <Kbd className="ml-auto">{hint('⌘W')}</Kbd>
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}
