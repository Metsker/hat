import { Application, Ticker } from 'pixi.js';
import { gameState } from './gameState.svelte.js';
import { Gates } from './Gates.js';
import { ManaPickups } from './ManaPickups.js';
import { randomElement } from './elements.js';
import type { World } from './World.js';
import type { Enemies } from './Enemies.js';
import type { Brush } from './Brush.js';
import type { EnemyKind } from './types.js';

/**
 * Wave-defense director for the "waves" gamemode. Instead of the survivors'
 * endless ramp, enemies arrive in discrete waves, each larger and meaner than
 * the last. It drives the horde directly: the endless spawner is switched off
 * (`enemies.spawning = false`) and this runs a two-phase cycle:
 *
 *   active   - a wave's roster is on the field; it lasts until every one of its
 *              enemies is defeated (no countdown - you fight).
 *   between  - the wave is cleared; the next (bigger) wave does NOT auto-start.
 *              It waits, gates lit, until the player activates their first spell
 *              (Brush.onCast) - so the player paces the run, summoning each wave
 *              when ready instead of racing a timer.
 *
 * The same hold runs before the first wave too, so the run opens calm: prepare,
 * collect, and cast when you want it to begin. The roster doesn't pop in around
 * the player: it pours in through the {@link Gates} - glowing portals that drop
 * at random spots on the map (with screen-edge arrows pointing the way). Each
 * wave opens a fresh batch (one at wave 1, more later), lit during the breather
 * so you can find and brace them, and the roster streams in through them a few
 * per beat. It publishes the wave number, phase and enemies-left to the shared
 * gameState for the HUD; clearing a wave also fades the player's active casting
 * seals out (Brush.fadeOutCasts).
 */

const STREAM_INTERVAL_MS = 140; // cadence of the gate spawn stream (one beat per gate)
const MAX_GATES = 6; // cap on simultaneous gates, however high the wave climbs

// Mana (the conserved ink budget) is finite only in waves mode. START_MANA is the
// capacity a fresh run draws with - roughly one decent spell at once - and each
// portal orb the witch collects on a wave clear grows it by UPGRADE_MANA, so a
// long run earns the headroom for bigger or concurrent spells. Tune to taste.
const START_MANA = 30; // nodes drawable at once before any upgrade
const UPGRADE_MANA = 10; // capacity gained per collected portal orb

/** How many gates open for wave `n`: one at wave 1, one more each wave, capped. */
function gateCount(n: number): number {
  return Math.min(MAX_GATES, n);
}

/**
 * The enemy groups that make up wave `n` (1-based). Difficulty grows two ways:
 * counts climb every wave, and tougher kinds unlock at thresholds (fast
 * vampires from wave 3, brute skeletons from wave 5). The opening wave is ~20
 * strong. Tuned loosely - this is the knob to expand as the mode grows.
 */
export function waveComposition(n: number): { kind: EnemyKind; count: number }[] {
  const groups: { kind: EnemyKind; count: number }[] = [{ kind: 'skeleton1', count: 14 + n * 6 }];
  if (n >= 3) groups.push({ kind: 'vampire', count: (n - 2) * 3 });
  if (n >= 5) groups.push({ kind: 'skeleton2', count: (n - 4) * 2 });
  return groups;
}

export class Waves {
  app: Application;
  world: World;
  enemies: Enemies;
  brush: Brush | null;
  gates: Gates;
  pickups: ManaPickups; // wave-clear mana-upgrade orbs
  wave = 0;
  active = false; // is a wave on the field? false = "between", waiting for the player to cast
  private queue: EnemyKind[] = []; // the active wave's roster, still waiting to stream in
  private streamMs = 0; // time left until the next gate spawn beat
  private _tick: (ticker: Ticker) => void;

  /**
   * @param app
   * @param world
   * @param enemies
   * @param brush faded out on a wave clear; its onCast hook summons the next wave
   */
  constructor(app: Application, world: World, enemies: Enemies, brush?: Brush) {
    this.app = app;
    this.world = world;
    this.enemies = enemies;
    this.brush = brush ?? null;
    this.brush?.configureMana(START_MANA); // waves runs on a finite, upgradable mana budget
    if (this.brush) this.brush.onCast = () => this.onPlayerCast(); // first spell summons the wave
    this.enemies.spawning = false; // we drive spawns, not the endless ramp
    this.gates = new Gates(app, world);
    // Clearing a wave drops a mana orb at each portal; collecting one grows capacity.
    this.pickups = new ManaPickups(app, world, () => this.brush?.addMaxMana(UPGRADE_MANA));
    this.reset();

    this._tick = (ticker) => this.update(ticker);
    app.ticker.add(this._tick);
  }

