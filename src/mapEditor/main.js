import { mount } from 'svelte';
import MapEditorApp from './MapEditorApp.svelte';
import '../editor/editor.css';

// Separate Svelte mount for the map editor (same pattern as the glyph editor).
// It shares the game's tile-art module so the preview matches the game pixel
// for pixel, but mounts none of the game runtime - no PixiJS, no World.
const app = mount(MapEditorApp, { target: document.getElementById('editor') });

export default app;
