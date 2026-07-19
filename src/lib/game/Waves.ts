import { Application, Ticker } from 'pixi.js';
import { gameState } from './gameState.svelte.js';
import { Gates } from './Gates.js';
import { ManaPickups } from './ManaPickups.js';
import { Rift } from './Rift.js';
import type { World } from './World.js';
import type { Enemies } from './Enemies.js';
import type { Enemy } from './Enemy.js';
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
const START_MANA = 50; // nodes drawable at once before any upgrade
const UPGRADE_MANA = 1; // capacity gained per collected portal orb (one node each)

// The rift: the point the witch defends. Each enemy that leaks to it costs one
// integrity; the run ends at zero (the witch dying only benches her). A downed
// witch revives at the rift after RESPAWN_DELAY_MS with a short grace window so
// she isn't instantly downed again. Gates keep clear of the rift by
// RIFT_GATE_CLEARANCE_TILES so the horde always has ground to cross. Tune freely.
const RIFT_INTEGRITY = 20; // leaks the rift withstands before it falls
const RESPAWN_DELAY_MS = 3200; // time benched after the witch falls
const RESPAWN_GRACE_MS = 1400; // invulnerability granted on respawn
const RIFT_GATE_CLEARANCE_TILES = 5; // keep gates this far off the rift

// Economy: kills trickle capacity back so thinning the horde funds mid-wave
// network growth (a few more trap/wall nodes). The wave-clear orbs remain the
// bigger, between-wave reward; this just rewards active defending.
const KILLS_PER_MANA = 8; // kills per +1 capacity

