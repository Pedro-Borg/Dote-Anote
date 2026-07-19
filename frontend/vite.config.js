import { defineConfig } from 'vite';

// base: './' produces relative asset URLs, required so the bundle loads from
// Capacitor's file:// WebView on Android.
export default defineConfig({
  base: './',
  server: { port: 5173, host: true },
  preview: { port: 4173, host: true },
  build: { outDir: 'dist', emptyOutDir: true },
  // ffmpeg.wasm ships its own worker + wasm loaded via URL; esbuild pre-bundling
  // breaks those URLs, so exclude it and let Vite resolve them as assets.
  optimizeDeps: { exclude: ['@ffmpeg/ffmpeg', '@ffmpeg/util'] },
});
