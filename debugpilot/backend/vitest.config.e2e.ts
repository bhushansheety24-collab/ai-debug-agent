import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    setupFiles: ['dotenv/config'],
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // The files share one database and one queue.
    fileParallelism: false,
  },
});
