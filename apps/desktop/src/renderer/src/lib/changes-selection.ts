import type { ChangeEntry, ChangesListing } from '@termhub/shared';

import { findEntry, type EntryKey } from './changes-filter';

/**
 * Selection rules of the File Changes Explorer across refreshes (pure).
 *
 * The selection is kept by KEY (area + path), never by entry id: ids are only
 * valid inside one scan. After each listing the selected key is looked up in
 * the new entries:
 * - found, same fingerprint as the diff shown: the diff is still current;
 * - found, different fingerprint (or no usable diff): the diff is refetched
 *   for the new entry id, the old one being shown as outdated meanwhile;
 * - not found: the selection is dropped and the user is told why.
 */

export type DiffAction = 'keep' | 'refetch' | 'clear';

export interface Reconciled {
  selected: EntryKey | null;
  /** The previously selected file is no longer in the list. */
  gone: boolean;
  diff: DiffAction;
}

export function listingEntries(listing: ChangesListing | null): ChangeEntry[] {
  return listing?.state === 'repository' ? listing.entries : [];
}

/**
 * @param selected      key selected before the new listing
 * @param shownFingerprint fingerprint of the diff currently shown for it (null: none / failed)
 */
export function reconcileSelection(
  selected: EntryKey | null,
  shownFingerprint: string | null,
  listing: ChangesListing,
): Reconciled {
  if (!selected) return { selected: null, gone: false, diff: 'clear' };
  const entry = findEntry(listingEntries(listing), selected);
  if (!entry) return { selected: null, gone: true, diff: 'clear' };
  return { selected, gone: false, diff: shownFingerprint !== null && shownFingerprint === entry.fingerprint ? 'keep' : 'refetch' };
}

/** A diff is outdated when the selected entry now has another fingerprint than the one it was computed for. */
export function isDiffOutdated(diffFingerprint: string | null, entry: Pick<ChangeEntry, 'fingerprint'> | null): boolean {
  return diffFingerprint !== null && entry !== null && diffFingerprint !== entry.fingerprint;
}
