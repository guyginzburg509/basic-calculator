import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.js'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.js'],
      // index.js is a 3-line bootstrap (load config, call start()); all logic
      // it touches lives in config.js / server.js, which are fully tested.
      exclude: ['src/index.js'],
      reporter: ['text', 'html', 'lcov'],
      thresholds: { lines: 100, branches: 100, functions: 100, statements: 100 },
    },
  },
});
