import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/**/test/**/*.test.ts', 'apps/desktop/src/**/*.test.ts', 'tests/unit/**/*.test.ts'],
    environment: 'node',
    // tmux integration tests spawn real processes: keep files sequential.
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 20_000,
  },
});
