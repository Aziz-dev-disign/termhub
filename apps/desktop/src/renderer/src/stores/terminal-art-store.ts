import { create } from 'zustand';
import type { TerminalArtImageInfo, TerminalArtPreferences, TerminalArtRendered } from '@termhub/shared';

import { fromThrown, preloadMissing, toAppError, type AppError } from '@renderer/lib/app-error';
import { getTermHubApi } from '@renderer/lib/termhub-api';

/**
 * Phase 12 (v1 reduced scope): Terminal Art preferences, imported images, and
 * the rendered ASCII lines for the currently selected image. READ/WRITE, but
 * TermHub never injects this into the tmux/xterm.js data stream — it is only
 * ever shown by a separate, idle-only visual layer (see WorkspaceEmptyState).
 */
interface TerminalArtState {
  preferences: TerminalArtPreferences | null;
  images: TerminalArtImageInfo[];
  rendered: TerminalArtRendered | null;
  loading: boolean;
  error: AppError | null;
  load: () => Promise<void>;
  setEnabled: (enabled: boolean) => Promise<void>;
  selectImage: (imageId: string | null) => Promise<void>;
  importImage: (data: string, extension: 'png' | 'jpg' | 'jpeg' | 'webp') => Promise<boolean>;
  deleteImage: (imageId: string) => Promise<void>;
  fetchRendered: (columns: number) => Promise<void>;
}

const CTX = 'terminal-art' as const;

export const useTerminalArtStore = create<TerminalArtState>()((set, get) => ({
  preferences: null,
  images: [],
  rendered: null,
  loading: false,
  error: null,

  load: async () => {
    const api = getTermHubApi();
    if (!api) {
      set({ error: preloadMissing(CTX) });
      return;
    }
    set({ loading: true });
    try {
      const [prefsResult, imagesResult] = await Promise.all([
        api.terminalArt.getPreferences(),
        api.terminalArt.listImages(),
      ]);
      if (!prefsResult.ok) {
        set({ error: toAppError(CTX, prefsResult) });
        return;
      }
      if (!imagesResult.ok) {
        set({ error: toAppError(CTX, imagesResult) });
        return;
      }
      set({ preferences: prefsResult.data, images: imagesResult.data, error: null });
    } catch (cause) {
      set({ error: fromThrown(CTX, cause) });
    } finally {
      set({ loading: false });
    }
  },

  setEnabled: async (enabled) => {
    const current = get().preferences ?? { enabled: false, imageId: null };
    const api = getTermHubApi();
    if (!api) return;
    const result = await api.terminalArt.setPreferences({ ...current, enabled });
    if (result.ok) set({ preferences: result.data, error: null });
    else set({ error: toAppError(CTX, result) });
  },

  selectImage: async (imageId) => {
    const current = get().preferences ?? { enabled: false, imageId: null };
    const api = getTermHubApi();
    if (!api) return;
    const result = await api.terminalArt.setPreferences({ ...current, imageId });
    if (result.ok) set({ preferences: result.data, rendered: null, error: null });
    else set({ error: toAppError(CTX, result) });
  },

  importImage: async (data, extension) => {
    const api = getTermHubApi();
    if (!api) return false;
    const result = await api.terminalArt.importImage({ data, extension });
    if (!result.ok) {
      set({ error: toAppError(CTX, result) });
      return false;
    }
    set((s) => ({ images: [...s.images, result.data], error: null }));
    // An import is a clear intent to use that image now: select it (and turn
    // Terminal Art on if it was off), instead of leaving the user to find and
    // click it themselves with no visible change otherwise.
    await get().selectImage(result.data.id);
    const current = get().preferences;
    if (current && !current.enabled) await get().setEnabled(true);
    return true;
  },

  deleteImage: async (imageId) => {
    const api = getTermHubApi();
    if (!api) return;
    const result = await api.terminalArt.deleteImage({ imageId });
    if (!result.ok) {
      set({ error: toAppError(CTX, result) });
      return;
    }
    set((s) => ({
      images: s.images.filter((i) => i.id !== imageId),
      preferences: s.preferences?.imageId === imageId ? { ...s.preferences, imageId: null } : s.preferences,
      rendered: s.preferences?.imageId === imageId ? null : s.rendered,
      error: null,
    }));
  },

  fetchRendered: async (columns) => {
    const api = getTermHubApi();
    if (!api) return;
    const result = await api.terminalArt.getRendered({ columns });
    if (result.ok) set({ rendered: result.data });
  },
}));
