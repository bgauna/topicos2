import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['services/identity/test/**/*.integration.js'],
    fileParallelism: false,
  },
});
