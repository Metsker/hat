<script lang="ts">
  import { onMount } from 'svelte';
  import type { Application } from 'pixi.js';
  import { createApp } from './lib/game/createApp.js';
  import { World } from './lib/game/World.js';
  import { Brush } from './lib/game/Brush.js';
  import { loadDictionary } from './lib/draw/index.js';
  import type { Dictionary } from './lib/draw/index.js';
  import { loadGameAssets } from './lib/game/assets.js';
  import { Tilemap } from './lib/game/Tilemap.js';
  import { Enemies } from './lib/game/Enemies.js';
  import { SpellSystem } from './lib/game/SpellSystem.js';
  import { registerElementBehaviors } from './lib/game/spellBehaviors.js';
  import { gameState } from './lib/game/gameState.svelte.js';
  import GameOver from './lib/ui/GameOver.svelte';
  import Pause from './lib/ui/Pause.svelte';
  import arenaLevel from './lib/game/levels/arena.json';
  import { progression } from './lib/game/progression.svelte.js';
  import Hud from './lib/ui/Hud.svelte';
  import WaveStatus from './lib/ui/WaveStatus.svelte';
  import DungeonStatus from './lib/ui/DungeonStatus.svelte';
  import DungeonMinimap from './lib/ui/DungeonMinimap.svelte';
  import FeedbackBanner from './lib/ui/FeedbackBanner.svelte';
  import Spellbook from './lib/ui/Spellbook.svelte';
  import DiagnosticsPanel from './lib/ui/DiagnosticsPanel.svelte';
  import { resolveModeId } from './lib/game/modes.js';
  import { setupMode } from './lib/game/modeSetup.js';
  import type { ModeController, SpellResult } from './lib/game/types.js';

  // The booted systems kept for restart() and the dev handle.
  interface Game {
    world: World;
    enemies: Enemies;
    brush: Brush;
    spells: SpellSystem;
    mode: ModeController;
  }

  let stageEl: HTMLDivElement | undefined = $state();
  let app: Application | null = $state(null);
  let dictionary: Dictionary | null = $state(null);
  let lastSpell: SpellResult | null = $state(null);
  const isDev = import.meta.env.DEV;
  // Which gamemode this page is running (from ?mode=…); fixed for the page's life.
  const modeId = resolveModeId(location.search);

  let game: Game | null = null; // { world, enemies, brush } once booted, for restart()

  /**
   * Pause/resume the whole run by stopping the shared Pixi ticker - that one
   * switch freezes World, Enemies, Brush, and the FX layer together, so the
   * world holds exactly where it was. No-op once the witch has fallen (the
   * game-over overlay owns the screen then).
   */
  function setPaused(next: boolean) {
    if (!app || gameState.gameOver) return;
    if (next === gameState.paused) return;
    gameState.setPaused(next);
    if (next) app.stop();
    else app.start();
  }

  function onGlobalKey(e: KeyboardEvent) {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    setPaused(!gameState.paused);
  }

  function restart() {
    if (!game || !game.world.tilemap) return; // tilemap is set at boot, before game exists
    game.enemies.reset();
    game.brush.clearAll();
    game.spells.clearTowers();
    game.world.player.reset();
    const spawn = game.world.tilemap.spawnWorld();
    game.world.worldX = spawn.x;
    game.world.worldY = spawn.y;
    game.world.updateCamera();
    gameState.reset();
    gameState.setHp(game.world.player.hp, game.world.player.maxHp);
    game.mode?.reset?.(); // re-arm the mode (rewind waves / re-drop the dummy)
    app?.start(); // restart may be invoked from the pause menu, which stopped the
    // ticker; gameState.reset() cleared `paused`, so resume to match (no-op if running).
  }

  onMount(() => {
    let disposed = false;
    let _app: Application | undefined;
    let _world: World | undefined;
    let _brush: Brush | undefined;
    let _enemies: Enemies | undefined;
    let _spells: SpellSystem | undefined;
    let _mode: ModeController | undefined;

    (async () => {
      if (!stageEl) return; // bound by bind:this; defined by the time onMount runs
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
      const spells = _spells; // stable non-null binding for the deferred castHandler
      _brush = new Brush(_app, {
        dictionary: dict,
        world: _world,
        onSpell: (s) => (lastSpell = s),
        castHandler: (unit) => spells.handleCast(unit),
        eraseTowerAt: (x, y, radius) => spells.eraseTowerAt(x, y, radius),
      });
      _spells.onTowerStatsChanged = () => _brush?.publishMana();
      _spells.onTowerRemoved = (castId) => _brush?.fadeOutCast(castId);
      _world.player.onHpChange = (hp, maxHp) => gameState.setHp(hp, maxHp);
      gameState.setHp(_world.player.hp, _world.player.maxHp);

      // Configure the systems for the chosen gamemode (survivors / waves /
      // playground). The returned controller is torn down on unmount.
      _mode = setupMode(modeId, {
        app: _app,
        world: _world,
        enemies: _enemies,
        spells: _spells,
        brush: _brush,
        dictionary: dict,
      });

      game = { world: _world, enemies: _enemies, brush: _brush, spells: _spells, mode: _mode };
      app = _app;
      if (isDev) {
        // One handle for the whole game, for console + Playwright debugging.
        const devWindow = window as typeof window & { __EYEBRUSH__?: Record<string, unknown> };
        devWindow.__EYEBRUSH__ = {
          app: _app,
          world: _world,
          brush: _brush,
          enemies: _enemies,
          spells: _spells,
          dictionary: dict,
          progression,
          gameState,
          mode: modeId,
          playground: modeId === 'playground',
          dummy: _mode?.dummy,
          modeCtl: _mode,
        };
      }
    })();

    // Runs on unmount and on every Vite HMR replacement - tear PixiJS down cleanly.
    return () => {
      disposed = true;
      game = null;
      _mode?.destroy?.();
      _brush?.destroy();
      _spells?.destroy();
      _enemies?.destroy();
      _world?.destroy();
      _app?.destroy(true, { children: true, texture: true });
    };
  });
</script>

<svelte:window onkeydown={onGlobalKey} />

<main>
  <div class="stage" bind:this={stageEl}></div>
  <FeedbackBanner spell={lastSpell} offset={modeId === 'waves' || modeId === 'dungeon'} />
  <Hud />
  {#if modeId === 'waves'}
    <WaveStatus />
  {/if}
  {#if modeId === 'dungeon'}
    <DungeonStatus />
    <DungeonMinimap />
  {/if}
  <Pause onResume={() => setPaused(false)} onRestart={restart} />
  <GameOver onRestart={restart} />
  <Spellbook {dictionary} />
  {#if isDev}
    <DiagnosticsPanel {app} {lastSpell} />
  {/if}
</main>
