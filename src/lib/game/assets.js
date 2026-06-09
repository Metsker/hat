import { Assets, Rectangle, Texture } from 'pixi.js';
import { TILE_SOURCE_PX, TILESET_COLS, TILESET_ROWS } from './tileArt.js';

/**
 * Runtime art loading + slicing. Sources are clean-named copies (in
 * public/assets) of the raw packs in ./assets:
 *
 * - player/idle_*.png        16x16 frames (Dungeon pack priest, our witch)
 * - enemies/<kind>_<anim>.png 32x32-frame horizontal strips (Enemy Animations Set)
 * - tiles/dungeon_tileset.png 10x10 grid of 16x16 dungeon tiles
 *
 * Everything is pixel art: every loaded texture is forced to nearest-neighbour
 * sampling, and strips/grids are sliced into frame textures here, once, so the
 * rest of the game only ever touches ready Texture[] arrays.
 */

export { TILE_SOURCE_PX, TILESET_COLS, TILESET_ROWS } from './tileArt.js';

const ENEMY_FRAME_PX = 32;

export const ENEMY_KINDS = ['skeleton1', 'skeleton2', 'vampire'];
const ENEMY_ANIMS = ['idle', 'move', 'death', 'hurt'];

/** Slice a horizontal strip of square frames into textures. */
function stripFrames(texture, frameSize) {
  const frames = [];
  const count = Math.floor(texture.width / frameSize);
  for (let i = 0; i < count; i += 1) {
    frames.push(
      new Texture({
        source: texture.source,
        frame: new Rectangle(i * frameSize, 0, frameSize, texture.height)
      })
    );
  }
  return frames;
}

/** Slice a grid sheet into row-major cell textures. */
function gridFrames(texture, cellSize, cols, rows) {
  const cells = [];
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      cells.push(
        new Texture({
          source: texture.source,
          frame: new Rectangle(c * cellSize, r * cellSize, cellSize, cellSize)
        })
      );
    }
  }
  return cells;
}

/**
 * Load and slice everything the game renders.
 *
 * @returns {Promise<{
 *   player: { idle: Texture[] },
 *   enemies: Record<string, Record<string, Texture[]>>,
 *   tiles: Texture[],  // row-major tileset cells; index = row * TILESET_COLS + col
 * }>}
 */
export async function loadGameAssets() {
  const manifest = {};
  for (let i = 1; i <= 4; i += 1) manifest[`player_idle_${i}`] = `/assets/player/idle_${i}.png`;
  for (const kind of ENEMY_KINDS) {
    for (const anim of ENEMY_ANIMS) {
      manifest[`${kind}_${anim}`] = `/assets/enemies/${kind}_${anim}.png`;
    }
  }
  manifest.tileset = '/assets/tiles/dungeon_tileset.png';

  const loaded = await Assets.load(Object.entries(manifest).map(([alias, src]) => ({ alias, src })));
  for (const tex of Object.values(loaded)) {
    tex.source.scaleMode = 'nearest'; // crisp pixels at any zoom
  }

  const enemies = {};
  for (const kind of ENEMY_KINDS) {
    enemies[kind] = {};
    for (const anim of ENEMY_ANIMS) {
      enemies[kind][anim] = stripFrames(loaded[`${kind}_${anim}`], ENEMY_FRAME_PX);
    }
  }

  return {
    player: {
      idle: [1, 2, 3, 4].map((i) => loaded[`player_idle_${i}`])
    },
    enemies,
    tiles: gridFrames(loaded.tileset, TILE_SOURCE_PX, TILESET_COLS, TILESET_ROWS)
  };
}
