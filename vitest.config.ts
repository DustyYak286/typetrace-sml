import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: [
      'packages/*/test/**/*.test.ts',
      'apps/*/test/**/*.test.ts',
      'tests/**/*.test.ts',
      'tools/**/*.test.ts',
    ],
    environment: 'node',
    // Some tests go through the whole corpus or call SML/NJ.
    testTimeout: 30_000,
  },
});
