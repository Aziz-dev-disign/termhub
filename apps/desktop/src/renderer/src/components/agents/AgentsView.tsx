import { useRef, type KeyboardEvent } from 'react';

import { Badge } from '@renderer/components/ui/badge';
import { cn } from '@renderer/lib/utils';
import { useMessages } from '@renderer/stores/language-store';
import { useUiStore, type AgentsSubView } from '@renderer/stores/ui-store';

import { CommandsView } from './CommandsView';
import { SkillsView } from './SkillsView';

const SUB_VIEWS: readonly AgentsSubView[] = ['skills', 'commands'];

/**
 * Agents view (D7): "Agents › Skills" (Agent Intelligence phase 2) and
 * "Agents › Commands" (phase 3), switched by the tabs of the header. Both are
 * READ-ONLY. Only the shown sub-view is mounted (Skills watches its
 * locations only while shown).
 */
export function AgentsView() {
  const m = useMessages();
  const sub = useUiStore((s) => s.agentsView);
  const setSub = useUiStore((s) => s.setAgentsView);
  const tabRefs = useRef<Partial<Record<AgentsSubView, HTMLButtonElement | null>>>({});
  const title = sub === 'commands' ? m.commands.commandsTitle : m.skills.skillsTitle;
  const readOnlyTitle = sub === 'commands' ? m.commands.readOnlyTitle : m.skills.readOnlyTitle;

  // Tabs pattern: ←/→ move between the two tabs (and show them).
  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const index = SUB_VIEWS.indexOf(sub);
    const next = SUB_VIEWS[(index + (event.key === 'ArrowRight' ? 1 : SUB_VIEWS.length - 1)) % SUB_VIEWS.length] ?? sub;
    setSub(next);
    tabRefs.current[next]?.focus();
  };

  return (
    <section
      data-testid="agents-view"
      data-sub-view={sub}
      aria-label={sub === 'commands' ? m.commands.label : m.skills.label}
      // No font ligatures: names, paths, syntaxes and Source must show the exact characters.
      className="flex min-h-0 min-w-0 flex-1 flex-col [font-variant-ligatures:none]"
    >
      <header className="app-drag flex h-titlebar shrink-0 items-center gap-2 border-b border-border-subtle pr-2.5 pl-4">
        <h1 className="flex items-center gap-1.5 text-base font-semibold tracking-tight">
          <span className="text-muted-foreground">{m.skills.agentsTitle}</span>
          <span aria-hidden className="text-subtle-foreground">
            ›
          </span>
          <span data-testid="agents-sub-title">{title}</span>
        </h1>
        <Badge variant="secondary" title={readOnlyTitle}>
          {m.skills.readOnly}
        </Badge>
        <div role="tablist" aria-label={m.commands.tabs.label} className="app-no-drag ml-3 flex items-center gap-0.5 rounded-md border border-border p-0.5">
          {SUB_VIEWS.map((value) => {
            const active = value === sub;
            return (
              <button
                key={value}
                ref={(node) => {
                  tabRefs.current[value] = node;
                }}
                type="button"
                role="tab"
                id={`agents-tab-${value}`}
                data-testid={`agents-tab-${value}`}
                aria-selected={active}
                aria-controls={`agents-panel-${value}`}
                tabIndex={active ? 0 : -1}
                onClick={() => setSub(value)}
                onKeyDown={onTabKeyDown}
                className={cn(
                  'h-5 rounded-sm px-2 text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50',
                  active ? 'bg-primary/15 text-foreground' : 'text-muted-foreground hover:bg-surface-3 hover:text-foreground',
                )}
              >
                {m.commands.tabs[value]}
              </button>
            );
          })}
        </div>
      </header>
      <div role="tabpanel" id={`agents-panel-${sub}`} aria-labelledby={`agents-tab-${sub}`} className="flex min-h-0 min-w-0 flex-1 flex-col">
        {sub === 'commands' ? <CommandsView /> : <SkillsView />}
      </div>
    </section>
  );
}
