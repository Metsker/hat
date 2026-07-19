import { Application, Ticker } from 'pixi.js';
import { Enemy, ENEMY_TYPES } from './Enemy.js';
import { PLAYER_RADIUS } from './Player.js';
import { gameState } from './gameState.svelte.js';
import type { World } from './World.js';
import type { Tilemap } from './Tilemap.js';
import type { EnemyKind } from './types.js';
import type { Point } from '../draw/index.js';

/**
 * The horde: spawning, pathfinding, separation, contact damage, and death
 * bookkeeping for every enemy in the run.
 *
 * Pathfinding is a flow field: a BFS from the player's tile over the level's
 * walkable grid (8-way, no corner cutting), recomputed only when the player
 * changes tile (or after a fallback interval). Every enemy then just looks up
 * its tile's step direction - thousands of seekers share one BFS instead of
 * each running A*. Enemies with a clear straight line to the player skip the
 * field and home directly, which smooths the path around no obstacles.
 *
 * A uniform spatial hash (rebuilt per frame) keeps neighbour queries cheap:
 * separation pushes overlapping enemies apart, and the spell system uses
 * `queryCircle` to find hit targets.
 */

const SPAWN_MARGIN = 80; // px beyond the screen edge enemies appear at
const SEPARATION_PUSH = 42; // px/s applied between overlapping neighbours
const HASH_CELL = 128; // px; spatial hash bucket size
const FLOW_RECOMPUTE_MS = 450; // fallback recompute even when the player stays put
const WALL_AVOID_MARGIN = 24; // px past the body radius at which a wall starts to repel
const WALL_AVOID_WEIGHT = 1.4; // how hard wall repulsion bends the steering (vs the unit chase dir)
const COLLISION_SCALE = 0.8; // body collision radius as a fraction of the visual radius (forgiving vs walls)
const WALL_EJECT_SLACK = 1; // px past the wall face an unstick pushes to, so it clears the boundary (not just touches)

export interface EnemyObjective {
  x: number;
  y: number;
  radius: number;
  aggroRange: number;
  active: boolean;
  hitCooldownMs?: number;
  // PATCH (waves trial): when set, the horde never aggros onto the witch - she is
  // untargetable and enemies path straight to the objective. See targetFor().
  ignorePlayer?: boolean;
  onDamage: (amount: number, enemy: Enemy) => void;
}

type EnemyTarget =
  | { kind: 'player'; x: number; y: number }
  | { kind: 'objective'; x: number; y: number; objective: EnemyObjective };

// Difficulty ramp over a run. Drawing a glyph takes seconds of standing still,
// so the opening is calm: a grace period, then a slow trickle that tightens.
const FIRST_SPAWN_DELAY = 5; // s of quiet before the first enemy
const SPAWN_INTERVAL_START = 2.4; // s
const SPAWN_INTERVAL_END = 0.4; // s, reached at...
const RAMP_SECONDS = 240; // ...this far into the run
const MAX_ALIVE_START = 25;
const MAX_ALIVE_END = 140;

/** Kind mix vs run time: vampires join at 45s, brutes at 90s. */
function pickKind(elapsedSec: number): EnemyKind {
  const roll = Math.random();
  if (elapsedSec > 90 && roll < 0.18) return 'skeleton2';
  if (elapsedSec > 45 && roll < 0.45) return 'vampire';
  return 'skeleton1';
}

export class Enemies {
  app: Application;
  world: World;
  list: Enemy[];
  elapsedMs: number;
  spawnTimer: number;
  paused: boolean;
  spawning: boolean;
  // Whether the witch falling ends the run. True everywhere except waves, where
  // the rift is the lose condition and a downed witch respawns (the Waves
  // director sets this false and handles her revival).
  playerDeathEndsRun: boolean;
  // Flow field state (sized lazily from the tilemap).
  private _flowDir: Int8Array | null; // step direction per tile, toward the player
  private _flowDist: Uint16Array | null; // BFS depth (0xffff = unreachable)
  private _flowTargetTile: number;
  private _flowAgeMs: number;
  private _hash: Map<string, Enemy[]>; // spatial hash: cellKey -> Enemy[]
  private _objective: EnemyObjective | null;
  private _objectiveHits: Map<number, number>;
  private _tick: (ticker: Ticker) => void;

