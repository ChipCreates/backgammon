import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Single source of truth for the version shown in About (package metadata).
const appPackage = JSON.parse(
  readFileSync(fileURLToPath(new URL('./package.json', import.meta.url)), 'utf8'),
) as { version: string };

// The web PWA is served from the repository's GitHub Pages project subpath.
// The default/native build keeps Vite's relative base so Tauri's asset protocol
// and the Linux/Android shells continue to work.
const PAGES_BASE = process.env.PAGES_BASE ?? '/backgammon/';

export default defineConfig(({ mode }) => {
  const pwa = mode === 'pwa';
  const base = pwa ? PAGES_BASE : './';

  return {
    plugins: [
      react(),
      ...(pwa
        ? [
            VitePWA({
              registerType: 'autoUpdate',
              injectRegister: 'auto',
              includeAssets: ['icons/*.png'],
              manifest: {
                name: 'Tabula — Backgammon',
                short_name: 'Tabula',
                description:
                  'Offline local-table backgammon with a photoreal 3D table, local profiles and results.',
                lang: 'en',
                theme_color: '#0b0f0c',
                background_color: '#0b0f0c',
                display: 'standalone',
                orientation: 'any',
                start_url: base,
                scope: base,
                icons: [
                  {
                    src: 'icons/icon-192.png',
                    sizes: '192x192',
                    type: 'image/png',
                    purpose: 'any',
                  },
                  {
                    src: 'icons/icon-512.png',
                    sizes: '512x512',
                    type: 'image/png',
                    purpose: 'any',
                  },
                  {
                    src: 'icons/icon-maskable-512.png',
                    sizes: '512x512',
                    type: 'image/png',
                    purpose: 'maskable',
                  },
                ],
              },
              workbox: {
                // Precache the installable shell, wasm and fonts. Large 3D assets
                // are cached at runtime on first use; a visit that opens the table
                // fills the cache for offline play afterwards.
                globPatterns: [
                  '**/*.{js,css,html,png,svg,ico,woff2,woff,ttf,wasm,json}',
                ],
                globIgnores: ['3d/**'],
                runtimeCaching: [
                  {
                    // Bump this cache name when 3D assets change so stale
                    // meshes/textures are not served after a deployment.
                    urlPattern: /\/3d\//,
                    handler: 'CacheFirst',
                    options: {
                      cacheName: 'tabula-3d-v1',
                      cacheableResponse: { statuses: [0, 200] },
                      expiration: { maxEntries: 80, maxAgeSeconds: 60 * 60 * 24 * 365 },
                    },
                  },
                ],
                maximumFileSizeToCacheInBytes: 64 * 1024 * 1024,
                cleanupOutdatedCaches: true,
                clientsClaim: true,
                skipWaiting: true,
              },
            }),
          ]
        : []),
    ],
    // Relative base for native shells; the PWA build uses the Pages subpath.
    base,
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
  };
});
