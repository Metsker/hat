import { Container, Sprite } from 'pixi.js';
import { tileIndexFor } from './tileArt.js';
import type { GameAssets, Level } from './types.js';
import type { Point } from '../draw/index.js';
import type { World } from './World.js';
import type { Enemies } from './Enemies.js';

const WALL_HP = 10; // spell damage a brick wall soaks before it shatters into floor
const RAMPART_HP = WALL_HP; // earth ramparts break like regular walls

interface Rampart {
  sprite: Sprite;
  blocksPlayer: boolean;
  hp: number;
  ownerCastIds: Set<number>;
  enemyPassThroughIds: Set<number>;
}

export interface RaiseWallResult {
  created: boolean;
}

interface RaiseWallOptions {
  world?: World | null;
  enemies?: Enemies | null;
  allowPlayerOverlap?: boolean;
  allowEnemyOverlap?: boolean;
  blocksPlayer?: boolean;
  ownerCastId?: number;
}

interface SolidCircleOptions {
  ignorePlayerPassableRamparts?: boolean;
  ignoreEnemyPassableRampartsForId?: number;
}

/** Lerp white -> cracked dark brick as a wall's hp fraction falls toward 0. */
function crackTint(frac: number): number {
  const k = Math.max(0, Math.min(1, 1 - frac));
  const lerp = (a: number, b: number) => Math.round(a + (b - a) * k);
  return (lerp(0xff, 0x7a) << 16) | (lerp(0xff, 0x3b) << 8) | lerp(0xff, 0x2b);
}

/**
 * Tile-grid level: renders a JSON level with the dungeon tileset and answers
 * collision/walkability queries for movement and pathfinding.
 *
 * Level format (see levels/*.json, authored by the map editor):
 *   {
 *     tileSize: 16, scale: 3,            // world tile = tileSize * scale px
 *     width, height,                     // grid size
 *     spawn: { x, y },                   // player start, tile coords
 *     rows: ["####", "#..#", ...],       // '#' wall, '.' floor, ' ' void
 *     decor: [{ t, x, y }, ...]          // non-solid tileset sprites on the floor
 *   }
 *
 * Rendering picks per-cell art deterministically (hashed from coordinates, so
 * the same level always looks the same): floors vary between brick variants,
 * and a wall cell shows its lit face when a floor lies south of it (you see
 * that wall from the front) or its dark brick top otherwise. The whole map is
 * static sprites in one container - it batches into a few draw calls and is
 * never re-recorded.
 */

export class Tilemap {
  level: Level;
  tiles: GameAssets['tiles'];
  width: number;
  height: number;
  tilePx: number;
  /** 1 = blocked (wall or void), row-major. */
  solid: Uint8Array;
  /** The char grid as rows of single-char strings. */
  grid: string[][];
  /** tileIndex -> rampart rock (earth walls). */
  private _ramparts: Map<number, Rampart>;
  /** tileIndex -> brick wall sprite (for damage tint + removal). */
  private _wallSprites: Map<number, Sprite>;
  /** tileIndex -> remaining wall hp (absent = full). */
  private _wallHp: Map<number, number>;
  /** Player-built barricade tiles (waves maze): solid to the horde, passable to the witch. */
  private _barricades: Set<number>;
  container: Container;

  /**
   * @param assets sliced tileset cells
   * @param level  parsed level JSON
   */
  constructor(assets: Pick<GameAssets, 'tiles'>, level: Level) {
    this.level = level;
    this.tiles = assets.tiles;
    this.width = level.width;
    this.height = level.height;
    this.tilePx = level.tileSize * level.scale;

    this.solid = new Uint8Array(this.width * this.height);
    this.grid = level.rows.map((row) => row.split(''));
    for (let y = 0; y < this.height; y += 1) {
      for (let x = 0; x < this.width; x += 1) {
        const ch = this.grid[y]?.[x] ?? ' ';
        if (ch !== '.') this.solid[y * this.width + x] = 1;
      }
    }

    this._ramparts = new Map();
    this._wallSprites = new Map();
    this._wallHp = new Map();
    this._barricades = new Set();

    this.container = new Container();
    this.buildSprites(level);
  }

