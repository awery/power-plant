import { defineConfig } from 'vitest/config';

// `npm run build:states` settles the plant states that take too long to find at page load, and saves them under public/.
export default defineConfig({
  test: { include: ['scripts/**/*.build.ts'], testTimeout: 1_200_000 },
});
