/** One record of `git diff --numstat -z`. */
export interface NumstatRecord {
  /** Destination path (the new path of a rename / copy). */
  path: string;
  /** Source of a rename / copy, else null. */
  originalPath: string | null;
  /** null when binary. */
  added: number | null;
  deleted: number | null;
  binary: boolean;
}

export class NumstatParseError extends Error {
  override readonly name = 'NumstatParseError';
}

const RECORD = /^(\d+|-)\t(\d+|-)\t/;

/**
 * Parses `git diff --numstat -z` output:
 *   `<added>\t<deleted>\t<path>\0`
 *   `<added>\t<deleted>\t\0<source>\0<destination>\0`   (rename / copy)
 *   `-\t-\t...`                                          (binary)
 * Anything else throws NumstatParseError (never a partial result).
 */
export function parseNumstatZ(stdout: string): NumstatRecord[] {
  const tokens = stdout.split('\0');
  if (tokens.length > 0 && tokens[tokens.length - 1] === '') tokens.pop();
  const records: NumstatRecord[] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index] ?? '';
    const match = RECORD.exec(token);
    if (!match) throw new NumstatParseError('Invalid numstat record');
    const addedField = match[1] ?? '';
    const deletedField = match[2] ?? '';
    const binary = addedField === '-';
    if (binary !== (deletedField === '-')) throw new NumstatParseError('Invalid numstat counts');
    let path = token.slice(match[0].length);
    let originalPath: string | null = null;
    if (path.length === 0) {
      const source = tokens[index + 1];
      const destination = tokens[index + 2];
      if (source === undefined || destination === undefined || source.length === 0 || destination.length === 0) {
        throw new NumstatParseError('Truncated rename record');
      }
      originalPath = source;
      path = destination;
      index += 2;
    }
    records.push({
      path,
      originalPath,
      added: binary ? null : Number(addedField),
      deleted: binary ? null : Number(deletedField),
      binary,
    });
  }
  return records;
}

export interface LineStat {
  added: number | null;
  deleted: number | null;
  binary: boolean;
}

/**
 * Indexes records by destination path. A path present twice (a type change
 * is a deletion plus an addition of the same path) is summed; binary wins.
 */
export function numstatByPath(records: readonly NumstatRecord[]): Map<string, LineStat> {
  const byPath = new Map<string, LineStat>();
  for (const record of records) {
    const previous = byPath.get(record.path);
    if (!previous) {
      byPath.set(record.path, { added: record.added, deleted: record.deleted, binary: record.binary });
      continue;
    }
    const binary = previous.binary || record.binary;
    byPath.set(record.path, {
      binary,
      added: binary ? null : (previous.added ?? 0) + (record.added ?? 0),
      deleted: binary ? null : (previous.deleted ?? 0) + (record.deleted ?? 0),
    });
  }
  return byPath;
}
