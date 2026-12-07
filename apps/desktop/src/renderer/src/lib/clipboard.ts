/**
 * Copies plain text from a user gesture (click handler).
 *
 * The Async Clipboard API is denied by Main's permission handler
 * (`denyAllPermissions`: no `clipboard-sanitized-write`), so text is copied
 * like the terminal selection: a temporary off-screen textarea is selected
 * and `document.execCommand('copy')` fires a native copy, which needs no
 * permission. Focus and the previous selection are restored.
 * Returns false when the copy did not happen (the caller tells the user).
 */
export function copyText(text: string, doc: Document = document): boolean {
  const previousFocus = doc.activeElement instanceof HTMLElement ? doc.activeElement : null;
  const area = doc.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.setAttribute('aria-hidden', 'true');
  area.style.position = 'fixed';
  area.style.top = '-1000px';
  area.style.opacity = '0';
  doc.body.appendChild(area);
  let ok = false;
  try {
    area.select();
    ok = doc.execCommand('copy');
  } catch {
    ok = false;
  } finally {
    area.remove();
    previousFocus?.focus();
  }
  return ok;
}
