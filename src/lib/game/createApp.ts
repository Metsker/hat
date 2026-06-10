import { Application } from 'pixi.js';

/**
 * Create and initialise the PixiJS v8 Application that hosts the Eyebrush world.
 *
 * In dev we expose the Application on `window` so the Playwright MCP (and you,
 * from the browser console) can introspect the live scene graph - sprite
 * positions, alpha, visible, ticker FPS - via browser_evaluate instead of
 * eyeballing screenshots. See the workspace CLAUDE.md.
 *
 * @param mountEl element the canvas is appended to and sized from
 */
export async function createApp(mountEl: HTMLElement): Promise<Application> {
  const app = new Application();

  // Not at module top level: keeps the Vite production build safe (top-level
  // await breaks in Vite <= 6.0.6). See the pixijs-create skill.
  await app.init({
    resizeTo: mountEl,
    background: '#14111d',
    antialias: true,
    autoDensity: true,
    resolution: window.devicePixelRatio || 1,
    preference: 'webgl',
  });

  mountEl.appendChild(app.canvas);

  if (import.meta.env.DEV) {
    // `__PIXI_APP__` is the handle the PixiJS devtools browser extension reads.
    const devWindow = window as typeof window & { __PIXI_APP__?: Application; app?: Application };
    devWindow.__PIXI_APP__ = app;
    devWindow.app = app;
  }

  return app;
}