  /** Back to "before wave 1": idle, gates lit, waiting for the player's first cast. */
  reset() {
    this.wave = 0;
    this.active = false; // between waves: idle until the player casts
    this.queue = [];
    this.gates.reset();
    this.pickups.reset(); // clear any uncollected upgrade orbs
    this.brush?.resetMana(); // rewind capacity to the run's starting value
    this.armGatesFor(1); // open the opening wave's portals while we wait
    gameState.setWave(0);
    gameState.setWaveActive(false);
    gameState.setWaveEnemiesLeft(0);
  }

  update(ticker: Ticker) {
    this.gates.update(ticker.deltaMS); // keep the lit portals breathing every frame
    this.pickups.update(ticker.deltaMS); // animate orbs + collect any the witch reaches
    if (this.world.player.dead) return; // the run is over; stop the clock
    if (!this.active) return; // between waves: idle until onPlayerCast() summons the next one

    this.streamSpawns(ticker.deltaMS); // pour the roster in through the open gates
    // The wave lasts until its whole roster - queued and on the field - is down.
    const left = this.queue.length + this.aliveCount();
    gameState.setWaveEnemiesLeft(left);
    if (left === 0) {
      this.active = false;
      gameState.setWaveActive(false);
      this.brush?.fadeOutCasts(); // wind the player's active spells down with a fade
      this.pickups.dropAt(this.gates.positions()); // each cleared portal leaves a mana orb
      this.armGatesFor(this.wave + 1); // preview the next wave's gates while we wait again
    }
  }

  /**
   * The player activated a spell (Brush.onCast). Between waves that's the cue to
   * send the next one in; while a wave is already running it's just combat, and
   * a dead run ignores it. One-shot: starting the wave flips `active`, so further
   * casts during the wave fall straight through.
   */
  private onPlayerCast() {
    if (this.active || this.world.player.dead) return;
    this.startWave(this.wave + 1);
  }

  /** Release a beat of arrivals - one enemy per open gate - when the cadence elapses. */
  private streamSpawns(dtMS: number) {
    this.streamMs -= dtMS;
    if (this.streamMs > 0 || this.queue.length === 0) return;
    for (let i = 0; i < this.gates.activeCount; i += 1) {
      const kind = this.queue.shift();
      if (kind === undefined) break; // roster drained mid-beat
      const p = this.gates.nextSpawn();
      const fallback = this.enemies.spawnPoint() ?? { x: this.world.worldX, y: this.world.worldY };
      const spawn = p ?? { ...fallback, element: randomElement() }; // last-ditch: only if every gate is off-floor
      this.enemies.spawn(kind, spawn.x, spawn.y, spawn.element);
    }
    this.streamMs = STREAM_INTERVAL_MS;
  }

  /** Open a fresh batch of gates for wave `n` (sized by {@link gateCount}). */
  private armGatesFor(n: number) {
    this.gates.arm(gateCount(n));
  }

  /** Live (not-yet-dying) enemies remaining on the field. */
  aliveCount(): number {
    let n = 0;
    for (const e of this.enemies.list) if (!e.dying) n += 1;
    return n;
  }

  /**
   * Roll the wave counter forward and queue its roster to stream in. The gates
   * are already open (armed during the breather); the kinds are shuffled so a
   * single gate doesn't emit one solid block of vampires.
   */
  startWave(n: number) {
    this.wave = n;
    this.active = true;
    this.queue = [];
    for (const { kind, count } of waveComposition(n)) {
      for (let i = 0; i < count; i += 1) this.queue.push(kind);
    }
    for (let i = this.queue.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [this.queue[i], this.queue[j]] = [this.queue[j], this.queue[i]];
    }
    this.streamMs = 0; // release the first beat immediately
    gameState.setWave(n);
    gameState.setWaveActive(true);
    gameState.setWaveEnemiesLeft(this.queue.length);
  }

  destroy() {
    this.app.ticker.remove(this._tick);
    if (this.brush) this.brush.onCast = undefined; // drop our hook before the brush outlives us
    this.gates.destroy();
    this.pickups.destroy();
  }
}
