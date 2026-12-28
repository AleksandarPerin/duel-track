/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { resolve } from 'path';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      // Opening an API address (a PDF, signing in with Google) must reach the
      // server, not the cached app.
      workbox: {
        navigateFallbackDenylist: [/^\/api\//],
        // The default (js, css, html) and what the design needs offline: the
        // lettering and the drawings. Only the font files the CSS names are
        // built, and all are used: names here need the extended Latin ones.
        globPatterns: ['**/*.{js,css,html,svg,woff2}'],
      },
      // No runtimeCaching entries for /api/* — offline data access is handled
      // deliberately by the IndexedDB layer in src/offline/ (with its own
      // online-first-then-cache-fallback logic), not by the service worker.
      // A second, independent caching layer over the same requests would
      // race with it and could serve silently stale data.
      manifest: {
        name: 'DuelTrack',
        short_name: 'DuelTrack',
        description: 'DuelTrack — MtG Tournament Manager',
        theme_color: '#11133a',
        background_color: '#171a48',
        display: 'standalone',
        start_url: '/',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
  build: {
    // Older phones than Vite's default: it would write media queries as
    // (width<=40rem), which they ignore, and with them the phone layout.
    cssTarget: ['chrome87', 'safari14', 'ios14'],
  },
  resolve: {
    alias: {
      '@dueltrack/shared': resolve(__dirname, '../shared/src/index.ts'),
    },
  },
  test: {
    // Floors at the measured coverage (`npm run test:coverage`); raise them as
    // tests are added, never lower them.
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/**/*.test.{ts,tsx}', 'src/main.tsx'],
      thresholds: { statements: 33, branches: 32, functions: 31, lines: 32 },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: process.env.VITE_API_URL ?? 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  },
});
