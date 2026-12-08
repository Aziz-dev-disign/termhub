/**
 * Default Terminal Art gallery (Phase 12 v1): small ORIGINAL geometric
 * patterns, not photos and not reproductions of any existing character or
 * artwork (TermHub cannot generate or ship copyrighted manga art). A user
 * who wants a manga portrait imports their own image instead; it goes
 * through the same ASCII conversion as any other import.
 */
export interface DefaultGalleryEntry {
  id: string;
  name: string;
  /** Already-rendered ASCII lines (no image decoding needed for these). */
  lines: string[];
}

export const DEFAULT_GALLERY: readonly DefaultGalleryEntry[] = [
  {
    id: 'default-diamond',
    name: 'Diamond',
    lines: ['    .    ', '   .:.   ', '  .:#:.  ', ' .:#@#:. ', '.:#@@@#:.', ' ":#@#:" ', '  ":#:"  ', '   ":"   ', '    "    '],
  },
  {
    id: 'default-waves',
    name: 'Waves',
    lines: ['.  .  .  .  .', ' :  :  :  : ', '  -  -  -  -', '   =  =  =  ', '    +  +  + ', '     *  *   ', '      #     '],
  },
];
