import type { LucideIcon } from 'lucide-react';
import {
  BookOpen,
  Box,
  Cloud,
  Code,
  Cpu,
  Database,
  FlaskConical,
  Folder,
  Globe,
  Layers,
  Package,
  Rocket,
  Server,
  Smartphone,
  Terminal,
  Wrench,
} from 'lucide-react';
/*
 * The only value import of the project allowlists in the renderer: keep it
 * here so that switching to a zod-free entry point is a one-line change.
 */
import { PROJECT_COLORS, PROJECT_ICONS, type ProjectColor, type ProjectIcon } from '@termhub/shared/constants';

export { PROJECT_COLORS, PROJECT_ICONS };
export type { ProjectColor, ProjectIcon };

/**
 * Explicit, typed map from the allowlisted icon ids to lucide components.
 * `Record<ProjectIcon, …>` makes the compiler flag any id added to the
 * allowlist without a component here.
 */
export const PROJECT_ICON_COMPONENTS: Record<ProjectIcon, LucideIcon> = {
  folder: Folder,
  code: Code,
  terminal: Terminal,
  server: Server,
  database: Database,
  globe: Globe,
  smartphone: Smartphone,
  package: Package,
  box: Box,
  cpu: Cpu,
  cloud: Cloud,
  'flask-conical': FlaskConical,
  rocket: Rocket,
  'book-open': BookOpen,
  wrench: Wrench,
  layers: Layers,
};

/** Human labels, used as accessible names in the pickers. */
export const PROJECT_ICON_LABELS: Record<ProjectIcon, string> = {
  folder: 'Folder',
  code: 'Code',
  terminal: 'Terminal',
  server: 'Server',
  database: 'Database',
  globe: 'Globe',
  smartphone: 'Smartphone',
  package: 'Package',
  box: 'Box',
  cpu: 'CPU',
  cloud: 'Cloud',
  'flask-conical': 'Flask',
  rocket: 'Rocket',
  'book-open': 'Book',
  wrench: 'Wrench',
  layers: 'Layers',
};

export const PROJECT_COLOR_LABELS: Record<ProjectColor, string> = {
  '#9B80F5': 'Violet',
  '#55C58A': 'Green',
  '#6CA0F0': 'Blue',
  '#E5B567': 'Amber',
  '#F06C6C': 'Red',
  '#F08CC0': 'Pink',
  '#5CC8C8': 'Teal',
  '#85858F': 'Gray',
};

/** Defaults proposed when creating a project. */
export const DEFAULT_PROJECT_COLOR: ProjectColor = PROJECT_COLORS[0];
export const DEFAULT_PROJECT_ICON: ProjectIcon = 'folder';

/** Display fallbacks for projects stored without color/icon (both are nullable). */
export function projectColorOf(color: ProjectColor | null): string {
  return color ?? 'var(--th-text-secondary)';
}

export function projectIconOf(icon: ProjectIcon | null): LucideIcon {
  return PROJECT_ICON_COMPONENTS[icon ?? DEFAULT_PROJECT_ICON];
}

/** Last path segment, used to prefill the project name. */
export function folderNameOf(path: string): string {
  const segments = path.split('/').filter((segment) => segment.length > 0);
  return segments.at(-1) ?? path;
}

/** Case-insensitive match on name or path. */
export function matchesProjectQuery(project: { name: string; path: string }, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) return true;
  return project.name.toLowerCase().includes(needle) || project.path.toLowerCase().includes(needle);
}