// Later waves harden the individual enemies too, not just their numbers/mix, so a
// maxed-out 6-gate run keeps escalating instead of capping against fixed-stat foes.
// HP/damage ramp with the wave (compounding the count + tougher-kind growth in
// waveComposition). Tune to taste.
const WAVE_HP_GROWTH = 0.16; // +16% max HP per wave past the first
const WAVE_DMG_GROWTH = 0.07; // +7% contact damage per wave past the first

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
  rift: Rift | null = null; // the defended point; enemies leak to it, run ends when it falls
  wave = 0;
  active = false; // is a wave on the field? false = "between", waiting for the player to cast
  private queue: EnemyKind[] = []; // the active wave's roster, still waiting to stream in
  private streamMs = 0; // time left until the next gate spawn beat
  private respawnMs = RESPAWN_DELAY_MS; // counts down while the witch is down, then revives her
  private _lastKills = 0; // kill count at the last trickle check
  private _killCredit = 0; // kills banked toward the next +1 capacity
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
    this.enemies.spawning = false; // we drive spawns, not the endless ramp
    this.enemies.playerDeathEndsRun = false; // the rift is the lose condition; the witch respawns
    if (this.brush) {
      this.brush.trapMode = true; // casts become standing traps, ink stays bound
      // SPACE arms every prepared (sealed) spell and summons the wave; reroute the
      // horde at the same time so freshly-raised earth walls take effect at once.
      this.brush.onArm = () => {
        this.enemies.invalidateFlow();
        this.onPlayerCast();
      };
    }
    this.gates = new Gates(app, world);
    // Clearing a wave drops a mana orb at each portal; collecting one grows capacity.
    this.pickups = new ManaPickups(app, world, () => this.brush?.addMaxMana(UPGRADE_MANA));
    this.reset();

    this._tick = (ticker) => this.update(ticker);
    app.ticker.add(this._tick);
  }

  /** Back to "before wave 1": idle, gates lit, rift whole, waiting for the first cast. */
  reset() {
    this.wave = 0;
    this.active = false; // between waves: idle until the player casts
    this.queue = [];
    this.respawnMs = RESPAWN_DELAY_MS;
    this._lastKills = gameState.kills; // App resets gameState before us, so this rebaselines to 0
    this._killCredit = 0;
    this.world.tilemap?.clearRamparts(); // tear down last run's earth walls
    this.enemies.invalidateFlow();
    this.gates.reset();
    this.pickups.reset(); // clear any uncollected upgrade orbs
    this.brush?.resetMana(); // rewind capacity to the run's starting value
    this.buildRift(); // raise a fresh, full-integrity rift and aim the horde at it
    this.armGatesFor(1); // open the opening wave's portals while we wait
    gameState.setWave(0);
    gameState.setWaveActive(false);
    gameState.setWaveEnemiesLeft(0);
  }

  /**
   * Raise the rift at the arena's spawn point (where the witch starts, so she
   * opens the run standing on what she defends) and make it the horde's
   * objective. Replaces any prior rift on a restart.
   */
  private buildRift() {
    this.rift?.destroy();
    this.enemies.setObjective(null);
    const tm = this.world.tilemap;
    const at = tm ? tm.spawnWorld() : { x: this.world.worldX, y: this.world.worldY };
    this.rift = new Rift(this.app, this.world, at, {
      integrity: RIFT_INTEGRITY,
      onLeak: (e) => this.enemies.consume(e), // the enemy passed through - vanish it
      onBreak: () => this.onRiftBroken()
    });
    this.enemies.setObjective(this.rift.objective());
  }

  /** The rift fell: the run is over (the witch's own survival no longer matters). */
  private onRiftBroken() {
    gameState.setGameOver(true);
  }

  /** Bank kills since the last check and grant +1 capacity per KILLS_PER_MANA. */
  private accrueKillMana() {
    const kills = gameState.kills;
    if (kills <= this._lastKills) return;
    this._killCredit += kills - this._lastKills;
    this._lastKills = kills;
    while (this._killCredit >= KILLS_PER_MANA) {
      this._killCredit -= KILLS_PER_MANA;
      this.brush?.addMaxMana(1);
    }
  }

  /** Revive the downed witch at the rift with a brief grace window. */
  private respawn() {
    const r = this.rift;
    if (r) {
      this.world.worldX = r.x;
      this.world.worldY = r.y;
      this.world.updateCamera();
    }
    this.world.player.reset();
    this.world.player.invulnMs = RESPAWN_GRACE_MS; // a moment of safety so she isn't instantly downed
    gameState.setHp(this.world.player.hp, this.world.player.maxHp);
    this.respawnMs = RESPAWN_DELAY_MS; // re-arm for any later fall
  }

  update(ticker: Ticker) {
    const dtMS = ticker.deltaMS;
    this.gates.update(dtMS); // keep the lit portals breathing every frame
    this.pickups.update(dtMS); // animate orbs + collect any the witch reaches
    this.rift?.update(dtMS); // pulse + dim the rift to its integrity
    if (gameState.gameOver) return; // the rift fell; the run is over

    this.accrueKillMana(); // kills trickle capacity back for mid-wave growth

    // A fallen witch is benched, not beaten: count down her respawn while the
    // wave carries on (enemies keep streaming and leaking to the rift meanwhile).
    if (this.world.player.dead) {
      this.respawnMs -= dtMS;
      if (this.respawnMs <= 0) this.respawn();
    }

    if (!this.active) return; // between waves: idle until onPlayerCast() summons the next one

    this.streamSpawns(dtMS); // pour the roster in through the open gates
    // The wave lasts until its whole roster - queued and on the field - is gone
    // (killed or leaked).
    const left = this.queue.length + this.aliveCount();
    gameState.setWaveEnemiesLeft(left);
    if (left === 0) {
      this.active = false;
      gameState.setWaveActive(false);
      // Wave cleared: turn the standing traps back into editable ink (earth walls
      // drop with them) so the player can revise the layout, then re-arm with SPACE.
      this.brush?.deactivateCasts();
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
    if (this.active || this.world.player.dead || gameState.gameOver) return;
    this.startWave(this.wave + 1);
  }

  /** Release a beat of arrivals - one enemy per open gate - when the cadence elapses. */
  private streamSpawns(dtMS: number) {
    this.streamMs -= dtMS;
    if (this.streamMs > 0 || this.queue.length === 0) return;
    for (let i = 0; i < this.gates.activeCount; i += 1) {
      const kind = this.queue.shift();
      if (kind === undefined) break; // roster drained mid-beat
      const p =
        this.gates.nextSpawn() ??
        this.enemies.spawnPoint() ??
        { x: this.world.worldX, y: this.world.worldY }; // last-ditch: only if every gate is off-floor
      this.scaleEnemy(this.enemies.spawn(kind, p.x, p.y));
    }
    this.streamMs = STREAM_INTERVAL_MS;
  }

  /** Harden a freshly-spawned enemy by the current wave: scale its HP + contact damage. */
  private scaleEnemy(e: Enemy) {
    const w = Math.max(0, this.wave - 1); // wave 1 = base stats
    e.maxHp = Math.round(e.maxHp * (1 + w * WAVE_HP_GROWTH));
    e.hp = e.maxHp;
    e.damage = Math.max(1, Math.round(e.damage * (1 + w * WAVE_DMG_GROWTH)));
  }

  /** Open a fresh batch of gates for wave `n` (sized by {@link gateCount}), clear of the rift. */
  private armGatesFor(n: number) {
    const r = this.rift;
    const t = this.world.tilemap?.tilePx ?? 96;
    const avoid = r ? [{ x: r.x, y: r.y, minDist: RIFT_GATE_CLEARANCE_TILES * t }] : [];
    this.gates.arm(gateCount(n), { avoid });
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
    this.gates.flare(); // feedback: the portals surge as the wave is summoned
    gameState.setWave(n);
    gameState.setWaveActive(true);
    gameState.setWaveEnemiesLeft(this.queue.length);
  }

  destroy() {
    this.app.ticker.remove(this._tick);
    this.enemies.setObjective(null); // unhook the rift before it is freed
    this.enemies.playerDeathEndsRun = true; // restore the shared default for other modes
    if (this.brush) {
      this.brush.trapMode = false; // restore transient casts for other modes
      this.brush.onArm = undefined; // drop our hook before the brush outlives us
    }
    this.world.tilemap?.clearRamparts();
    this.rift?.destroy();
    this.rift = null;
    gameState.clearRift();
    this.gates.destroy();
    this.pickups.destroy();
  }
}
