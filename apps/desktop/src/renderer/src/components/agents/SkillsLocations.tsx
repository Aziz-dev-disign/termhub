import { cn } from '@renderer/lib/utils';
import type { SkillLocationState, SkillsReady } from '@termhub/shared';
import { X } from 'lucide-react';

import { IconButton } from '@renderer/components/ui/icon-button';
import type { BadgeTone } from '@renderer/lib/skills-display';
import { useMessages } from '@renderer/stores/language-store';

import { Chip } from './skills-ui';

const STATE_TONE: Record<SkillLocationState, BadgeTone> = {
  found: 'success',
  absent: 'neutral',
  denied: 'warning',
  error: 'destructive',
  truncated: 'warning',
};

/**
 * Every location scanned for this scope with its state, count and source
 * status; what V1 deliberately does not index; whether each CLI is detected
 * (information only).
 */
export function SkillsLocations({ data, onClose }: { data: SkillsReady; onClose: () => void }) {
  const m = useMessages().skills;
  return (
    <section
      data-testid="skills-locations"
      aria-label={m.locations.title}
      className="flex max-h-[45%] min-h-0 shrink-0 flex-col overflow-y-auto border-b border-border-subtle bg-surface-2/40 px-3 py-2 text-xs"
    >
      <div className="mb-1.5 flex items-center gap-2">
        <h2 className="text-2xs font-semibold tracking-wide text-muted-foreground uppercase">{m.locations.title}</h2>
        <IconButton size="sm" label={m.locations.close} onClick={onClose} className="ml-auto">
          <X />
        </IconButton>
      </div>
      <ul className="flex flex-col gap-1">
        {data.locations.map((location) => (
          <li
            key={`${location.agent}|${location.format}|${location.scope}|${location.path}`}
            data-testid="skills-location"
            data-agent={location.agent}
            data-format={location.format}
            data-scope={location.scope}
            data-state={location.state}
            data-source={location.source}
            data-count={location.count}
            className="flex min-w-0 items-center gap-x-2"
          >
            <Chip tone={STATE_TONE[location.state]}>{m.locationStates[location.state]}</Chip>
            <span className="shrink-0 font-medium">
              {m.agents[location.agent]} · {m.formats[location.format]} · {m.scopes[location.scope]}
            </span>
            <span className="min-w-0 flex-1 truncate font-mono text-2xs text-muted-foreground select-text" title={location.path}>
              {location.path}
            </span>
            <span className="shrink-0 text-2xs text-subtle-foreground tabular-nums">{m.locations.count(location.count)}</span>
            <span
              className={cn('shrink-0 text-2xs', location.source === 'detected-locally' ? 'text-warning' : 'text-subtle-foreground')}
              title={m.sourceExplanations[location.source]}
            >
              {m.sources[location.source]}
            </span>
          </li>
        ))}
      </ul>

      <h3 className="mt-3 mb-1 text-2xs font-semibold tracking-wide text-muted-foreground uppercase">{m.locations.notIndexedTitle}</h3>
      <ul className="flex flex-col gap-0.5">
        {data.notIndexed.map((kind) => (
          <li key={kind} data-testid="skills-not-indexed" data-kind={kind} className="text-xs">
            <span className="font-medium">{m.notIndexed[kind]}</span>
            <span className="ml-1.5 text-2xs text-subtle-foreground">{m.notIndexedExplanations[kind]}</span>
          </li>
        ))}
      </ul>

      <h3 className="mt-3 mb-1 text-2xs font-semibold tracking-wide text-muted-foreground uppercase">{m.locations.installedTitle}</h3>
      <ul className="flex flex-wrap gap-x-4 gap-y-0.5">
        {data.agents.map((info) => (
          <li
            key={info.agent}
            data-testid="skills-agent-installed"
            data-agent={info.agent}
            data-installed={info.installed === null ? 'unknown' : String(info.installed)}
            className="text-xs"
          >
            <span className="font-medium">{m.agents[info.agent]}</span>{' '}
            <span className="text-muted-foreground">
              {info.installed === null ? m.locations.installedUnknown : info.installed ? m.locations.installed : m.locations.notInstalled}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-1 text-2xs text-subtle-foreground">{m.locations.installedNote}</p>
    </section>
  );
}
