import { Container, Sprite } from 'pixi.js';
import { tileIndexFor } from './tileArt.js';
import type { GameAssets, Level } from './types.js';
import type { Point } from '../draw/index.js';
import type { World } from './World.js';
import type { Enemies } from './Enemies.js';

const WALL_HP = 10; // spell damage a brick wall soaks before it shatters into floor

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
  private _ramparts: Map<number, Sprite>;
  /** tileIndex -> brick wall sprite (for damage tint + removal). */
  private _wallSprites: Map<number, Sprite>;
  /** tileIndex -> remaining wall hp (absent = full). */
  private _wallHp: Map<number, number>;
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
    return this.solid[i] === 0 && !this._ramparts.has(i);
  }

  /**
   * Spend spell damage on every breakable brick wall ('#') whose tile overlaps
   * the circle. Each wall soaks WALL_HP, darkening as it cracks; at zero it
   * turns to open floor (walkable, repathable). Void and earth ramparts are
   * left alone. Returns the world-centre points of the tiles that shattered, so
   * the caller can spawn debris there.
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
        if (this.grid[ty][tx] !== '#') continue; // only brick walls break
        // Circle vs tile AABB: nearest point of the cell to the circle centre.
        const nx = Math.max(tx * t, Math.min(x, (tx + 1) * t));
        const ny = Math.max(ty * t, Math.min(y, (ty + 1) * t));
        const dx = x - nx;
        const dy = y - ny;
        if (dx * dx + dy * dy > radius * radius) continue;
        if (this.damageWallTile(tx, ty, amount)) broken.push({ x: (tx + 0.5) * t, y: (ty + 0.5) * t });
      }
    }
    return broken;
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
   * tiles that are already blocked or currently occupied by the witch or an
   * enemy (nothing gets entombed). Returns whether the wall went up.
   */
  raiseWall(
    tx: number,
    ty: number,
    { world = null, enemies = null }: { world?: World | null; enemies?: Enemies | null } = {}
  ): boolean {
    if (!this.isWalkableTile(tx, ty)) return false;
    const cx = (tx + 0.5) * this.tilePx;
    const cy = (ty + 0.5) * this.tilePx;
    const clearance = this.tilePx / 2 + 14;
    if (world && Math.abs(world.worldX - cx) < clearance && Math.abs(world.worldY - cy) < clearance) {
      return false;
    }
    if (enemies) {
      let occupied = false;
      enemies.queryCircle(cx, cy, clearance, () => {
        occupied = true;
      });
      if (occupied) return false;
    }
    const rock = new Sprite(this.tiles[49]); // the stacked-rocks tile
    rock.scale.set(this.level.scale);
    rock.position.set(tx * this.tilePx, ty * this.tilePx);
    this.container.addChild(rock);
    this._ramparts.set(ty * this.width + tx, rock);
    return true;
  }

  /** Crumble a rampart raised by raiseWall. */
  lowerWall(tx: number, ty: number) {
    const i = ty * this.width + tx;
    const rock = this._ramparts.get(i);
    if (!rock) return;
    this._ramparts.delete(i);
    rock.destroy();
  }

  /** Does a circle at world (x, y) with `radius` overlap any solid tile? */
  isSolidCircle(x: number, y: number, radius: number): boolean {
    const t = this.tilePx;
    const tx0 = Math.floor((x - radius) / t);
    const tx1 = Math.floor((x + radius) / t);
    const ty0 = Math.floor((y - radius) / t);
    const ty1 = Math.floor((y + radius) / t);
    for (let ty = ty0; ty <= ty1; ty += 1) {
      for (let tx = tx0; tx <= tx1; tx += 1) {
        if (this.isWalkableTile(tx, ty)) continue;
        // Nearest point of the tile AABB to the circle centre.
        const nx = Math.max(tx * t, Math.min(x, (tx + 1) * t));
        const ny = Math.max(ty * t, Math.min(y, (ty + 1) * t));
        const dx = x - nx;
        const dy = y - ny;
        if (dx * dx + dy * dy < radius * radius) return true;
      }
    }
    return false;
  }

  destroy() {
    this.container.destroy({ children: true });
  }
}
