import { mount } from 'svelte';
import App from './App.svelte';
import './app.css';

// Svelte 5 imperative mount. App.svelte owns the PixiJS Application lifecycle.
const target = document.getElementById('app');
if (!target) throw new Error('Mount target #app not found');
const app = mount(App, { target });

export default app;
