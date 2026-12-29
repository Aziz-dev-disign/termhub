import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';

import { Input } from '@renderer/components/ui/input';
import { Kbd } from '@renderer/components/ui/kbd';
import { Panel, PanelContent, PanelHeader } from '@renderer/components/ui/panel';
import {
  SHORTCUT_CATALOG,
  SHORTCUT_GROUPS,
  entryKeys,
  filterShortcuts,
  shortcutKeyLabel,
  shortcutLabel,
  shortcutNote,
} from '@renderer/lib/shortcut-catalog';
import { useMessages } from '@renderer/stores/language-store';

/** Settings > Shortcuts: read-only, searchable list of the implemented shortcuts. */
export function ShortcutsSection() {
  const texts = useMessages().shortcuts;
  const [query, setQuery] = useState('');
  // Shortcuts that only exist on macOS (hide, Dock…) are not listed elsewhere.
  const shown = useMemo(
    () => filterShortcuts(SHORTCUT_CATALOG, query, texts).filter((entry) => entryKeys(entry) !== null),
    [query, texts],
  );

  return (
    <>
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-subtle-foreground" />
        <Input
          data-testid="shortcuts-search"
          aria-label={texts.section.search}
          placeholder={texts.section.searchPlaceholder}
          className="pl-8"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      {shown.length === 0 ? (
        <p data-testid="shortcuts-empty" className="text-sm text-muted-foreground">
          {texts.section.noMatch(query.trim())}
        </p>
      ) : null}
      {SHORTCUT_GROUPS.map((group) => {
        const entries = shown.filter((entry) => entry.group === group);
        if (entries.length === 0) return null;
        return (
          <Panel key={group} data-testid="shortcuts-group" data-group={group}>
            <PanelHeader title={texts.groups[group]} />
            <PanelContent className="py-1">
              <ul className="divide-y divide-border-subtle/70">
                {entries.map((entry) => {
                  const note = shortcutNote(texts, entry);
                  return (
                  <li
                    key={entry.id}
                    data-testid="shortcut-row"
                    data-shortcut-id={entry.id}
                    className="flex items-center justify-between gap-4 py-2"
                  >
                    <span className="grid min-w-0 gap-0.5">
                      <span className="text-sm text-foreground/90">{shortcutLabel(texts, entry)}</span>
                      {note ? <span className="text-xs text-muted-foreground">{note}</span> : null}
                    </span>
                    <span className="flex shrink-0 items-center gap-1">
                      {(entryKeys(entry) ?? []).map((key, index) =>
                        key === '/' ? (
                          <span key={index} className="px-0.5 text-xs text-subtle-foreground">
                            /
                          </span>
                        ) : (
                          <Kbd key={index}>{shortcutKeyLabel(texts, key)}</Kbd>
                        ),
                      )}
                    </span>
                  </li>
                  );
                })}
              </ul>
            </PanelContent>
          </Panel>
        );
      })}
      <p className="text-xs text-subtle-foreground">{texts.section.notCustomizable}</p>
    </>
  );
}
