import { Badge } from '@renderer/components/ui/badge';
import { useMessages } from '@renderer/stores/language-store';

import { SkillsView } from './SkillsView';

/**
 * Agents view (D7). Phase 2 ships only the Skills sub-view: the header reads
 * "Agents › Skills" and there are no empty Activity / Commands tabs.
 */
export function AgentsView() {
  const m = useMessages().skills;
  return (
    <section
      data-testid="agents-view"
      aria-label={m.label}
      // No font ligatures: names, paths and Source must show the exact characters.
      className="flex min-h-0 min-w-0 flex-1 flex-col [font-variant-ligatures:none]"
    >
      <header className="app-drag flex h-titlebar shrink-0 items-center gap-2 border-b border-border-subtle pr-2.5 pl-4">
        <h1 className="flex items-center gap-1.5 text-base font-semibold tracking-tight">
          <span className="text-muted-foreground">{m.agentsTitle}</span>
          <span aria-hidden className="text-subtle-foreground">
            ›
          </span>
          <span>{m.skillsTitle}</span>
        </h1>
        <Badge variant="secondary" title={m.readOnlyTitle}>
          {m.readOnly}
        </Badge>
      </header>
      <SkillsView />
    </section>
  );
}
