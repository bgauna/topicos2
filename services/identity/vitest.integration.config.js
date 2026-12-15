import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: [
      'services/identity/test/**/*.integration.js',
      'apps/api-gateway/test/**/*.integration.js',
      'services/catalog/test/**/*.integration.js',
      'services/ticketing/test/**/*.integration.js',
      'services/recommendations/test/**/*.integration.js',
    ],
    fileParallelism: false,
  },
});
