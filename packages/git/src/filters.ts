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

export type ConfigSubsectionParse = FilterDriverParse;

/**
 * Parses the output of `git config -z --get-regexp '^<section>\.'` (entries
 * are `key\nvalue\0`, or `key\0` for a valueless key). Returns the distinct
 * subsection names (driver names, case preserved). A name that cannot be
 * expressed safely as a `-c` key (contains `=`, which `-c` splits on, or a
 * control character) makes the whole result unsafe: the caller must not run
 * the guarded command at all. More than MAX_FILTER_DRIVERS names: refused.
 * Keys without a subsection (`diff.external`, `diff.noprefix`) are ignored.
 */
export function parseConfigSubsections(stdout: string, section: string): ConfigSubsectionParse {
  const prefix = `${section.toLowerCase()}.`;
  const names = new Set<string>();
  for (const entry of stdout.split('\0')) {
    if (entry.length === 0) continue;
    const newline = entry.indexOf('\n');
    const key = newline === -1 ? entry : entry.slice(0, newline);
    if (!key.toLowerCase().startsWith(prefix)) continue;
    const lastDot = key.lastIndexOf('.');
    // `<section>.<var>` without a subsection does not define a driver.
    if (lastDot <= section.length) continue;
    const name = key.slice(prefix.length, lastDot);
    if (name.includes('=') || /[\u0000-\u001f\u007f]/.test(name)) return { ok: false, reason: 'unsafe-name' };
    names.add(name);
    if (names.size > MAX_FILTER_DRIVERS) return { ok: false, reason: 'too-many' };
  }
  return { ok: true, names: [...names] };
}

/**
 * Parses the output of `git config -z --get-regexp '^filter\.'`: the distinct
 * filter driver names (see parseConfigSubsections).
 */
export function parseFilterDrivers(stdout: string): FilterDriverParse {
  return parseConfigSubsections(stdout, 'filter');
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

/**
 * Defense in depth for diff drivers (`diff.<name>.command` / `.textconv`
 * selected by `.gitattributes`): every diff TermHub runs already passes
 * `--no-ext-diff --no-textconv`; on top of that the driver commands are
 * emptied on the command line. Proven on the installed git (arbitrage A8): an
 * empty value is accepted, the diff runs normally with the two flags, and
 * WITHOUT them git fails closed ("cannot run") instead of running anything.
 */
export function diffDriverNeutralizationArgs(names: readonly string[]): string[] {
  const args: string[] = [];
  for (const name of names) {
    for (const setting of ['command=', 'textconv=']) {
      args.push('-c', `diff.${name}.${setting}`);
    }
  }
  return args;
}
