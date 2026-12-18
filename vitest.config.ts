import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    exclude: ['test/circuits/**'], // run separately: slow, needs the compiler
    passWithNoTests: false,
    allowOnly: false,
    testTimeout: 20000,
  },
});
