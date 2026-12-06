import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/**/test/**/*.test.ts', 'apps/desktop/src/**/*.test.ts', 'tests/unit/**/*.test.ts'],
    environment: 'node',
    // tmux integration tests spawn real processes: keep files sequential.
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 20_000,
    // Deterministic agent detection: Codex is searched only on the PATH given
    // by each test (the real ChatGPT-bundle fallback is exercised explicitly).
    env: { TERMHUB_AGENT_DISABLE_FALLBACK: '1' },
  },
});
