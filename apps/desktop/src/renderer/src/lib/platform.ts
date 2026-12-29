/**
 * The operating system the Renderer runs on. Only used to choose the keyboard
 * shortcuts and their labels: no system access, no logic specific to how a
 * terminal is hosted (that stays in Main).
 */
export type Os = 'mac' | 'windows' | 'linux';

export function detectOs(userAgent: string): Os {
  if (/Windows/.test(userAgent)) return 'windows';
  if (/Linux|X11/.test(userAgent) && !/Android/.test(userAgent)) return 'linux';
  // macOS, and anything unrecognised (unit tests under Node): the reference table of the app.
  return 'mac';
}

export const OS: Os = detectOs(typeof navigator === 'undefined' ? '' : navigator.userAgent);