  constructor(app: Application, world: World) {
    this.app = app;
    this.world = world;
    this.list = [];
    this.elapsedMs = 0;
    this.spawnTimer = FIRST_SPAWN_DELAY;
    this.paused = false;
    this.spawning = true; // false in the spell-testing playground - no horde, just dummies
    this.playerDeathEndsRun = true; // waves flips this off (the rift is the lose condition)

    // Flow field state (sized lazily from the tilemap).
    this._flowDir = null;
    this._flowDist = null;
    this._flowTargetTile = -1;
    this._flowAgeMs = Infinity;

    this._hash = new Map();
    this._objective = null;
    this._objectiveHits = new Map();

    this._tick = (ticker) => this.update(ticker);
    app.ticker.add(this._tick);
  }

  get tilemap(): Tilemap | null {
    return this.world.tilemap;
  }

  setObjective(objective: EnemyObjective | null) {
    this._objective = objective;
    this._objectiveHits.clear();
    this._flowTargetTile = -1;
    this._flowAgeMs = Infinity;
  }

  /** Force the flow field to recompute next frame (e.g. after a barricade changes the maze). */
  invalidateFlow() {
    this._flowTargetTile = -1;
    this._flowAgeMs = Infinity;
  }

  // --- spawning ------------------------------------------------------------

  /** Difficulty knobs at the current run time. */
  rampAt(sec: number): { interval: number; maxAlive: number; batch: number } {
    const t = Math.min(1, sec / RAMP_SECONDS);
    return {
      interval: SPAWN_INTERVAL_START + (SPAWN_INTERVAL_END - SPAWN_INTERVAL_START) * t,
      maxAlive: Math.round(MAX_ALIVE_START + (MAX_ALIVE_END - MAX_ALIVE_START) * t),
      batch: 1 + Math.floor(sec / 50)
    };
  }

