import { Container, Sprite } from 'pixi.js';
import { tileIndexFor } from './tileArt.js';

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
  /**
   * @param {{ tiles: import('pixi.js').Texture[] }} assets
   * @param {object} level parsed level JSON
   */
  constructor(assets, level) {
    this.level = level;
    this.tiles = assets.tiles;
    this.width = level.width;
    this.height = level.height;
    this.tilePx = level.tileSize * level.scale;

    /** @type {Uint8Array} 1 = blocked (wall or void), row-major */
    this.solid = new Uint8Array(this.width * this.height);
    this.grid = level.rows.map((row) => row.split(''));
    for (let y = 0; y < this.height; y += 1) {
      for (let x = 0; x < this.width; x += 1) {
        const ch = this.grid[y]?.[x] ?? ' ';
        if (ch !== '.') this.solid[y * this.width + x] = 1;
      }
    }

    /** @type {Map<number, import('pixi.js').Sprite>} tileIndex -> rampart rock (earth walls) */
    this._ramparts = new Map();

    this.container = new Container();
    this.buildSprites(level);
  }

  buildSprites(level) {
    const scale = level.scale;
    for (let y = 0; y < this.height; y += 1) {
      for (let x = 0; x < this.width; x += 1) {
        const index = tileIndexFor(this.grid, x, y);
        if (index < 0) continue; // void renders nothing
        const s = new Sprite(this.tiles[index]);
        s.scale.set(scale);
        s.position.set(x * this.tilePx, y * this.tilePx);
        this.container.addChild(s);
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
  spawnWorld() {
    return {
      x: (this.level.spawn.x + 0.5) * this.tilePx,
      y: (this.level.spawn.y + 0.5) * this.tilePx
    };
  }

  /** Is tile (tx, ty) walkable floor? Outside the grid counts as blocked. */
  isWalkableTile(tx, ty) {
    if (tx < 0 || ty < 0 || tx >= this.width || ty >= this.height) return false;
    const i = ty * this.width + tx;
    return this.solid[i] === 0 && !this._ramparts.has(i);
  }

  /**
   * Raise a temporary stone rampart on a floor tile (the earth seal's wall).
   * It becomes solid to movement and pathfinding until lowerWall(). Refuses
   * tiles that are already blocked or currently occupied by the witch or an
   * enemy (nothing gets entombed). Returns whether the wall went up.
   */
  raiseWall(tx, ty, { world = null, enemies = null } = {}) {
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
  lowerWall(tx, ty) {
    const i = ty * this.width + tx;
    const rock = this._ramparts.get(i);
    if (!rock) return;
    this._ramparts.delete(i);
    rock.destroy();
  }

  /** Does a circle at world (x, y) with `radius` overlap any solid tile? */
  isSolidCircle(x, y, radius) {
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
