<script>
  import { onMount } from 'svelte';
  import { createApp } from './lib/game/createApp.js';
  import { World } from './lib/game/World.js';
  import { Brush } from './lib/game/Brush.js';
  import { loadDictionary } from './lib/draw/index.js';
  import { loadGameAssets } from './lib/game/assets.js';
  import { Tilemap } from './lib/game/Tilemap.js';
  import { Enemies } from './lib/game/Enemies.js';
  import { SpellSystem } from './lib/game/SpellSystem.js';
  import { registerElementBehaviors } from './lib/game/spellBehaviors.js';
  import { gameState } from './lib/game/gameState.svelte.js';
  import GameOver from './lib/ui/GameOver.svelte';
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

  let game = null; // { world, enemies, brush } once booted, for restart()

  function restart() {
    if (!game) return;
    game.enemies.reset();
    game.brush.clearAll();
    game.world.player.reset();
    const spawn = game.world.tilemap.spawnWorld();
    game.world.worldX = spawn.x;
    game.world.worldY = spawn.y;
    game.world.updateCamera();
    gameState.reset();
    gameState.setHp(game.world.player.hp, game.world.player.maxHp);
  }

  onMount(() => {
    let disposed = false;
    let _app, _world, _brush, _enemies, _spells;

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
      _enemies = new Enemies(_app, _world);
      _spells = new SpellSystem(_app, _world, _enemies);
      registerElementBehaviors(_spells);
      dictionary = dict;
      _brush = new Brush(_app, {
        dictionary: dict,
        world: _world,
        onSpell: (s) => (lastSpell = s),
        castHandler: (unit) => _spells.handleCast(unit),
      });
      _world.player.onHpChange = (hp, maxHp) => gameState.setHp(hp, maxHp);
      gameState.setHp(_world.player.hp, _world.player.maxHp);
      game = { world: _world, enemies: _enemies, brush: _brush };
      app = _app;
      if (isDev) {
        // One handle for the whole game, for console + Playwright debugging.
        window.__EYEBRUSH__ = {
          app: _app,
          world: _world,
          brush: _brush,
          enemies: _enemies,
          spells: _spells,
          dictionary: dict,
          progression,
          gameState,
        };
      }
    })();

    // Runs on unmount and on every Vite HMR replacement - tear PixiJS down cleanly.
    return () => {
      disposed = true;
      game = null;
      _brush?.destroy();
      _spells?.destroy();
      _enemies?.destroy();
      _world?.destroy();
      _app?.destroy(true, { children: true, texture: true });
    };
  });
</script>

<main>
  <div class="stage" bind:this={stageEl}></div>
  <FeedbackBanner spell={lastSpell} />
  <Hud />
  <GameOver onRestart={restart} />
  <Spellbook {dictionary} />
  {#if isDev}
    <DiagnosticsPanel {app} {lastSpell} />
  {/if}
</main>
