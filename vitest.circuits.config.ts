import { defineConfig } from 'vitest/config';

// Circuit tests: slow, need circom (circuits/bin or CIRCOM_BIN) and the ptau file. Not part of `npm run check`.
export default defineConfig({
  test: {
    include: ['test/circuits/**/*.test.ts'],
    passWithNoTests: false,
    allowOnly: false,
    testTimeout: 600_000,
    hookTimeout: 600_000,
    fileParallelism: false,
  },
});
