import { defineConfig } from 'vitest/config';

// `npm run sim:report` prints operating points and coefficients of the plant models, for calibration.
export default defineConfig({
  test: { include: ['scripts/**/*.report.ts'], testTimeout: 600_000 },
});
