import { Enemy, ENEMY_TYPES } from './Enemy.js';
import { PLAYER_RADIUS } from './Player.js';
import { gameState } from './gameState.svelte.js';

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
const HASH_CELL = 64; // px; spatial hash bucket size
const FLOW_RECOMPUTE_MS = 450; // fallback recompute even when the player stays put

// Difficulty ramp over a run. Drawing a glyph takes seconds of standing still,
// so the opening is calm: a grace period, then a slow trickle that tightens.
const FIRST_SPAWN_DELAY = 5; // s of quiet before the first enemy
const SPAWN_INTERVAL_START = 2.4; // s
const SPAWN_INTERVAL_END = 0.4; // s, reached at...
const RAMP_SECONDS = 240; // ...this far into the run
const MAX_ALIVE_START = 25;
const MAX_ALIVE_END = 140;

/** Kind mix vs run time: vampires join at 45s, brutes at 90s. */
function pickKind(elapsedSec) {
  const roll = Math.random();
  if (elapsedSec > 90 && roll < 0.18) return 'skeleton2';
  if (elapsedSec > 45 && roll < 0.45) return 'vampire';
  return 'skeleton1';
}

export class Enemies {
  /**
   * @param {import('pixi.js').Application} app
   * @param {import('./World.js').World} world
   */
  constructor(app, world) {
    this.app = app;
    this.world = world;
    /** @type {Enemy[]} */
    this.list = [];
    this.elapsedMs = 0;
    this.spawnTimer = FIRST_SPAWN_DELAY;
    this.paused = false;

    // Flow field state (sized lazily from the tilemap).
    this._flowDir = null; // Int8Array pairs: step direction per tile, toward the player
    this._flowDist = null; // Uint16Array BFS depth (0xffff = unreachable)
    this._flowPlayerTile = -1;
    this._flowAgeMs = Infinity;

    this._hash = new Map(); // spatial hash: cellKey -> Enemy[]

    this._tick = (ticker) => this.update(ticker);
    app.ticker.add(this._tick);
  }

  get tilemap() {
    return this.world.tilemap;
  }

  // --- spawning ------------------------------------------------------------

  /** Difficulty knobs at the current run time. */
  rampAt(sec) {
    const t = Math.min(1, sec / RAMP_SECONDS);
    return {
      interval: SPAWN_INTERVAL_START + (SPAWN_INTERVAL_END - SPAWN_INTERVAL_START) * t,
      maxAlive: Math.round(MAX_ALIVE_START + (MAX_ALIVE_END - MAX_ALIVE_START) * t),
      batch: 1 + Math.floor(sec / 50)
    };
  }

  /** A walkable world point just outside the camera view, near the player. */
  spawnPoint() {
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

  spawn(kind, x, y) {
    const enemy = new Enemy(kind, this.world.assets.enemies[kind], x, y);
    this.list.push(enemy);
    this.world.entities.addChild(enemy.sprite);
    return enemy;
  }

  // --- flow field ------------------------------------------------------------

  /** BFS from the player tile across walkable tiles; 8-way, no corner cutting. */
  computeFlow() {
    const tm = this.tilemap;
    if (!tm) return;
    const W = tm.width;
    const H = tm.height;
    if (!this._flowDir || this._flowDir.length !== W * H * 2) {
      this._flowDir = new Int8Array(W * H * 2);
      this._flowDist = new Uint16Array(W * H);
    }
    const dist = this._flowDist.fill(0xffff);
    const dir = this._flowDir.fill(0);

    const px = Math.floor(this.world.worldX / tm.tilePx);
    const py = Math.floor(this.world.worldY / tm.tilePx);
    if (!tm.isWalkableTile(px, py)) return;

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
    this._flowPlayerTile = start;
    this._flowAgeMs = 0;
  }

  /** True when no wall tile blocks the straight segment between two world points. */
  lineClear(x0, y0, x1, y1) {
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

  /** Unit steering direction for an enemy: direct chase when clear, else the field. */
  steeringFor(e) {
    const dxp = this.world.worldX - e.x;
    const dyp = this.world.worldY - e.y;
    const distP = Math.hypot(dxp, dyp) || 1;
    if (this.lineClear(e.x, e.y, this.world.worldX, this.world.worldY)) {
      return { x: dxp / distP, y: dyp / distP };
    }
    const tm = this.tilemap;
    const tx = Math.floor(e.x / tm.tilePx);
    const ty = Math.floor(e.y / tm.tilePx);
    const i = ty * tm.width + tx;
    if (this._flowDist && this._flowDist[i] !== 0xffff && (this._flowDir[i * 2] || this._flowDir[i * 2 + 1])) {
      const fx = this._flowDir[i * 2];
      const fy = this._flowDir[i * 2 + 1];
      // Aim at the centre of the next tile over, so corners are taken cleanly.
      const gx = (tx + fx + 0.5) * tm.tilePx;
      const gy = (ty + fy + 0.5) * tm.tilePx;
      const m = Math.hypot(gx - e.x, gy - e.y) || 1;
      return { x: (gx - e.x) / m, y: (gy - e.y) / m };
    }
    return { x: dxp / distP, y: dyp / distP }; // unreachable pocket: push toward anyway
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
  queryCircle(x, y, r, visit) {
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
  separation(e) {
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

  update(ticker) {
    if (this.paused) return;
    const dtMS = ticker.deltaMS;
    this.elapsedMs += dtMS;
    const sec = this.elapsedMs / 1000;
    gameState.setSeconds(Math.floor(sec));

    // Spawning (stops once the player is down; the horde stays).
    if (!this.world.player.dead) {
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
      const ptile =
        Math.floor(this.world.worldY / tm.tilePx) * tm.width + Math.floor(this.world.worldX / tm.tilePx);
      if (ptile !== this._flowPlayerTile || this._flowAgeMs > FLOW_RECOMPUTE_MS) this.computeFlow();
    }

    this.rebuildHash();

    const playerAlive = !this.world.player.dead;
    for (const e of this.list) {
      if (e.dying) continue;
      const desired = this.steeringFor(e);
      const sep = this.separation(e);
      const move = e.steer(desired, dtMS, this.elapsedMs);
      const dt = dtMS / 1000;
      const next = this.world.moveCircle(
        e.x,
        e.y,
        move.dx + sep.x * SEPARATION_PUSH * dt * 0.1,
        move.dy + sep.y * SEPARATION_PUSH * dt * 0.1,
        e.radius * 0.8 // slightly forgiving against walls so crowds don't wedge
      );
      e.moveTo(next.x, next.y, dtMS);

      // Contact damage: touching the witch bites her (her invulnerability
      // window throttles repeat hits).
      if (playerAlive) {
        const dx = e.x - this.world.worldX;
        const dy = e.y - this.world.worldY;
        const rr = e.radius + PLAYER_RADIUS;
        if (dx * dx + dy * dy <= rr * rr) {
          if (this.world.player.hurt(e.damage)) {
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
  damageCircle(x, y, r, amount, { knockback = 0, fromX = x, fromY = y } = {}) {
    let kills = 0;
    const hit = [];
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
  }

  destroy() {
    this.app.ticker.remove(this._tick);
    this.reset();
  }
}
