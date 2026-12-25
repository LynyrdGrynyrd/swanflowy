import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    include: ['core/test/**/*.test.ts', 'server/test/**/*.test.ts', 'app/test/**/*.test.ts'],
    // Some work with real files and servers, and a busy machine takes its time for that. A test about speed measures it itself.
    testTimeout: 30_000,
  },
});
