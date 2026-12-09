import type { Language } from '@termhub/shared/language';

/** BCP 47 locale used by Intl for each interface language. */
export const LOCALE: Readonly<Record<Language, string>> = Object.freeze({ en: 'en-US', fr: 'fr-FR' });

export function formatNumber(lang: Language, value: number): string {
  return new Intl.NumberFormat(LOCALE[lang]).format(value);
}

export function formatDateTime(lang: Language, date: Date | number, options: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' }): string {
  return new Intl.DateTimeFormat(LOCALE[lang], options).format(date);
}

/** "3 minutes ago" / "il y a 3 minutes"; `deltaMs` is negative for the past. */
export function formatRelative(lang: Language, deltaMs: number): string {
  const rtf = new Intl.RelativeTimeFormat(LOCALE[lang], { numeric: 'auto' });
  const abs = Math.abs(deltaMs);
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ['day', 86_400_000],
    ['hour', 3_600_000],
    ['minute', 60_000],
  ];
  for (const [unit, ms] of units) {
    if (abs >= ms) return rtf.format(Math.round(deltaMs / ms), unit);
  }
  return rtf.format(0, 'second');
}
