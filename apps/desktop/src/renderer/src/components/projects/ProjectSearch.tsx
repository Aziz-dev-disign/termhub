import { Search, X } from 'lucide-react';

import { useProjectsStore } from '@renderer/stores/projects-store';
import { useMessages } from '@renderer/stores/language-store';

/** Sidebar search: filters projects by name or path (client-side). Esc clears. */
export function ProjectSearch() {
  const t = useMessages().projects.search;
  const query = useProjectsStore((s) => s.query);
  const setQuery = useProjectsStore((s) => s.setQuery);

  return (
    <div className="px-2 pb-2">
      <div className="relative">
        <Search
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-subtle-foreground"
        />
        <input
          type="search"
          data-testid="project-search"
          aria-label={t.label}
          placeholder={t.label}
          spellCheck={false}
          autoComplete="off"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            if (query.length > 0) setQuery('');
            else event.currentTarget.blur();
          }}
          className="app-no-drag h-7 w-full rounded-md border border-border-subtle bg-background/70 pr-7 pl-7 text-sm text-foreground outline-none transition-colors select-text placeholder:text-subtle-foreground hover:border-border focus-visible:border-primary/60 focus-visible:ring-2 focus-visible:ring-ring/20 [&::-webkit-search-cancel-button]:hidden"
        />
        {query.length > 0 ? (
          <button
            type="button"
            aria-label={t.clear}
            title={t.clearTitle}
            onClick={() => setQuery('')}
            className="app-no-drag absolute top-1/2 right-1 inline-flex size-5 -translate-y-1/2 items-center justify-center rounded-sm text-subtle-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 [&_svg]:size-3"
          >
            <X />
          </button>
        ) : null}
      </div>
    </div>
  );
}
