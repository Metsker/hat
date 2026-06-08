import { mount } from 'svelte';
import App from './App.svelte';
import './app.css';

// Svelte 5 imperative mount. App.svelte owns the PixiJS Application lifecycle.
const app = mount(App, { target: document.getElementById('app') });

export default app;
