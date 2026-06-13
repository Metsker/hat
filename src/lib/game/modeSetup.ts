import { Waves } from './Waves.js';
import { Dungeon } from './Dungeon.js';
import type { Application } from 'pixi.js';
import type { World } from './World.js';
import type { Enemies } from './Enemies.js';
import type { SpellSystem } from './SpellSystem.js';
import type { Brush } from './Brush.js';
import type { Enemy } from './Enemy.js';
import type { ModeController } from './types.js';
import type { Dictionary } from '../draw/index.js';

/** The core systems a mode wires together, handed in by App.svelte. */
interface ModeContext {
  app: Application;
  world: World;
  enemies: Enemies;
  spells: SpellSystem;
  brush: Brush;
  dictionary: Dictionary;
}

/**
 * Behavioral wiring for each gamemode (the runtime half of modes.ts). After the
 * core systems are built, App.svelte hands them here to be configured for the
 * chosen mode.
 *
 * Returns a controller the app keeps for the run's lifetime:
 *   - destroy(): tear down anything the mode created (called on unmount)
 *   - reset():   re-arm the mode for a restart (called from the game-over retry)
 *   - dummy?:    the practice dummy, when a mode spawns one (for the dev handle)
 *
 * @param id  a GAMEMODES id (see modes.ts)
 * @param ctx the core systems to wire together
 */
export function setupMode(id: string, ctx: ModeContext): ModeController {
  switch (id) {
    case 'playground':
      return playground(ctx);
    case 'waves':
      return waves(ctx);
    case 'dungeon':
      return dungeon(ctx);
    case 'survivors':
    default:
      return survivors(ctx);
  }
}

/** Endless arena: the default - the horde's own ramp drives spawning. */
function survivors({ enemies }: ModeContext): ModeController {
  enemies.spawning = true;
  return { destroy() {}, reset() {} };
}

/** Spell-testing scene: silence the horde, drop one immortal dummy north of spawn. */
function playground({ world, enemies }: ModeContext): ModeController {
  enemies.spawning = false;
  const dropDummy = (): Enemy => {
    const tm = world.tilemap;
    if (!tm) throw new Error('playground mode needs a tilemap'); // App installs it before setup
    const spawn = tm.spawnWorld();
    return enemies.spawnDummy(spawn.x, spawn.y - tm.tilePx * 3);
  };
  const ctrl: ModeController & { dummy: Enemy } = { dummy: dropDummy(), destroy() {}, reset() {} };
  // A restart wipes the horde (dummy included); put a fresh one back.
  ctrl.reset = () => {
    ctrl.dummy = dropDummy();
  };
  return ctrl;
}

/** Wave defense: a Waves director drives timed spawns instead of the ramp. */
function waves({ app, world, enemies, brush }: ModeContext): ModeController {
  const director = new Waves(app, world, enemies, brush);
  return {
    director, // exposed on the dev handle for console/Playwright debugging
    destroy: () => director.destroy(),
    reset: () => director.reset()
  };
}

/** Procedural room crawler: one active room simulates at a time. */
function dungeon({ app, world, enemies, spells, brush, dictionary }: ModeContext): ModeController {
  const director = new Dungeon(app, world, enemies, brush, dictionary, spells);
  return {
    director,
    destroy: () => director.destroy(),
    reset: () => director.reset()
  };
}
