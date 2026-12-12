import { describe, expect, it } from 'vitest';
import { modalSurfaceOpen, OPEN_MODAL_SELECTOR } from './focus-guard';

const root = (found: boolean, seen: string[] = []): Pick<ParentNode, 'querySelector'> => ({
  querySelector: ((selector: string) => {
    seen.push(selector);
    return found ? ({} as Element) : null;
  }) as ParentNode['querySelector'],
});

describe('modalSurfaceOpen', () => {
  it('is true when an open dialog is in the document', () => {
    expect(modalSurfaceOpen(root(true))).toBe(true);
  });

  it('is false when no open dialog is found', () => {
    expect(modalSurfaceOpen(root(false))).toBe(false);
  });

  it('only matches OPEN dialogs and alert dialogs (a closing one no longer blocks)', () => {
    const seen: string[] = [];
    modalSurfaceOpen(root(false, seen));
    expect(seen).toEqual([OPEN_MODAL_SELECTOR]);
    expect(OPEN_MODAL_SELECTOR).toContain('[role="dialog"][data-state="open"]');
    expect(OPEN_MODAL_SELECTOR).toContain('[role="alertdialog"][data-state="open"]');
    expect(OPEN_MODAL_SELECTOR).not.toContain('menu');
  });
});
