import { defineConfig } from 'vitest/config';

export default defineConfig({
  server: { port: 5183, open: false },
  // the audio worklet must stay a separate file: never inline it as a data URL
  // the notices of the libraries in the bundle go out with it, as their licences ask
  build: { target: 'es2022', chunkSizeWarningLimit: 1500, assetsInlineLimit: 0, license: { fileName: 'licenses.md' } },
  // the tests are sums, not races: several of the long ones run side by side, and a short one must not fail for waiting its turn
  test: { testTimeout: 30_000 },
});
