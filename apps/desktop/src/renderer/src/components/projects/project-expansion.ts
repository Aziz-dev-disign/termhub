import { create } from 'zustand';

/**
 * Which sidebar projects are expanded (their sessions shown inline).
 * In memory only: deliberately not persisted (collapsed at each launch).
 */
interface ProjectExpansionState {
  expanded: ReadonlySet<string>;
  toggle: (projectId: string) => void;
  expand: (projectId: string) => void;
}

export const useProjectExpansion = create<ProjectExpansionState>()((set) => ({
  expanded: new Set<string>(),
  toggle: (projectId) =>
    set((s) => {
      const expanded = new Set(s.expanded);
      if (expanded.has(projectId)) expanded.delete(projectId);
      else expanded.add(projectId);
      return { expanded };
    }),
  expand: (projectId) =>
    set((s) => (s.expanded.has(projectId) ? s : { expanded: new Set(s.expanded).add(projectId) })),
}));
