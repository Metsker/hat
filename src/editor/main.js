import { mount } from 'svelte';
import EditorApp from './EditorApp.svelte';
import './editor.css';

// Separate Svelte mount for the glyph editor. It shares the pure drawing core
// (grid + shape normalization) with the game but mounts none of the game
// runtime - no PixiJS, no World, no Brush.
const app = mount(EditorApp, { target: document.getElementById('editor') });

export default app;
