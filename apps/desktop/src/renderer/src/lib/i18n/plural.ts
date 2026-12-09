/**
 * Plural helpers for catalog functions. English: 1 is singular. French: 0
 * and 1 are singular ("0 session", "1 session", "2 sessions").
 */
export function enPlural(n: number, one: string, other: string): string {
  return n === 1 ? one : other;
}

export function frPlural(n: number, one: string, other: string): string {
  return Math.abs(n) < 2 ? one : other;
}
