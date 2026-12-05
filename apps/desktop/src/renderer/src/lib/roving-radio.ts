import type { KeyboardEvent } from 'react';

const NEXT_KEYS = new Set(['ArrowRight', 'ArrowDown']);
const PREV_KEYS = new Set(['ArrowLeft', 'ArrowUp']);

/**
 * Keyboard behavior of a WAI-ARIA radio group made of `role="radio"`
 * buttons: arrows move focus and select, Home/End jump to the ends.
 * Pair with `tabIndex={checked ? 0 : -1}` on the radios (roving tabindex).
 */
export function handleRadioGroupKeyDown(event: KeyboardEvent<HTMLElement>): void {
  const radios = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]'));
  if (radios.length === 0) return;
  const current = radios.indexOf(document.activeElement as HTMLElement);
  let next: number;
  if (NEXT_KEYS.has(event.key)) next = current < 0 ? 0 : (current + 1) % radios.length;
  else if (PREV_KEYS.has(event.key)) next = current < 0 ? 0 : (current - 1 + radios.length) % radios.length;
  else if (event.key === 'Home') next = 0;
  else if (event.key === 'End') next = radios.length - 1;
  else return;
  event.preventDefault();
  const target = radios[next];
  target?.focus();
  target?.click();
}
