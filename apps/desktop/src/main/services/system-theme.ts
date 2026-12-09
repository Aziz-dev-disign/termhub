/**
 * Settings lot 4 — the macOS light / dark appearance as seen by TermHub.
 *
 * A narrow wrapper around Electron's `nativeTheme` (injected; faked in tests).
 * TermHub only ever sets its OWN `themeSource` (native dialogs, menus, title
 * bar, scrollbars of this app); it never changes the macOS appearance.
 */

export type ThemeSource = 'system' | 'light' | 'dark';

export interface SystemTheme {
  /**
   * True when the effective appearance is dark. Reflects macOS only while
   * the theme source is 'system' (the caller sets it first).
   */
  shouldUseDarkColors(): boolean;
  /** Sets the app's own theme source (never the macOS appearance). */
  setThemeSource(source: ThemeSource): void;
  /** Called when the effective appearance may have changed; returns an unsubscribe. */
  onUpdated(listener: () => void): () => void;
}

/** Minimal surface of Electron's `nativeTheme` used here. */
export interface NativeThemeLike {
  readonly shouldUseDarkColors: boolean;
  themeSource: ThemeSource;
  on(event: 'updated', listener: () => void): unknown;
  removeListener(event: 'updated', listener: () => void): unknown;
}

export function createNativeSystemTheme(nativeTheme: NativeThemeLike): SystemTheme {
  return {
    shouldUseDarkColors: () => nativeTheme.shouldUseDarkColors,
    setThemeSource: (source) => {
      if (nativeTheme.themeSource !== source) nativeTheme.themeSource = source;
    },
    onUpdated: (listener) => {
      nativeTheme.on('updated', listener);
      return () => {
        nativeTheme.removeListener('updated', listener);
      };
    },
  };
}

export type FakeSystemAppearance = 'dark' | 'light';
export const FAKE_SYSTEM_APPEARANCES: readonly FakeSystemAppearance[] = ['dark', 'light'];

export function isFakeSystemAppearance(value: unknown): value is FakeSystemAppearance {
  return value === 'dark' || value === 'light';
}

export interface FakeSystemTheme extends SystemTheme {
  /** Simulates macOS switching appearance (emits `updated` when the value changes). */
  setSystemAppearance(value: FakeSystemAppearance): void;
}

/**
 * Test-only (TERMHUB_SYSTEM_APPEARANCE_FAKE, ignored when packaged): an
 * in-memory macOS appearance. The real `nativeTheme` of the app (never macOS)
 * is still driven so native UI matches what the renderer shows: 'system' is
 * forwarded as the faked value.
 */
export function createFakeSystemTheme(initial: FakeSystemAppearance, native?: NativeThemeLike): FakeSystemTheme {
  let system: FakeSystemAppearance = initial;
  let source: ThemeSource = 'system';
  const listeners = new Set<() => void>();
  const applyNative = (): void => {
    if (!native) return;
    const effective = source === 'system' ? system : source;
    if (native.themeSource !== effective) native.themeSource = effective;
  };
  return {
    shouldUseDarkColors: () => (source === 'system' ? system : source) === 'dark',
    setThemeSource: (next) => {
      source = next;
      applyNative();
    },
    onUpdated: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setSystemAppearance: (value) => {
      if (value === system) return;
      system = value;
      applyNative();
      for (const listener of [...listeners]) listener();
    },
  };
}
