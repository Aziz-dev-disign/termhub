type EnvLike = Readonly<Record<string, string | undefined>>;

/** Variables TermHub always sets for git (they override the inherited ones). */
export const GIT_FIXED_ENV: Readonly<Record<string, string>> = {
  // Never prompt (credentials, ssh passphrases): there is no terminal.
  GIT_TERMINAL_PROMPT: '0',
  // Never take optional locks (no index refresh written behind the user's back).
  GIT_OPTIONAL_LOCKS: '0',
  // Stable, English messages (failure classification) and byte-exact paths.
  LC_ALL: 'C',
  GIT_PAGER: 'cat',
  PAGER: 'cat',
  // No editor can ever be opened.
  GIT_EDITOR: ':',
  // No transport at all. In a partial clone (promisor remote) `status` may
  // lazily fetch a missing blob, which would run a repository-configured
  // command (`ext::` URL, `remote.<name>.uploadpack`, `core.sshCommand`...).
  // An empty allow-list overrides every `protocol.*.allow` config value
  // (honoured by every git TermHub can run); GIT_NO_LAZY_FETCH (git 2.45+)
  // additionally disables the lazy fetch itself.
  GIT_ALLOW_PROTOCOL: '',
  GIT_NO_LAZY_FETCH: '1',
};

/**
 * Builds the environment of a git invocation from a base environment
 * (typically the login-shell environment: PATH, HOME — needed for the user's
 * own git config):
 * - every inherited `GIT_*` variable is dropped (an inherited GIT_DIR,
 *   GIT_WORK_TREE, GIT_INDEX_FILE, GIT_CONFIG_PARAMETERS... would redirect or
 *   alter the inspection);
 * - EDITOR / VISUAL are dropped;
 * - GIT_FIXED_ENV is applied;
 * - `extra` (TESTS ONLY, e.g. GIT_CONFIG_GLOBAL isolation) is applied last.
 */
export function buildGitEnv(base: EnvLike, extra: EnvLike = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(base)) {
    if (typeof value !== 'string') continue;
    if (key.startsWith('GIT_') || key === 'EDITOR' || key === 'VISUAL') continue;
    env[key] = value;
  }
  Object.assign(env, GIT_FIXED_ENV);
  for (const [key, value] of Object.entries(extra)) {
    if (typeof value === 'string') env[key] = value;
  }
  return env;
}

/**
 * Global options prepended to EVERY git invocation:
 * - `--no-optional-locks`: no index.lock / index refresh write (git 2.15+);
 * - `-c core.fsmonitor=false`: a repository config must never make TermHub run
 *   an fsmonitor hook (command-line config overrides every config file);
 * - `-C <dir>`: run as if started in <dir> (no shell `cd`).
 */
export function gitBaseArgs(directory: string): string[] {
  return ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-C', directory];
}