  buildSprites(level: Level) {
    const scale = level.scale;
    for (let y = 0; y < this.height; y += 1) {
      for (let x = 0; x < this.width; x += 1) {
        const index = tileIndexFor(this.grid, x, y);
        if (index < 0) continue; // void renders nothing
        const s = new Sprite(this.tiles[index]);
        s.scale.set(scale);
        s.position.set(x * this.tilePx, y * this.tilePx);
        this.container.addChild(s);
        if (this.grid[y][x] === '#') this._wallSprites.set(y * this.width + x, s);
      }
    }
    for (const d of level.decor ?? []) {
      const s = new Sprite(this.tiles[d.t]);
      s.scale.set(scale);
      s.position.set(d.x * this.tilePx, d.y * this.tilePx);
      this.container.addChild(s);
    }
  }

  /** Player spawn point in world pixels (tile centre). */
  spawnWorld(): Point {
    return {
      x: (this.level.spawn.x + 0.5) * this.tilePx,
      y: (this.level.spawn.y + 0.5) * this.tilePx
    };
  }

  /** Is tile (tx, ty) walkable floor? Outside the grid counts as blocked. */
  isWalkableTile(tx: number, ty: number): boolean {
    if (tx < 0 || ty < 0 || tx >= this.width || ty >= this.height) return false;
    const i = ty * this.width + tx;
    return this.solid[i] === 0 && !this._ramparts.has(i) && !this._barricades.has(i);
  }

  /** Does tile (tx, ty) currently hold an earth rampart? */
  hasRampart(tx: number, ty: number): boolean {
    if (tx < 0 || ty < 0 || tx >= this.width || ty >= this.height) return false;
    return this._ramparts.has(ty * this.width + tx);
  }

  /** Can the enemy flow field seed from this tile even if a self-cast rampart occupies it? */
  isFlowSeedTile(tx: number, ty: number): boolean {
    if (tx < 0 || ty < 0 || tx >= this.width || ty >= this.height) return false;
    const i = ty * this.width + tx;
    return this.solid[i] === 0 && !this._ramparts.get(i)?.blocksPlayer;
  }

  /**
   * Spend spell damage on every breakable brick wall ('#') or earth rampart
   * whose tile overlaps the circle. Each soaks HP, darkening as it cracks.
   * Bricks turn to open floor; ramparts crumble away. Void is left alone.
   * Returns the world-centre points of the tiles that broke, so the caller can
   * spawn debris there.
   */
  damageWallsInCircle(x: number, y: number, radius: number, amount: number): Point[] {
    const t = this.tilePx;
    const tx0 = Math.floor((x - radius) / t);
    const tx1 = Math.floor((x + radius) / t);
    const ty0 = Math.floor((y - radius) / t);
    const ty1 = Math.floor((y + radius) / t);
    const broken: Point[] = [];
    for (let ty = ty0; ty <= ty1; ty += 1) {
      for (let tx = tx0; tx <= tx1; tx += 1) {
        if (tx < 0 || ty < 0 || tx >= this.width || ty >= this.height) continue;
        // Circle vs tile AABB: nearest point of the cell to the circle centre.
        const nx = Math.max(tx * t, Math.min(x, (tx + 1) * t));
        const ny = Math.max(ty * t, Math.min(y, (ty + 1) * t));
        const dx = x - nx;
        const dy = y - ny;
        if (dx * dx + dy * dy > radius * radius) continue;
        if (this.damageRampartTile(tx, ty, amount) || this.damageWallTile(tx, ty, amount)) {
          broken.push({ x: (tx + 0.5) * t, y: (ty + 0.5) * t });
        }
      }
    }
    return broken;
  }

  /** Wear down one earth rampart tile. Returns true if it crumbled. */
  damageRampartTile(tx: number, ty: number, amount: number): boolean {
    const i = ty * this.width + tx;
    const rampart = this._ramparts.get(i);
    if (!rampart) return false;
    rampart.hp -= amount;
    if (rampart.hp <= 0) {
      this.removeRampart(i);
      return true;
    }
    rampart.sprite.tint = crackTint(rampart.hp / RAMPART_HP);
    return false;
  }

