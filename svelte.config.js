import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

export default {
  // `{ script: true }` routes <script lang="ts"> through the TS compiler so
  // non-type-only TS (enums, etc.) works, not just type-stripping.
  preprocess: vitePreprocess({ script: true }),
};
