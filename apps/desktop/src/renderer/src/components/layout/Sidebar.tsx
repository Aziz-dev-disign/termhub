import type { ReactNode } from 'react';
import { AlertTriangle, LayoutGrid, Search, Settings, SquareTerminal } from 'lucide-react';

import { ProjectList } from '@renderer/components/projects/ProjectList';
import { ProjectSearch } from '@renderer/components/projects/ProjectSearch';
import { SessionList } from '@renderer/components/sessions/SessionList';
import { Kbd } from '@renderer/components/ui/kbd';
import { unreadableTotal, warningText } from '@renderer/lib/unreadable-records';
import { cn } from '@renderer/lib/utils';
import { useMessages } from '@renderer/stores/language-store';
import { useSessionsStore } from '@renderer/stores/sessions-store';
import { useUiStore, type View } from '@renderer/stores/ui-store';
import { useUnreadableRecordsStore } from '@renderer/stores/unreadable-records-store';

import { Logo } from './Logo';

export function Sidebar() {
  const m = useMessages();
  return (
    <aside
      data-testid="sidebar"
      className="flex w-sidebar shrink-0 flex-col border-r border-sidebar-border bg-sidebar"
    >
      {/* Title bar strip: draggable, leaves room for the traffic lights. */}
      <div className="app-drag flex h-titlebar shrink-0 items-center pl-traffic-lights">
        <Logo />
      </div>

      <ProjectSearch />

      <nav aria-label={m.layout.sidebar.views} className="shrink-0 px-2 pb-3">
        <NavItem view="home" testId="nav-home" icon={<LayoutGrid />}>
          {m.layout.sidebar.home}
        </NavItem>
        <NavItem view="workspace" testId="nav-workspace" icon={<SquareTerminal />}>
          {m.layout.sidebar.workspace}
        </NavItem>
        <SearchItem />
      </nav>

      <ProjectList />

      <UnreadableRecordsWarning />

      <SessionList />

      <div className="shrink-0 border-t border-sidebar-border px-2 py-2">
        <NavItem
          view="settings"
          testId="nav-settings"
          icon={<Settings />}
          trailing={<Kbd>⌘,</Kbd>}
        >
          {m.layout.sidebar.settings}
        </NavItem>
      </div>
    </aside>
  );
}

/**
 * Phase 8: records Main could not read (partially corrupted database), sessions
 * and projects. Non-blocking; "Review…" lists them and allows an explicit,
 * confirmed deletion of their metadata.
 */
function UnreadableRecordsWarning() {
  const listingCount = useSessionsStore((s) => s.unreadableRecords);
  const records = useUnreadableRecordsStore((s) => s.records);
  const openReview = useUnreadableRecordsStore((s) => s.openDialog);
  const count = unreadableTotal(records, listingCount);
  const m = useMessages();
  if (count <= 0) return null;
  return (
    <div
      role="status"
      data-testid="unreadable-records-warning"
      data-count={count}
      className="mx-2 mb-2 flex shrink-0 gap-2 rounded-md border border-warning/30 bg-warning/8 px-2.5 py-1.5 text-2xs text-foreground/85"
    >
      <AlertTriangle className="mt-px size-3 shrink-0 text-warning" />
      <div className="grid min-w-0 gap-1">
        <span>{warningText(records, count, m.recovery.unreadable)}</span>
        <button
          type="button"
          data-testid="unreadable-records-review-btn"
          onClick={openReview}
          className="app-no-drag w-fit rounded-sm font-medium text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          {m.layout.sidebar.review}
        </button>
      </div>
    </div>
  );
}

const NAV_ITEM_CLASS = cn(
  'app-no-drag flex h-7 w-full items-center gap-2.5 rounded-md px-2.5 text-base outline-none transition-colors',
  'focus-visible:ring-2 focus-visible:ring-ring/50 [&_svg]:size-[15px] [&_svg]:shrink-0',
);

/** Opens the global search palette (same as ⌘K). */
function SearchItem() {
  const openPalette = useUiStore((s) => s.openPalette);
  const m = useMessages();
  return (
    <button
      type="button"
      data-testid="nav-search"
      onClick={openPalette}
      className={cn(NAV_ITEM_CLASS, 'text-muted-foreground hover:bg-surface-3/70 hover:text-foreground')}
    >
      <Search />
      <span className="flex-1 text-left">{m.layout.sidebar.search}</span>
      <Kbd>⌘K</Kbd>
    </button>
  );
}

interface NavItemProps {
  view: View;
  testId: string;
  icon: ReactNode;
  trailing?: ReactNode;
  children: ReactNode;
}

function NavItem({ view, testId, icon, trailing, children }: NavItemProps) {
  const active = useUiStore((s) => s.view === view);
  const navigate = useUiStore((s) => s.navigate);
  return (
    <button
      type="button"
      data-testid={testId}
      data-active={active ? 'true' : 'false'}
      aria-current={active ? 'page' : undefined}
      onClick={() => navigate(view)}
      className={cn(
        NAV_ITEM_CLASS,
        active
          ? 'bg-surface-3 text-foreground [&_svg]:text-primary'
          : 'text-muted-foreground hover:bg-surface-3/70 hover:text-foreground',
      )}
    >
      {icon}
      <span className="flex-1 text-left">{children}</span>
      {trailing}
    </button>
  );
}