  /** Wear down one brick wall tile; break it at zero hp. Returns true if it broke. */
  damageWallTile(tx: number, ty: number, amount: number): boolean {
    const i = ty * this.width + tx;
    if (this.grid[ty][tx] !== '#' || this.solid[i] === 0) return false;
    const hp = (this._wallHp.get(i) ?? WALL_HP) - amount;
    if (hp <= 0) {
      this.breakWall(tx, ty);
      return true;
    }
    this._wallHp.set(i, hp);
    const spr = this._wallSprites.get(i);
    if (spr) spr.tint = crackTint(hp / WALL_HP); // white -> dim brick as it cracks
    return false;
  }

  /** Turn a wall tile into open floor: clear collision, swap art, relight the wall above. */
  breakWall(tx: number, ty: number) {
    const i = ty * this.width + tx;
    this.solid[i] = 0;
    this.grid[ty][tx] = '.';
    this._wallHp.delete(i);
    const wall = this._wallSprites.get(i);
    if (wall) {
      wall.destroy();
      this._wallSprites.delete(i);
    }
    // Drop a floor tile so the breach reads as walkable ground, not void.
    const floorIndex = tileIndexFor(this.grid, tx, ty); // grid is '.' now -> floor art
    if (floorIndex >= 0) {
      const f = new Sprite(this.tiles[floorIndex]);
      f.scale.set(this.level.scale);
      f.position.set(tx * this.tilePx, ty * this.tilePx);
      this.container.addChildAt(f, 0); // under the standing wall faces
    }
    // The wall just north now fronts open floor: relight its dark top as a face.
    this.refreshWallArt(tx, ty - 1);
  }

  /** Re-pick a wall tile's art after a neighbour changed (dark top <-> lit face). */
  refreshWallArt(tx: number, ty: number) {
    if (tx < 0 || ty < 0 || tx >= this.width || ty >= this.height) return;
    const spr = this._wallSprites.get(ty * this.width + tx);
    if (!spr) return;
    const index = tileIndexFor(this.grid, tx, ty);
    if (index >= 0) spr.texture = this.tiles[index];
  }

  /**
   * Raise a temporary stone rampart on a floor tile (the earth seal's wall).
   * It becomes solid to movement and pathfinding until lowerWall(). Refuses
   * tiles that are blocked or currently occupied by the witch or an enemy
   * (unless self-cast explicitly allows the witch overlap). Returns whether the
   * wall was newly created or an existing rampart took another cast owner.
   */
  raiseWall(
    tx: number,
    ty: number,
    {
      world = null,
      enemies = null,
      allowPlayerOverlap = false,
      allowEnemyOverlap = false,
      blocksPlayer = true,
      ownerCastId
    }: RaiseWallOptions = {}
  ): RaiseWallResult | null {
    if (tx < 0 || ty < 0 || tx >= this.width || ty >= this.height) return null;
    const i = ty * this.width + tx;
    const existing = this._ramparts.get(i);
    if (existing) {
      existing.blocksPlayer = existing.blocksPlayer && blocksPlayer;
      if (ownerCastId !== undefined) existing.ownerCastIds.add(ownerCastId);
      if (allowEnemyOverlap && enemies) {
        for (const id of this.overlappingEnemyIds(tx, ty, enemies)) existing.enemyPassThroughIds.add(id);
      }
      return { created: false };
    }
    if (this.solid[i] !== 0) return null;
    const cx = (tx + 0.5) * this.tilePx;
    const cy = (ty + 0.5) * this.tilePx;
    const clearance = this.tilePx / 2 + 14;
    if (
      !allowPlayerOverlap &&
      world &&
      Math.abs(world.worldX - cx) < clearance &&
      Math.abs(world.worldY - cy) < clearance
    ) {
      return null;
    }
    const enemyPassThroughIds = enemies ? this.overlappingEnemyIds(tx, ty, enemies) : [];
    if (!allowEnemyOverlap && enemyPassThroughIds.length) return null;
    const rock = new Sprite(this.tiles[49]); // the stacked-rocks tile
    rock.scale.set(this.level.scale);
    rock.position.set(tx * this.tilePx, ty * this.tilePx);
    this.container.addChild(rock);
    const ownerCastIds = new Set<number>();
    if (ownerCastId !== undefined) ownerCastIds.add(ownerCastId);
    this._ramparts.set(i, {
      sprite: rock,
      blocksPlayer,
      hp: RAMPART_HP,
      ownerCastIds,
      enemyPassThroughIds: new Set(enemyPassThroughIds)
    });
    return { created: true };
  }

