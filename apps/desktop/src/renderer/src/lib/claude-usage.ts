/** An IPC-level failure (not a usage state): preload missing, unknown id, transport error. */
export interface ClaudeUsageFetchError {
  code: string;
  message: string;
}

export function claudeUsageKey(sessionId: string): string {
  return `session:${sessionId}`;
}
