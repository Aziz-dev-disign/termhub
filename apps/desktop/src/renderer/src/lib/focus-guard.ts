/**
 * Selector of an open modal surface (Radix Dialog / AlertDialog: the command
 * palette, the project and session dialogs, Settings...).
 */
export const OPEN_MODAL_SELECTOR = '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]';

/**
 * True while a modal surface is open. A terminal must not take the keyboard
 * focus on its own meanwhile (attach finished, font loaded, focus retry):
 * the keystrokes meant for the modal (e.g. a palette query, then Enter) would
 * be typed into the shell instead.
 */
export function modalSurfaceOpen(root: Pick<ParentNode, 'querySelector'> = document): boolean {
  return root.querySelector(OPEN_MODAL_SELECTOR) !== null;
}
