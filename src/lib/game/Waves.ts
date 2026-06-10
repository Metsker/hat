import { Application, Ticker } from 'pixi.js';
import { gameState } from './gameState.svelte.js';
import type { World } from './World.js';
import type { Enemies } from './Enemies.js';
import type { Brush } from './Brush.js';
import type { EnemyKind } from './types.js';
import type { Point } from '../draw/index.js';

/**
 * Wave-defense director for the "waves" gamemode. Instead of the survivors'
 * endless ramp, enemies arrive in discrete waves, each larger and meaner than
 * the last. It drives the horde directly: the endless spawner is switched off
 * (`enemies.spawning = false`) and this runs a two-phase cycle:
 *
 *   active   - a wave's roster is on the field; it lasts until every one of its
 *              enemies is defeated (no countdown - you fight).
 *   between  - the wave is cleared; a one-minute breather counts down, then the
 *              next (bigger) wave spawns and we're active again.
 *
 * The minute breather runs before the first wave too, so the run opens with a
 * full minute to prepare. It owns no rendering or AI - only what/when to spawn
 * (reusing Enemies.spawn / spawnPoint) - and publishes the wave number, phase,
 * enemies-left and countdown to the shared gameState for the HUD. Clearing a
 * wave also fades out the player's active casting seals (Brush.fadeOutCasts).
 */

const WAVE_INTERVAL_MS = 60_000; // one minute before each wave (including the first)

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
  wave = 0;
  active = false; // counting down to the next wave (the "between" phase)
  timerMs = WAVE_INTERVAL_MS;
  private _tick: (ticker: Ticker) => void;

  /**
   * @param app
   * @param world
   * @param enemies
   * @param brush faded out when a wave is cleared
   */
  constructor(app: Application, world: World, enemies: Enemies, brush?: Brush) {
    this.app = app;
    this.world = world;
    this.enemies = enemies;
    this.brush = brush ?? null;
    this.enemies.spawning = false; // we drive spawns, not the endless ramp
    this.reset();

    this._tick = (ticker) => this.update(ticker);
    app.ticker.add(this._tick);
  }

  /** Back to "before wave 1": clears the counter and arms the opening minute. */
  reset() {
    this.wave = 0;
    this.active = false; // counting down to the next wave (the "between" phase)
    this.timerMs = WAVE_INTERVAL_MS;
    gameState.setWave(0);
    gameState.setWaveActive(false);
    gameState.setWaveEnemiesLeft(0);
    gameState.setWaveCountdown(WAVE_INTERVAL_MS);
  }

  update(ticker: Ticker) {
    if (this.world.player.dead) return; // the run is over; stop the clock
    if (this.active) {
      // The wave lasts until its whole roster is defeated; then start the breather.
      const left = this.aliveCount();
      gameState.setWaveEnemiesLeft(left);
      if (left === 0) {
        this.active = false;
        this.timerMs = WAVE_INTERVAL_MS;
        gameState.setWaveActive(false);
        gameState.setWaveCountdown(WAVE_INTERVAL_MS);
        this.brush?.fadeOutCasts(); // wind the player's active spells down with a fade
      }
      return;
    }
    // Between waves: count the breather down, then send in the next wave.
    this.timerMs -= ticker.deltaMS;
    gameState.setWaveCountdown(Math.max(0, this.timerMs));
    if (this.timerMs <= 0) this.startWave(this.wave + 1);
  }

  /** Live (not-yet-dying) enemies remaining on the field. */
  aliveCount(): number {
    let n = 0;
    for (const e of this.enemies.list) if (!e.dying) n += 1;
    return n;
  }

  /** Roll the wave counter forward and spawn its whole roster around the player. */
  startWave(n: number) {
    this.wave = n;
    this.active = true;
    let spawned = 0;
    for (const { kind, count } of waveComposition(n)) {
      for (let i = 0; i < count; i += 1) {
        const p = this.enemies.spawnPoint() ?? this.fallbackPoint();
        this.enemies.spawn(kind, p.x, p.y);
        spawned += 1;
      }
    }
    gameState.setWave(n);
    gameState.setWaveActive(true);
    gameState.setWaveEnemiesLeft(spawned);
  }

  /** A point on the spawn ring ignoring walkability, when every ring sample is off-map. */
  fallbackPoint(): Point {
    const { width, height } = this.app.screen;
    const ringR = Math.hypot(width, height) / 2 + 80;
    const a = Math.random() * Math.PI * 2;
    return {
      x: this.world.worldX + Math.cos(a) * ringR,
      y: this.world.worldY + Math.sin(a) * ringR
    };
  }

  destroy() {
    this.app.ticker.remove(this._tick);
  }
}
