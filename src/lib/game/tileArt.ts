// Which tileset cell renders a given level cell - shared by the game's Tilemap
// and the map editor, so the editor preview is exactly what the game draws.
// Pure data + math: no PixiJS, no DOM.

export const TILE_SOURCE_PX = 16; // tileset cell size in the source image
export const TILESET_COLS = 10;
export const TILESET_ROWS = 10;

// Tileset indices (10x10 grid, row-major).
export const FLOOR_TILES = [12, 13, 22, 23, 32, 33];
export const WALL_FACE_TILES = [1, 2, 3, 4]; // lit brick face, seen from the front
export const WALL_TOP_TILES = [6, 7, 8, 9]; // dark brick top, seen from above/behind

/** Small deterministic per-cell hash -> [0, 1). Keeps variant picks stable. */
export function cellNoise(x: number, y: number): number {
  let h = (x * 374761393 + y * 668265263) ^ 0x5bf03635;
  h = (h ^ (h >> 13)) * 1274126177;
  h = (h ^ (h >> 16)) >>> 0;
  return h / 4294967296;
}

/**
 * Tileset index for level cell (x, y) of a char grid ('#' wall, '.' floor,
 * ' ' void), or -1 when the cell renders nothing.
 */
export function tileIndexFor(grid: string[][], x: number, y: number): number {
  const ch = grid[y]?.[x] ?? ' ';
  if (ch === ' ') return -1;
  if (ch === '#') {
    const floorBelow = (grid[y + 1]?.[x] ?? ' ') === '.';
    const variants = floorBelow ? WALL_FACE_TILES : WALL_TOP_TILES;
    return variants[Math.floor(cellNoise(x, y) * variants.length)];
  }
  return FLOOR_TILES[Math.floor(cellNoise(x, y) * FLOOR_TILES.length)];
}