  /** Crumble a rampart raised by raiseWall. */
  lowerWall(tx: number, ty: number) {
    this.removeRampart(ty * this.width + tx);
  }

  /** Crumble every rampart owned only by a completed cast; shared ramparts survive until every owner completes. */
  lowerRampartsForOwner(ownerCastId: number) {
    const toRemove: number[] = [];
    for (const [i, rampart] of this._ramparts) {
      if (!rampart.ownerCastIds.delete(ownerCastId)) continue;
      if (rampart.ownerCastIds.size === 0) toRemove.push(i);
    }
    for (const i of toRemove) this.removeRampart(i);
  }

  /**
   * Self-cast ramparts start player-passable so the witch is not entombed. Once
   * her collision circle fully clears a rampart tile, that tile becomes solid to
   * her too.
   */
  armPlayerPassableRampartsClearOf(x: number, y: number, radius: number) {
    for (const [i, rampart] of this._ramparts) {
      if (rampart.blocksPlayer) continue;
      const tx = i % this.width;
      const ty = (i / this.width) | 0;
      if (!this.circleOverlapsTile(x, y, radius, tx, ty)) {
        rampart.blocksPlayer = true;
      }
    }
  }

  /**
   * Enemies that were inside a newly raised rampart can pass through that one
   * tile until their collision circle leaves it; after that it is a normal wall
   * for them too.
   */
  armEnemyPassableRampartsClearOf(enemyId: number, x: number, y: number, radius: number) {
    for (const [i, rampart] of this._ramparts) {
      if (!rampart.enemyPassThroughIds.has(enemyId)) continue;
      const tx = i % this.width;
      const ty = (i / this.width) | 0;
      if (!this.circleOverlapsTile(x, y, radius, tx, ty)) {
        rampart.enemyPassThroughIds.delete(enemyId);
      }
    }
  }

  private removeRampart(i: number) {
    const rampart = this._ramparts.get(i);
    if (!rampart) return;
    this._ramparts.delete(i);
    rampart.sprite.destroy();
  }

  private circleOverlapsTile(x: number, y: number, radius: number, tx: number, ty: number): boolean {
    const t = this.tilePx;
    const nx = Math.max(tx * t, Math.min(x, (tx + 1) * t));
    const ny = Math.max(ty * t, Math.min(y, (ty + 1) * t));
    const dx = x - nx;
    const dy = y - ny;
    return dx * dx + dy * dy < radius * radius;
  }

  isSolidTile(
    tx: number,
    ty: number,
    { ignorePlayerPassableRamparts = false, ignoreEnemyPassableRampartsForId }: SolidCircleOptions = {}
  ): boolean {
    if (tx < 0 || ty < 0 || tx >= this.width || ty >= this.height) return true;
    const i = ty * this.width + tx;
    if (this.solid[i] !== 0) return true;
    // Barricades stop the horde but let the witch walk her own maze (she sets
    // ignorePlayerPassableRamparts; enemies don't), so she is never entombed.
    if (this._barricades.has(i)) return !ignorePlayerPassableRamparts;
    const rampart = this._ramparts.get(i);
    if (!rampart) return false;
    if (ignorePlayerPassableRamparts && !rampart.blocksPlayer) return false;
    if (
      ignoreEnemyPassableRampartsForId !== undefined &&
      rampart.enemyPassThroughIds.has(ignoreEnemyPassableRampartsForId)
    ) {
      return false;
    }
    return true;
  }

