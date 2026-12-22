import { defineConfig } from 'vite';

export default defineConfig({
  server: { port: 5183, open: false },
  // the audio worklet must stay a separate file: never inline it as a data URL
  build: { target: 'es2022', chunkSizeWarningLimit: 1500, assetsInlineLimit: 0 },
});
