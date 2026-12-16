import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['src/**/*.database.spec.ts'],
    setupFiles: ['./test/database-test-setup.ts'],
    testTimeout: 15_000,
    hookTimeout: 30_000,
  },
});
