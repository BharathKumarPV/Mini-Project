import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    // Single fork avoids Windows Node 24 tinypool multi-worker EPIPE / exit crashes during teardown.
    pool: 'forks',
    poolOptions: {
      forks: { singleFork: true },
    },
    env: { NODE_ENV: 'test', JWT_SECRET: 'test-secret-test-secret-123456' },
  },
});
