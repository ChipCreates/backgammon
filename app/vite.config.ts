import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Relative base so the bundle works from Tauri's asset protocol.
  base: './',
  server: {
    fs: {
      // The wasm pkg lives outside the app root (crates/bg-wasm/pkg).
      allow: ['..'],
    },
  },
  test: {
    environment: 'node',
    include: ['test/**/*.test.{ts,mjs}'],
  },
});
