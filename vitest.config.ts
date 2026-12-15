import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { include: ['test/**/*.test.ts'], env: { MONDAY_MODE: 'mock', LOG_LEVEL: 'silent' } },
});
