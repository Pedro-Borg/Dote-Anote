import { defineConfig } from 'vite';

// base: './' produces relative asset URLs, required so the bundle loads from
// Capacitor's file:// WebView on Android.
export default defineConfig({
  base: './',
  server: { port: 5173, host: true },
  preview: { port: 4173, host: true },
  build: { outDir: 'dist', emptyOutDir: true },
});
