/**
 * Neutralization of configured filter drivers (clean / smudge / process).
 *
 * `git status` re-hashes stat-dirty tracked files through the clean filter (or
 * the long-running `process` filter) selected by `.gitattributes`,
 * `.git/info/attributes` or `core.attributesFile`. The driver itself is a
 * shell command read from git config, and a repository's own `.git/config`
 * (or a file it includes) is not trustworthy: it travels with a zip, a tarball
 * or a shared drive. TermHub never runs those commands.
 *
 * Mechanism: list every `filter.<name>.*` key with `git config -z
 * --get-regexp` (reading config executes nothing), then pass, for each driver
 * name, command-line config that overrides every config file:
 *   -c filter.<name>.clean= -c filter.<name>.smudge= -c filter.<name>.process=
 *   -c filter.<name>.required=false
 * An empty command means "no filter" for git; `required=false` keeps a
 * `required` driver from turning the skipped filter into a fatal error.
 * Proven on the installed git by the marker-file integration tests.
 */

/** Above this many distinct drivers the repository is refused (fail closed, bounded argv). */
export const MAX_FILTER_DRIVERS = 64;

export type FilterDriverParse =
  | { ok: true; names: string[] }
  | { ok: false; reason: 'too-many' | 'unsafe-name' };

/**
 * Parses the output of `git config -z --get-regexp '^filter\.'` (entries are
 * `key\nvalue\0`, or `key\0` for a valueless key). Returns the distinct driver
 * names (subsection, case preserved). A name that cannot be expressed safely as
 * a `-c` key (contains `=`, which `-c` splits on, or a control character) makes
 * the whole result unsafe: the caller must not run `status` at all.
 */
export function parseFilterDrivers(stdout: string): FilterDriverParse {
  const names = new Set<string>();
  for (const entry of stdout.split('\0')) {
    if (entry.length === 0) continue;
    const newline = entry.indexOf('\n');
    const key = newline === -1 ? entry : entry.slice(0, newline);
    if (!key.toLowerCase().startsWith('filter.')) continue;
    const lastDot = key.lastIndexOf('.');
    // `filter.<var>` without a subsection does not define a driver.
    if (lastDot <= 'filter'.length) continue;
    const name = key.slice('filter.'.length, lastDot);
    if (name.includes('=') || /[\u0000-\u001f\u007f]/.test(name)) return { ok: false, reason: 'unsafe-name' };
    names.add(name);
    if (names.size > MAX_FILTER_DRIVERS) return { ok: false, reason: 'too-many' };
  }
  return { ok: true, names: [...names] };
}

/** `-c` arguments disabling every given driver (see the module comment). */
export function filterNeutralizationArgs(names: readonly string[]): string[] {
  const args: string[] = [];
  for (const name of names) {
    for (const setting of ['clean=', 'smudge=', 'process=', 'required=false']) {
      args.push('-c', `filter.${name}.${setting}`);
    }
  }
  return args;
}
