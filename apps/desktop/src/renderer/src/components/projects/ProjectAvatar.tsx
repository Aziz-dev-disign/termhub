import type { CSSProperties } from 'react';
import type { Project } from '@termhub/shared';
import { AlertTriangle } from 'lucide-react';

import { projectColorOf, projectIconOf } from '@renderer/lib/project-appearance';
import { cn } from '@renderer/lib/utils';

interface ProjectAvatarProps {
  project: Pick<Project, 'color' | 'icon' | 'availability'>;
  size?: 'sm' | 'lg';
  className?: string;
}

const SIZE = {
  sm: 'size-[18px] rounded-[5px] [&_svg]:size-[11px]',
  lg: 'size-9 rounded-lg [&_svg]:size-[18px]',
} as const;

/**
 * Project icon on a tile tinted with the project color. An unavailable
 * folder replaces it with a warning glyph, so the state reads at a glance.
 */
export function ProjectAvatar({ project, size = 'sm', className }: ProjectAvatarProps) {
  const unavailable = project.availability !== 'available';
  const Icon = unavailable ? AlertTriangle : projectIconOf(project.icon);
  const color = unavailable ? 'var(--th-warning)' : projectColorOf(project.color);
  return (
    <span
      aria-hidden
      // The glyph uses `th-project-ink` (darkened on the light theme), the tile the raw color.
      className={cn('th-project-ink inline-flex shrink-0 items-center justify-center', SIZE[size], className)}
      style={{
        '--th-project-color': color,
        backgroundColor: `color-mix(in srgb, ${color} 16%, transparent)`,
        boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${color} 22%, transparent)`,
      } as CSSProperties}
    >
      <Icon strokeWidth={2.2} />
    </span>
  );
}