  /** A walkable world point just outside the camera view, near the player. */
  spawnPoint(): Point | null {
    const { width, height } = this.app.screen;
    const ringR = Math.hypot(width, height) / 2 + SPAWN_MARGIN;
    const tm = this.tilemap;
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const a = Math.random() * Math.PI * 2;
      const x = this.world.worldX + Math.cos(a) * ringR;
      const y = this.world.worldY + Math.sin(a) * ringR;
      if (!tm) return { x, y };
      const tx = Math.floor(x / tm.tilePx);
      const ty = Math.floor(y / tm.tilePx);
      if (tm.isWalkableTile(tx, ty)) return { x, y };
    }
    return null; // map edge everywhere off-screen; skip this beat
  }

  spawn(kind: EnemyKind, x: number, y: number): Enemy {
    const enemy = new Enemy(kind, this.world.assets.enemies[kind], x, y);
    this.list.push(enemy);
    this.world.entities.addChild(enemy.sprite);
    return enemy;
  }

  /**
   * Drop a practice dummy for the spell-testing playground: an immortal,
   * stationary, harmless target. It flinches and takes knockback (then drifts to
   * rest) but never dies and never bites the witch - speed and damage are zeroed.
   * It lives in `list` like any enemy, so the spell system's circle queries hit
   * it normally. Returns the dummy.
   */
  spawnDummy(x: number, y: number, kind: EnemyKind = 'skeleton2'): Enemy {
    const enemy = this.spawn(kind, x, y);
    enemy.immortal = true;
    enemy.speed = 0; // rooted in place; knockback still shoves it, then decays
    enemy.damage = 0; // harmless: contact won't hurt the witch
    return enemy;
  }

  /**
   * Remove an enemy that has reached an objective (a "leak"): it passed through,
   * so it vanishes now with no death animation and no kill credit. Flagged here
   * and freed by the end-of-frame cleanup pass in update(), so it is safe to call
   * mid-iteration (e.g. from a rift's onDamage during the per-enemy loop).
   */
  consume(e: Enemy) {
    if (e.dead) return;
    e.dying = true; // drop it out of steering + aliveCount immediately
    e.dead = true; // the cleanup pass at the end of update() destroys + splices it
    e.sprite.visible = false; // gone from view this frame
  }

  // --- flow field ------------------------------------------------------------

  /** BFS from the player tile across walkable tiles; 8-way, no corner cutting. */
  computeFlow() {
    const tm = this.tilemap;
    if (!tm) return;
    const W = tm.width;
    const H = tm.height;
    if (!this._flowDir || !this._flowDist || this._flowDir.length !== W * H * 2) {
      this._flowDir = new Int8Array(W * H * 2);
      this._flowDist = new Uint16Array(W * H);
    }
    const dist = this._flowDist.fill(0xffff);
    const dir = this._flowDir.fill(0);

    const seed = this.flowSeed();
    const px = Math.floor(seed.x / tm.tilePx);
    const py = Math.floor(seed.y / tm.tilePx);
    if (!tm.isWalkableTile(px, py) && !tm.isFlowSeedTile(px, py)) return;

    const queue = new Int32Array(W * H);
    let qh = 0;
    let qt = 0;
    const start = py * W + px;
    dist[start] = 0;
    queue[qt++] = start;

    while (qh < qt) {
      const cur = queue[qh++];
      const cx = cur % W;
      const cy = (cur / W) | 0;
      const d = dist[cur];
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          if (!dx && !dy) continue;
          const nx = cx + dx;
          const ny = cy + dy;
          if (!tm.isWalkableTile(nx, ny)) continue;
          // No corner cutting: a diagonal needs both orthogonal neighbours open.
          if (dx && dy && (!tm.isWalkableTile(cx + dx, cy) || !tm.isWalkableTile(cx, cy + dy))) continue;
          const ni = ny * W + nx;
          if (dist[ni] !== 0xffff) continue;
          dist[ni] = d + 1;
          // Step direction: from this tile back toward where we came from.
          dir[ni * 2] = -dx;
          dir[ni * 2 + 1] = -dy;
          queue[qt++] = ni;
        }
      }
    }
    this._flowTargetTile = start;
    this._flowAgeMs = 0;
  }

  /** True when no wall tile blocks the straight segment between two world points. */
  lineClear(x0: number, y0: number, x1: number, y1: number): boolean {
    const tm = this.tilemap;
    if (!tm) return true;
    const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / (tm.tilePx * 0.5));
    for (let i = 1; i < steps; i += 1) {
      const t = i / steps;
      const tx = Math.floor((x0 + (x1 - x0) * t) / tm.tilePx);
      const ty = Math.floor((y0 + (y1 - y0) * t) / tm.tilePx);
      if (!tm.isWalkableTile(tx, ty)) return false;
    }
    return true;
  }

  private flowSeed(): Point {
    const objective = this._objective;
    if (objective?.active) return { x: objective.x, y: objective.y };
    return { x: this.world.worldX, y: this.world.worldY };
  }

  private targetFor(e: Enemy): EnemyTarget {
    const objective = this._objective;
    if (objective?.active) {
      // PATCH (waves trial): rift flags ignorePlayer, so the witch is never a
      // target - the whole horde commits to the objective and ignores her on
      // contact. Drop this block + the flag to restore aggro-baiting.
      if (objective.ignorePlayer) {
        return { kind: 'objective', x: objective.x, y: objective.y, objective };
      }
      // A fallen witch holds no aggro, so the horde pours straight into the
      // objective while she is down (her body no longer baits them off it).
      if (this.world.player.dead) {
        return { kind: 'objective', x: objective.x, y: objective.y, objective };
      }
      const dx = this.world.worldX - e.x;
      const dy = this.world.worldY - e.y;
      if (Math.hypot(dx, dy) > objective.aggroRange) {
        return { kind: 'objective', x: objective.x, y: objective.y, objective };
      }
    }
    return { kind: 'player', x: this.world.worldX, y: this.world.worldY };
  }

  private targetRadius(target: EnemyTarget): number {
    return target.kind === 'objective' ? target.objective.radius : PLAYER_RADIUS;
  }

  private touchingTarget(e: Enemy, target: EnemyTarget): boolean {
    const dx = target.x - e.x;
    const dy = target.y - e.y;
    const rr = e.radius + this.targetRadius(target);
    return dx * dx + dy * dy <= rr * rr;
  }

  /** Unit steering direction for an enemy: direct chase when clear, else the field. */
  steeringFor(e: Enemy, target: EnemyTarget = this.targetFor(e)): Point {
    const dxp = target.x - e.x;
    const dyp = target.y - e.y;
    const distP = Math.hypot(dxp, dyp) || 1;
    if (this.lineClear(e.x, e.y, target.x, target.y)) {
      return { x: dxp / distP, y: dyp / distP };
    }
    // lineClear already short-circuits to true with no tilemap, so reaching here
    // means one exists; this guard just lets TS narrow it.
    const tm = this.tilemap;
    if (!tm) return { x: dxp / distP, y: dyp / distP };
    const tx = Math.floor(e.x / tm.tilePx);
    const ty = Math.floor(e.y / tm.tilePx);
    const i = ty * tm.width + tx;
    const dist = this._flowDist;
    const dir = this._flowDir;
    if (dist && dir && dist[i] !== 0xffff && (dir[i * 2] || dir[i * 2 + 1])) {
      const fx = dir[i * 2];
      const fy = dir[i * 2 + 1];
      // Aim at the centre of the next tile over, so corners are taken cleanly.
      const gx = (tx + fx + 0.5) * tm.tilePx;
      const gy = (ty + fy + 0.5) * tm.tilePx;
      const m = Math.hypot(gx - e.x, gy - e.y) || 1;
      return { x: (gx - e.x) / m, y: (gy - e.y) / m };
    }
    return { x: dxp / distP, y: dyp / distP }; // unreachable pocket: push toward anyway
  }

  /**
   * A short-range push off nearby solid tiles, summed over the eight neighbours
   * (and the enemy's own cell). The flow field routes by tile, ignoring the
   * enemy's body, so a seeker on a clear-line or a corner tile can graze a wall
   * and wedge there; folding this repulsion into the steering keeps bodies off
   * the bricks so crowds slide along walls instead of sticking in them. Pushes
   * away from the nearest point of each solid tile, stronger the closer; zero
   * when no wall is within reach.
   */
  wallAvoidance(e: Enemy): Point {
    const tm = this.tilemap;
    if (!tm) return { x: 0, y: 0 };
    const collision = { ignoreEnemyPassableRampartsForId: e.id };
    const t = tm.tilePx;
    const reach = e.radius + WALL_AVOID_MARGIN;
    const tx = Math.floor(e.x / t);
    const ty = Math.floor(e.y / t);
    let px = 0;
    let py = 0;
    for (let gy = ty - 1; gy <= ty + 1; gy += 1) {
      for (let gx = tx - 1; gx <= tx + 1; gx += 1) {
        if (!tm.isSolidTile(gx, gy, collision)) continue; // only solid tiles repel
        // Nearest point of the tile AABB to the enemy centre, then push away from it.
        const nx = Math.max(gx * t, Math.min(e.x, (gx + 1) * t));
        const ny = Math.max(gy * t, Math.min(e.y, (gy + 1) * t));
        let dx = e.x - nx;
        let dy = e.y - ny;
        let d = Math.hypot(dx, dy);
        if (d >= reach) continue;
        if (d < 1e-3) {
          // Centre sits on the tile edge: shove out along the line from its centre.
          dx = e.x - (gx + 0.5) * t;
          dy = e.y - (gy + 0.5) * t;
          d = Math.hypot(dx, dy) || 1;
        }
        const strength = (reach - d) / reach; // 0 at the edge of reach, ->1 on contact
        px += (dx / d) * strength;
        py += (dy / d) * strength;
      }
    }
    return { x: px * WALL_AVOID_WEIGHT, y: py * WALL_AVOID_WEIGHT };
  }

  /**
   * Push a body out of any solid tile its collision circle overlaps, along the
   * shortest exit. moveCircle only *blocks* moves into walls; it never extracts
   * a body that is already inside one (spawned clipping a wall, knocked into it,
   * or fenced in by a raised rampart), so without this a seeker can stay wedged
   * forever. Uses the same forgiving collision radius as moveCircle, so a crowd
   * sliding along a wall - touching but not penetrating - is left untouched; it
   * only fires on genuine penetration. Iterated a few times so a body in a
   * corner (pushed by two walls at once) settles instead of ping-ponging.
   */
  resolveWalls(
    x: number,
    y: number,
    radius: number,
    collision: { ignoreEnemyPassableRampartsForId?: number } = {}
  ): Point {
    const tm = this.tilemap;
    if (!tm) return { x, y };
    const t = tm.tilePx;
    const r = radius * COLLISION_SCALE;
    for (let iter = 0; iter < 4; iter += 1) {
      const tx = Math.floor(x / t);
      const ty = Math.floor(y / t);
      // (a) Centre buried inside a solid tile (knocked deep in, etc.): the
      // overlap method below has no exit direction here, so eject clear of the
      // tile, then re-evaluate. Aim at the nearest face that opens onto floor -
      // not just the geometrically nearest - so a 2-wide block or a border wall
      // pushes the body *out* to open ground instead of into the next brick.
      if (tm.isSolidTile(tx, ty, collision)) {
        const clear = r + WALL_EJECT_SLACK; // land a hair clear of the face, not exactly on it
        // The four faces, each tagged: does it open onto floor, and is its
        // neighbour even in-bounds? Prefer a face onto floor; else one that
        // steps inward (in-bounds) so the next iteration finds floor; geometry
        // only breaks ties. This keeps a corner from ejecting out of the map.
        const faces = [
          { d: x - tx * t, floor: !tm.isSolidTile(tx - 1, ty, collision), inB: tx - 1 >= 0, apply: () => (x = tx * t - clear) },
          { d: (tx + 1) * t - x, floor: !tm.isSolidTile(tx + 1, ty, collision), inB: tx + 1 < tm.width, apply: () => (x = (tx + 1) * t + clear) },
          { d: y - ty * t, floor: !tm.isSolidTile(tx, ty - 1, collision), inB: ty - 1 >= 0, apply: () => (y = ty * t - clear) },
          { d: (ty + 1) * t - y, floor: !tm.isSolidTile(tx, ty + 1, collision), inB: ty + 1 < tm.height, apply: () => (y = (ty + 1) * t + clear) }
        ];
        type Face = (typeof faces)[number];
        const nearest = (cands: Face[]): Face | null =>
          cands.reduce<Face | null>((a, b) => (a === null || b.d < a.d ? b : a), null);
        const best =
          nearest(faces.filter((f) => f.floor)) ?? nearest(faces.filter((f) => f.inB)) ?? nearest(faces);
        best?.apply();
        continue;
      }
      // (b) Centre on floor but the body overlaps nearby walls: push out of each
      // by its penetration depth, summed (a corner pushes from two tiles).
      let pushX = 0;
      let pushY = 0;
      let hits = 0;
      for (let gy = ty - 1; gy <= ty + 1; gy += 1) {
        for (let gx = tx - 1; gx <= tx + 1; gx += 1) {
          if (!tm.isSolidTile(gx, gy, collision)) continue; // only solid tiles push
          const nx = Math.max(gx * t, Math.min(x, (gx + 1) * t)); // nearest AABB point
          const ny = Math.max(gy * t, Math.min(y, (gy + 1) * t));
          const dx = x - nx;
          const dy = y - ny;
          const d = Math.hypot(dx, dy);
          if (d >= r || d < 1e-6) continue; // clear, just touching, or degenerate
          const pen = r + WALL_EJECT_SLACK - d; // clear the boundary by the slack, not just touch it
          pushX += (dx / d) * pen;
          pushY += (dy / d) * pen;
          hits += 1;
        }
      }
      if (hits === 0) break;
      x += pushX;
      y += pushY;
    }
    return { x, y };
  }

  // --- spatial hash ----------------------------------------------------------

  rebuildHash() {
    this._hash.clear();
    for (const e of this.list) {
      if (e.dying) continue;
      const key = `${Math.floor(e.x / HASH_CELL)},${Math.floor(e.y / HASH_CELL)}`;
      let bucket = this._hash.get(key);
      if (!bucket) {
        bucket = [];
        this._hash.set(key, bucket);
      }
      bucket.push(e);
    }
  }

  /** Visit every live enemy whose circle intersects (x, y, r). */
  queryCircle(x: number, y: number, r: number, visit: (e: Enemy) => void) {
    const c0 = Math.floor((x - r) / HASH_CELL);
    const c1 = Math.floor((x + r) / HASH_CELL);
    const r0 = Math.floor((y - r) / HASH_CELL);
    const r1 = Math.floor((y + r) / HASH_CELL);
    for (let cy = r0; cy <= r1; cy += 1) {
      for (let cx = c0; cx <= c1; cx += 1) {
        const bucket = this._hash.get(`${cx},${cy}`);
        if (!bucket) continue;
        for (const e of bucket) {
          const rr = r + e.radius;
          const dx = e.x - x;
          const dy = e.y - y;
          if (dx * dx + dy * dy <= rr * rr) visit(e);
        }
      }
    }
  }

  /** Separation: a gentle push between overlapping neighbours via the hash. */
  separation(e: Enemy): Point {
    let pushX = 0;
    let pushY = 0;
    this.queryCircle(e.x, e.y, e.radius, (other) => {
      if (other === e) return;
      const dx = e.x - other.x;
      const dy = e.y - other.y;
      const d = Math.hypot(dx, dy) || 0.001;
      const overlap = e.radius + other.radius - d;
      if (overlap > 0) {
        pushX += (dx / d) * overlap;
        pushY += (dy / d) * overlap;
      }
    });
    return { x: pushX, y: pushY };
  }

  // --- main loop -------------------------------------------------------------

  update(ticker: Ticker) {
    if (this.paused) return;
    const dtMS = ticker.deltaMS;
    // Survived-time clock: stop the instant the witch falls. update() keeps
    // running so the horde mills on under the game-over overlay, but the run's
    // timer (HUD + game-over screen) freezes at the moment of death.
    if (!this.world.player.dead) {
      this.elapsedMs += dtMS;
      gameState.setSeconds(Math.floor(this.elapsedMs / 1000));
    }
    const sec = this.elapsedMs / 1000;

    // Spawning (off in the playground; stops once the player is down; horde stays).
    if (this.spawning && !this.world.player.dead) {
      const ramp = this.rampAt(sec);
      this.spawnTimer -= dtMS / 1000;
      const alive = this.list.reduce((n, e) => n + (e.dying ? 0 : 1), 0);
      if (this.spawnTimer <= 0 && alive < ramp.maxAlive) {
        for (let i = 0; i < ramp.batch && alive + i < ramp.maxAlive; i += 1) {
          const p = this.spawnPoint();
          if (p) this.spawn(pickKind(sec), p.x, p.y);
        }
        this.spawnTimer = ramp.interval;
      }
    }

    // Flow field: refresh when the player changes tile or the field grows stale.
    this._flowAgeMs += dtMS;
    const tm = this.tilemap;
    if (tm) {
      const seed = this.flowSeed();
      const ptile = Math.floor(seed.y / tm.tilePx) * tm.width + Math.floor(seed.x / tm.tilePx);
      if (ptile !== this._flowTargetTile || this._flowAgeMs > FLOW_RECOMPUTE_MS) this.computeFlow();
    }

    this.rebuildHash();

    const playerAlive = !this.world.player.dead;
    for (const e of this.list) {
      if (e.dying) continue;
      const collision = { ignoreEnemyPassableRampartsForId: e.id };
      const target = this.targetFor(e);
      const touchingTarget = this.touchingTarget(e, target);
      const desired = (() => {
        if (touchingTarget) return { x: 0, y: 0 };
        const chase = this.steeringFor(e, target);
        // Bend the chase direction off any wall the body is grazing, so seekers
        // slide along bricks instead of wedging into them.
        const avoid = this.wallAvoidance(e);
        const sx = chase.x + avoid.x;
        const sy = chase.y + avoid.y;
        const sm = Math.hypot(sx, sy);
        return sm > 1e-4 ? { x: sx / sm, y: sy / sm } : chase;
      })();
      const sep = this.separation(e);
      const move = e.steer(desired, dtMS, this.elapsedMs);
      const dt = dtMS / 1000;
      const next = this.world.moveCircle(
        e.x,
        e.y,
        move.dx + sep.x * SEPARATION_PUSH * dt * 0.1,
        move.dy + sep.y * SEPARATION_PUSH * dt * 0.1,
        e.radius * COLLISION_SCALE, // slightly forgiving against walls so crowds don't wedge
        collision
      );
      // Hard-extract any body embedded in a wall (spawned clipping one, knocked
      // into it, or fenced in by a freshly raised rampart) so it can never wedge.
      const free = this.resolveWalls(next.x, next.y, e.radius, collision);
      e.moveTo(free.x, free.y, dtMS);
      this.tilemap?.armEnemyPassableRampartsClearOf(e.id, free.x, free.y, e.radius * COLLISION_SCALE);

      // Contact damage: touching the witch bites her (her invulnerability
      // window throttles repeat hits). Harmless enemies (dummies) never bite.
      if (target.kind === 'objective' && e.damage > 0) {
        if (this.touchingTarget(e, target)) {
          const nextHitAt = this._objectiveHits.get(e.id) ?? 0;
          if (this.elapsedMs >= nextHitAt) {
            target.objective.onDamage(e.damage, e);
            this._objectiveHits.set(e.id, this.elapsedMs + (target.objective.hitCooldownMs ?? 800));
          }
        }
      } else if (playerAlive && e.damage > 0) {
        if (this.touchingTarget(e, target)) {
          if (this.world.player.hurt(e.damage) && this.playerDeathEndsRun) {
            gameState.setGameOver(true);
          }
          gameState.setHp(this.world.player.hp, this.world.player.maxHp);
        }
      }
    }

    // Bury the fully-played death animations.
    for (let i = this.list.length - 1; i >= 0; i -= 1) {
      const e = this.list[i];
      if (e.dead) {
        e.destroy();
        this.list.splice(i, 1);
      }
    }
  }

  /** Damage every enemy in a circle. Returns the number of kills. */
  damageCircle(
    x: number,
    y: number,
    r: number,
    amount: number,
    { knockback = 0, fromX = x, fromY = y }: { knockback?: number; fromX?: number; fromY?: number } = {}
  ): number {
    let kills = 0;
    const hit: Enemy[] = [];
    this.queryCircle(x, y, r, (e) => hit.push(e));
    for (const e of hit) {
      if (e.takeDamage(amount, e.x - fromX, e.y - fromY, knockback)) {
        kills += 1;
        gameState.addKill();
      }
    }
    return kills;
  }

  /** Wipe the horde (restart). */
  reset() {
    for (const e of this.list) e.destroy();
    this.list = [];
    this.elapsedMs = 0;
    this.spawnTimer = FIRST_SPAWN_DELAY;
    this._flowTargetTile = -1;
    this._flowAgeMs = Infinity;
    this._hash.clear();
    this.setObjective(null);
  }

  destroy() {
    this.app.ticker.remove(this._tick);
    this.reset();
  }
}
