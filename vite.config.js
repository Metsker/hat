import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

// The pixel-art packs live in ../hat/assets (the raw source of truth). Runtime
// art the game loads by URL is copied into ./public/assets as the game grows;
// the running skeleton draws placeholders with Graphics so it needs no art.
export default defineConfig({
  plugins: [svelte()],
  server: {
    port: 5173,
    host: true,
  },
});
