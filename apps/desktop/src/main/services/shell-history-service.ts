import { chmod, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { AgentType, ShellHistoryListing } from '@termhub/shared';
import type { Logger } from '../logger';
import { parseShellHistory } from './shell-history-parse';

/** Logs larger than this are cut to their tail when read. */
const MAX_LOG_BYTES = 1024 * 1024;
const LOG_KEEP_BYTES = 512 * 1024;
const TMUX_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** zsh files: each sources the user's own file with ZDOTDIR pointing to the user's directory. */
const ZSH_FILES: Record<string, string> = {
  '.zshenv': `# TermHub shell integration: loads your own .zshenv unchanged.
__th_zdot=\${ZDOTDIR}
ZDOTDIR=\${TERMHUB_USER_ZDOTDIR:-$HOME}
[[ -f "$ZDOTDIR/.zshenv" ]] && source "$ZDOTDIR/.zshenv"
ZDOTDIR=$__th_zdot; unset __th_zdot
`,
  '.zprofile': `# TermHub shell integration: loads your own .zprofile unchanged.
__th_zdot=\${ZDOTDIR}
ZDOTDIR=\${TERMHUB_USER_ZDOTDIR:-$HOME}
[[ -f "$ZDOTDIR/.zprofile" ]] && source "$ZDOTDIR/.zprofile"
ZDOTDIR=$__th_zdot; unset __th_zdot
`,
  '.zshrc': `# TermHub shell integration: loads your own .zshrc, then records the commands you run.
__th_zdot=\${ZDOTDIR}
ZDOTDIR=\${TERMHUB_USER_ZDOTDIR:-$HOME}
[[ -f "$ZDOTDIR/.zshrc" ]] && source "$ZDOTDIR/.zshrc"
# Hand ZDOTDIR back to the user: the rest of the startup (.zlogin) and any
# subshell then behave exactly as without TermHub.
if [[ -n "$TERMHUB_USER_ZDOTDIR_WAS_SET" ]]; then ZDOTDIR=$TERMHUB_USER_ZDOTDIR; else unset ZDOTDIR; fi
unset __th_zdot TERMHUB_USER_ZDOTDIR TERMHUB_USER_ZDOTDIR_WAS_SET
if [[ -n "$TERMHUB_HISTORY_FILE" ]]; then
  zmodload zsh/datetime 2>/dev/null
  __termhub_ran=
  __termhub_preexec() {
    # A command typed with a leading space is not recorded (like HIST_IGNORE_SPACE).
    [[ "$1" == ' '* ]] && return
    __termhub_ran=1
    local c=\${1//$'\\x1e'/ }; c=\${c//$'\\x1f'/ }
    builtin printf 'S\\x1f%s\\x1f%s\\x1f%s\\x1e' "$EPOCHREALTIME" "\${PWD//$'\\x1e'/ }" "\${c[1,4000]}" >> "$TERMHUB_HISTORY_FILE" 2>/dev/null
  }
  __termhub_precmd() {
    local rc=$?
    [[ -n "$__termhub_ran" ]] || return $rc
    __termhub_ran=
    builtin printf 'E\\x1f%s\\x1f%s\\x1e' "$EPOCHREALTIME" "$rc" >> "$TERMHUB_HISTORY_FILE" 2>/dev/null
    return $rc
  }
  autoload -Uz add-zsh-hook 2>/dev/null
  add-zsh-hook preexec __termhub_preexec
  # First, so $? is the command's own status.
  precmd_functions=(__termhub_precmd \${precmd_functions:#__termhub_precmd})
fi
`,
};

export interface ShellHistoryServiceDeps {
  /** Directory owned by TermHub (userData): integration scripts and logs live under it. */
  rootDir: string;
  logger: Logger;
  /** tmux session name prefix (the log is keyed by the part after it). */
  sessionPrefix: string;
  /** Login shell path ($SHELL); default process.env.SHELL. */
  shellPath?: () => string | undefined;
  /** Original ZDOTDIR of the app's environment. */
  userZdotdir?: () => string | undefined;
}

/**
 * Per-session history of the commands run in shell sessions.
 *
 * Source: a small zsh hook (preexec/precmd) loaded through a private ZDOTDIR
 * that sources the user's own startup files first: none of the user's files
 * is modified. The hook appends to `<root>/shell-history/<tmux id>.log`,
 * owner-only. A command typed with a leading space is never recorded.
 * Commands are never written to the application log.
 */
export class ShellHistoryService {
  private readonly zshDir: string;
  private readonly logDir: string;
  private ready: Promise<void> | null = null;

  constructor(private readonly deps: ShellHistoryServiceDeps) {
    this.zshDir = join(deps.rootDir, 'shell-integration', 'zsh');
    this.logDir = join(deps.rootDir, 'shell-history');
  }

  private shell(): string | undefined {
    return (this.deps.shellPath ?? (() => process.env.SHELL))();
  }

  private isZsh(): boolean {
    return basename(this.shell() ?? '') === 'zsh';
  }

  /** The tmux id of a managed session name, or null. */
  idOf(tmuxSessionName: string | null): string | null {
    if (tmuxSessionName === null || !tmuxSessionName.startsWith(this.deps.sessionPrefix)) return null;
    const id = tmuxSessionName.slice(this.deps.sessionPrefix.length);
    return TMUX_ID_PATTERN.test(id) ? id : null;
  }

  private logPath(tmuxId: string): string {
    return join(this.logDir, `${tmuxId}.log`);
  }

  /** Writes the integration scripts (idempotent) and the log directory (0700). */
  private ensureFiles(): Promise<void> {
    this.ready ??= (async () => {
      await mkdir(this.zshDir, { recursive: true, mode: 0o700 });
      await mkdir(this.logDir, { recursive: true, mode: 0o700 });
      await chmod(this.logDir, 0o700);
      for (const [name, content] of Object.entries(ZSH_FILES)) {
        await writeFile(join(this.zshDir, name), content, { mode: 0o600 });
      }
    })().catch((err: unknown) => {
      this.ready = null;
      throw err;
    });
    return this.ready;
  }

  /**
   * Environment for the initial process of a NEW shell session, or `{}` when
   * the session is not recorded (agent session, non-zsh shell, or any error:
   * history is a convenience and must never prevent a session from starting).
   */
  async envForNewSession(tmuxId: string, agentType: AgentType): Promise<Record<string, string>> {
    if (agentType !== 'shell' || !TMUX_ID_PATTERN.test(tmuxId) || !this.isZsh()) return {};
    try {
      await this.ensureFiles();
      const userZdotdir = (this.deps.userZdotdir ?? (() => process.env.ZDOTDIR))();
      await writeFile(this.logPath(tmuxId), '', { mode: 0o600 });
      return {
        ZDOTDIR: this.zshDir,
        TERMHUB_HISTORY_FILE: this.logPath(tmuxId),
        ...(userZdotdir ? { TERMHUB_USER_ZDOTDIR: userZdotdir, TERMHUB_USER_ZDOTDIR_WAS_SET: '1' } : {}),
      };
    } catch (err) {
      this.deps.logger.warn('shell history unavailable for a new session', { error: err instanceof Error ? err.message : String(err) });
      return {};
    }
  }

  async list(sessionId: string, tmuxSessionName: string | null, agentType: AgentType): Promise<ShellHistoryListing> {
    const empty = (status: ShellHistoryListing['status']): ShellHistoryListing => ({ sessionId, status, entries: [], truncated: false });
    const tmuxId = this.idOf(tmuxSessionName);
    if (agentType !== 'shell' || tmuxId === null) return empty('not-recorded');
    if (!this.isZsh()) return empty('unsupported-shell');
    const path = this.logPath(tmuxId);
    let size: number;
    try {
      size = (await stat(path)).size;
    } catch {
      return empty('not-recorded');
    }
    let text = await readFile(path, 'utf8').catch(() => '');
    if (size > MAX_LOG_BYTES) {
      // Keep the tail, from a record boundary, and rewrite so the file stays small.
      const tail = text.slice(-LOG_KEEP_BYTES);
      const cut = tail.indexOf('\x1e');
      text = cut >= 0 ? tail.slice(cut + 1) : '';
      await writeFile(path, text, { mode: 0o600 }).catch(() => undefined);
    }
    return { sessionId, status: 'supported', ...parseShellHistory(text) };
  }

  /** Forgets the recorded commands (empties the log). */
  async clear(tmuxSessionName: string | null): Promise<void> {
    const tmuxId = this.idOf(tmuxSessionName);
    if (tmuxId === null) return;
    await writeFile(this.logPath(tmuxId), '', { mode: 0o600 }).catch(() => undefined);
  }

  /** Deletes the log of a session whose metadata was deleted. */
  async forget(tmuxSessionName: string | null): Promise<void> {
    const tmuxId = this.idOf(tmuxSessionName);
    if (tmuxId === null) return;
    await rm(this.logPath(tmuxId), { force: true }).catch(() => undefined);
  }
}