  private overlappingEnemyIds(tx: number, ty: number, enemies: Enemies): number[] {
    const ids: number[] = [];
    const cx = (tx + 0.5) * this.tilePx;
    const cy = (ty + 0.5) * this.tilePx;
    const clearance = (Math.SQRT2 * this.tilePx) / 2;
    enemies.queryCircle(cx, cy, clearance, (enemy) => {
      if (this.circleOverlapsTile(enemy.x, enemy.y, enemy.radius, tx, ty)) ids.push(enemy.id);
    });
    return ids;
  }

  /** Does a circle at world (x, y) with `radius` overlap any solid tile? */
  isSolidCircle(x: number, y: number, radius: number, options: SolidCircleOptions = {}): boolean {
    const t = this.tilePx;
    const tx0 = Math.floor((x - radius) / t);
    const tx1 = Math.floor((x + radius) / t);
    const ty0 = Math.floor((y - radius) / t);
    const ty1 = Math.floor((y + radius) / t);
    for (let ty = ty0; ty <= ty1; ty += 1) {
      for (let tx = tx0; tx <= tx1; tx += 1) {
        if (!this.isSolidTile(tx, ty, options)) continue;
        if (this.circleOverlapsTile(x, y, radius, tx, ty)) return true;
      }
    }
    return false;
  }

  // --- barricades (waves maze) -----------------------------------------------

  /** Mark a floor tile as a player barricade (solid to the horde). Returns success. */
  addBarricade(tx: number, ty: number): boolean {
    if (tx < 0 || ty < 0 || tx >= this.width || ty >= this.height) return false;
    const i = ty * this.width + tx;
    if (this.solid[i] !== 0) return false; // only on open floor (not walls/void)
    if (this._ramparts.has(i) || this._barricades.has(i)) return false;
    this._barricades.add(i);
    return true;
  }

  /** Remove a barricade tile. Returns whether one was there. */
  removeBarricade(tx: number, ty: number): boolean {
    return this._barricades.delete(ty * this.width + tx);
  }

  hasBarricade(tx: number, ty: number): boolean {
    if (tx < 0 || ty < 0 || tx >= this.width || ty >= this.height) return false;
    return this._barricades.has(ty * this.width + tx);
  }

  barricadeCount(): number {
    return this._barricades.size;
  }

  /** Row-major indices of every barricade tile (for the brush to render). */
  barricadeTiles(): number[] {
    return [...this._barricades];
  }

  clearBarricades() {
    this._barricades.clear();
  }

  /**
   * BFS over walkable tiles (8-way, no corner cutting - matching the enemy flow
   * field) from `from`; returns whether every tile in `targets` is reachable.
   * Used to forbid a barricade that would seal the rift off from a live gate.
   */
  allReachableFrom(from: { tx: number; ty: number }, targets: { tx: number; ty: number }[]): boolean {
    if (!this.isWalkableTile(from.tx, from.ty)) return false;
    const targetIdx = new Set<number>();
    for (const t of targets) {
      if (t.tx < 0 || t.ty < 0 || t.tx >= this.width || t.ty >= this.height) return false;
      targetIdx.add(t.ty * this.width + t.tx);
    }
    if (targetIdx.size === 0) return true;
    const W = this.width;
    const seen = new Uint8Array(W * this.height);
    const queue: number[] = [];
    const start = from.ty * W + from.tx;
    seen[start] = 1;
    queue.push(start);
    let found = targetIdx.has(start) ? 1 : 0;
    if (found >= targetIdx.size) return true;
    for (let h = 0; h < queue.length; h += 1) {
      const cur = queue[h];
      const cx = cur % W;
      const cy = (cur / W) | 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          if (!dx && !dy) continue;
          const nx = cx + dx;
          const ny = cy + dy;
          if (!this.isWalkableTile(nx, ny)) continue;
          if (dx && dy && (!this.isWalkableTile(cx + dx, cy) || !this.isWalkableTile(cx, cy + dy))) continue;
          const ni = ny * W + nx;
          if (seen[ni]) continue;
          seen[ni] = 1;
          if (targetIdx.has(ni)) {
            found += 1;
            if (found >= targetIdx.size) return true;
          }
          queue.push(ni);
        }
      }
    }
    return found >= targetIdx.size;
  }

  destroy() {
    this.container.destroy({ children: true });
  }
}
