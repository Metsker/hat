import { mount } from 'svelte';
import Dashboard from './Dashboard.svelte';
import './dashboard.css';

// Separate Svelte mount for the dev dashboard (same pattern as the editors).
// It is pure DOM - no PixiJS, no game runtime - just a hub that links out to
// the game and the authoring tools.
const target = document.getElementById('dashboard');
if (!target) throw new Error('#dashboard mount target not found');
const app = mount(Dashboard, { target });

export default app;
