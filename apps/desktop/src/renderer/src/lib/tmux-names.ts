import { TMUX_SESSION_PREFIX } from '@termhub/shared/constants';

/** Short, readable id of a managed tmux session name (the prefix is implied). */
export function shortSessionId(name: string): string {
  const id = name.startsWith(TMUX_SESSION_PREFIX) ? name.slice(TMUX_SESSION_PREFIX.length) : name;
  return id.length > 8 ? id.slice(0, 8) : id;
}
