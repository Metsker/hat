import { Assets, Rectangle, Texture } from 'pixi.js';
import { TILE_SOURCE_PX, TILESET_COLS, TILESET_ROWS } from './tileArt.js';
import type { EnemyAnims, EnemyKind, GameAssets } from './types.js';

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

export const ENEMY_KINDS: EnemyKind[] = ['skeleton1', 'skeleton2', 'vampire'];
const ENEMY_ANIMS = ['idle', 'move', 'death', 'hurt'];

/** Slice a horizontal strip of square frames into textures. */
function stripFrames(texture: Texture, frameSize: number): Texture[] {
  const frames: Texture[] = [];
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
function gridFrames(texture: Texture, cellSize: number, cols: number, rows: number): Texture[] {
  const cells: Texture[] = [];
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

/** Load and slice everything the game renders into ready Texture[] arrays. */
export async function loadGameAssets(): Promise<GameAssets> {
  // Base-relative so these /assets paths resolve under the Pages project
  // subpath: BASE_URL is '/hat/' in the deployed build, '/' in dev, always
  // trailing-slashed.
  const base = import.meta.env.BASE_URL;
  const manifest: Record<string, string> = {};
  for (let i = 1; i <= 4; i += 1) manifest[`player_idle_${i}`] = `${base}assets/player/idle_${i}.png`;
  for (const kind of ENEMY_KINDS) {
    for (const anim of ENEMY_ANIMS) {
      manifest[`${kind}_${anim}`] = `${base}assets/enemies/${kind}_${anim}.png`;
    }
  }
  manifest.tileset = `${base}assets/tiles/dungeon_tileset.png`;

  const loaded: Record<string, Texture> = await Assets.load(
    Object.entries(manifest).map(([alias, src]) => ({ alias, src }))
  );
  for (const tex of Object.values(loaded)) {
    tex.source.scaleMode = 'nearest'; // crisp pixels at any zoom
  }

  const enemies: Record<string, EnemyAnims> = {};
  for (const kind of ENEMY_KINDS) {
    const anims: EnemyAnims = {};
    for (const anim of ENEMY_ANIMS) {
      anims[anim] = stripFrames(loaded[`${kind}_${anim}`], ENEMY_FRAME_PX);
    }
    enemies[kind] = anims;
  }

  return {
    player: {
      idle: [1, 2, 3, 4].map((i) => loaded[`player_idle_${i}`])
    },
    enemies,
    tiles: gridFrames(loaded.tileset, TILE_SOURCE_PX, TILESET_COLS, TILESET_ROWS)
  };
}
