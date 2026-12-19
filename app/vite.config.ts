import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Single source of truth for the version shown in About (package metadata).
const appPackage = JSON.parse(
  readFileSync(fileURLToPath(new URL('./package.json', import.meta.url)), 'utf8'),
) as { version: string };

export default defineConfig({
  plugins: [react()],
  // Relative base so the bundle works from Tauri's asset protocol.
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(appPackage.version),
  },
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
