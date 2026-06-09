<script>
  import { onMount } from 'svelte';
  import { createApp } from './lib/game/createApp.js';
  import { World } from './lib/game/World.js';
  import { Brush } from './lib/game/Brush.js';
  import { loadDictionary } from './lib/draw/index.js';
  import { loadGameAssets } from './lib/game/assets.js';
  import { Tilemap } from './lib/game/Tilemap.js';
  import arenaLevel from './lib/game/levels/arena.json';
  import { progression } from './lib/game/progression.svelte.js';
  import Hud from './lib/ui/Hud.svelte';
  import FeedbackBanner from './lib/ui/FeedbackBanner.svelte';
  import Spellbook from './lib/ui/Spellbook.svelte';
  import DiagnosticsPanel from './lib/ui/DiagnosticsPanel.svelte';

  let stageEl;
  let app = $state(null);
  let dictionary = $state(null);
  let lastSpell = $state(null);
  const isDev = import.meta.env.DEV;

  onMount(() => {
    let disposed = false;
    let _app, _world, _brush;

    (async () => {
      _app = await createApp(stageEl);
      if (disposed) {
        _app.destroy(true);
        return;
      }
      const [dict, assets] = await Promise.all([loadDictionary(), loadGameAssets()]);
      if (disposed) {
        _app.destroy(true);
        return;
      }
      _world = new World(_app, { assets });
      _world.setTilemap(new Tilemap(assets, arenaLevel));
      dictionary = dict;
      _brush = new Brush(_app, { dictionary: dict, world: _world, onSpell: (s) => (lastSpell = s) });
      app = _app;
      if (isDev) {
        // One handle for the whole game, for console + Playwright debugging.
        window.__EYEBRUSH__ = { app: _app, world: _world, brush: _brush, dictionary: dict, progression };
      }
    })();

    // Runs on unmount and on every Vite HMR replacement - tear PixiJS down cleanly.
    return () => {
      disposed = true;
      _brush?.destroy();
      _world?.destroy();
      _app?.destroy(true, { children: true, texture: true });
    };
  });
</script>

<main>
  <div class="stage" bind:this={stageEl}></div>
  <FeedbackBanner spell={lastSpell} />
  <Hud />
  <Spellbook {dictionary} />
  {#if isDev}
    <DiagnosticsPanel {app} {lastSpell} />
  {/if}
</main>
