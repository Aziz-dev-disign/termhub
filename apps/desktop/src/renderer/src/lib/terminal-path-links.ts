/**
 * Detects absolute file paths (`/…`, `~/…`) in terminal output so they can be
 * Cmd+clicked. Pure text analysis: opening is done by Main, which re-validates.
 */
export interface PathMatch {
  /** Offset of the first character of the path in the text. */
  start: number;
  /** Offset just after the last character of the path. */
  end: number;
  path: string;
}

/** A path starts at the beginning of the text or after whitespace / an opening quote or bracket. */
const PATH_RE = /(^|[\s"'`(\[=<,])((?:~\/|\/)[^\s"'`<>|;()\[\]{}*?]+)/g;
/** `:12` or `:12:5` after a path (compiler / grep output) is not part of the file name. */
const LINE_SUFFIX_RE = /(?::\d+){1,2}$/;
const TRAILING_PUNCTUATION_RE = /[.,:;!?]+$/;
const MAX_MATCHES = 50;

export function findPathMatches(text: string): PathMatch[] {
  const matches: PathMatch[] = [];
  PATH_RE.lastIndex = 0;
  for (let m = PATH_RE.exec(text); m !== null && matches.length < MAX_MATCHES; m = PATH_RE.exec(text)) {
    const lead = m[1] ?? '';
    let path = m[2] ?? '';
    path = path.replace(TRAILING_PUNCTUATION_RE, '').replace(LINE_SUFFIX_RE, '').replace(TRAILING_PUNCTUATION_RE, '');
    // "/" alone, "~/" alone or a bare "//" are not paths.
    if (path.replace(/^~?\/+/, '') === '') continue;
    const start = m.index + lead.length;
    matches.push({ start, end: start + path.length, path });
  }
  return matches;
}
