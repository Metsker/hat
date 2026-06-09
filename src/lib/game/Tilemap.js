import { Container, Sprite } from 'pixi.js';
import { TILESET_COLS } from './assets.js';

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

// Tileset indices (10x10 grid, row-major - see docs in the map editor).
const FLOOR_TILES = [12, 13, 22, 23, 32, 33];
const WALL_FACE_TILES = [1, 2, 3, 4];
const WALL_TOP_TILES = [6, 7, 8, 9];

/** Small deterministic per-cell hash -> [0, 1). */
function cellNoise(x, y) {
  let h = (x * 374761393 + y * 668265263) ^ 0x5bf03635;
  h = (h ^ (h >> 13)) * 1274126177;
  h = (h ^ (h >> 16)) >>> 0;
  return h / 4294967296;
}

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

    this.container = new Container();
    this.buildSprites(level);
  }

  buildSprites(level) {
    const scale = level.scale;
    for (let y = 0; y < this.height; y += 1) {
      for (let x = 0; x < this.width; x += 1) {
        const ch = this.grid[y]?.[x] ?? ' ';
        if (ch === ' ') continue; // void renders nothing
        let index;
        if (ch === '#') {
          const floorBelow = (this.grid[y + 1]?.[x] ?? ' ') === '.';
          const variants = floorBelow ? WALL_FACE_TILES : WALL_TOP_TILES;
          index = variants[Math.floor(cellNoise(x, y) * variants.length)];
        } else {
          index = FLOOR_TILES[Math.floor(cellNoise(x, y) * FLOOR_TILES.length)];
        }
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
    return this.solid[ty * this.width + tx] === 0;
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
