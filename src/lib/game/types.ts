// Shared runtime types for the game layer (src/lib/game/). These pin the shapes
// that cross module boundaries here - the loaded art, the cast-unit seam between
// Brush and SpellSystem, the per-kind enemy tuning, and the gamemode wiring.
//
// Domain types that already live in the engine-agnostic drawing core
// (src/lib/draw/types.ts) are reused, not redefined: import `Point`, `Element`,
// `SpellIR`, ... from '../draw/index.js' instead of duplicating them.

import type { Texture } from 'pixi.js';
import type { Element, GlyphAST, Point, SpellIR } from '../draw/index.js';
import type { Enemy } from './Enemy.js';
import type { Waves } from './Waves.js';

// --- Loaded art -------------------------------------------------------------

/** Per-enemy-kind animation strips: anim name -> frame textures. */
export type EnemyAnims = Record<string, Texture[]>;

/**
 * Everything the game renders, loaded and sliced once by loadGameAssets():
 * the player's idle frames, every enemy kind's animation strips, and the
 * row-major tileset cells (index = row * TILESET_COLS + col).
 */
export interface GameAssets {
  player: { idle: Texture[] };
  enemies: Record<string, EnemyAnims>;
  tiles: Texture[];
}

// --- Levels -----------------------------------------------------------------

/** A non-solid decorative tileset sprite placed on the floor (tile coords). */
export interface Decor {
  t: number;
  x: number;
  y: number;
}

/**
 * A tile-grid level (levels/*.json, authored by the map editor). A world tile is
 * `tileSize * scale` px; `rows` is the char grid ('#' wall, '.' floor, ' ' void).
 */
export interface Level {
  name?: string;
  tileSize: number;
  scale: number;
  width: number;
  height: number;
  spawn: Point;
  rows: string[];
  decor?: Decor[];
}

// --- The cast-unit seam (Brush.fireNode -> castHandler) ---------------------

/**
 * One fired barrage unit: the contract between Brush (which emits one per wrap
 * node) and the cast handler (the standalone FX, or the game's SpellSystem).
 * All coordinates are in the cast-FX / world-local frame (node (0,0) at the
 * world origin).
 */
export interface CastUnit {
  /** True when the spell was aimed (a projectile/beam); false fires in-area. */
  directed: boolean;
  /** The sigil - where a projectile launches from. */
  origin: Point;
  /** The wrap node this unit consumed (its spot in the cast-FX frame). */
  at: Point;
  /** Undirected blast spot: the sigil centre - damage emanates from the sigil, not the wrap. */
  inside: Point;
  /** Unit aim vector (zero-ish when undirected). */
  aim: Point;
  /** The compiled spell driving this barrage. */
  ir: SpellIR;
  /** The sigil's element (defaults to 'fire' when absent on the IR). */
  element: Element;
  /** Element tint for the FX. */
  color: number;
  /** Projectile/blast radius at this unit's effect scale. */
  radius: number;
  /** Projectile travel distance. */
  distance: number;
  /** Projectile speed (px per ms). */
  speed: number;
}

/** Brush's castHandler seam: every fired unit is routed through this. */
export type CastHandler = (unit: CastUnit) => void;

/**
 * What a recognized (or cleared) composition publishes back to the app/UI via
 * Brush's `onSpell` callback: the recognized glyph, its compiled IR, and whether
 * this update was a cast. null fields mean "cleared / nothing recognized".
 */
export interface SpellResult {
  ast: GlyphAST | null;
  ir: SpellIR | null;
  cast: boolean;
}

// --- Enemy tuning -----------------------------------------------------------

/** The playable enemy kinds. */
export type EnemyKind = 'skeleton1' | 'skeleton2' | 'vampire';

/**
 * Per-kind tuning. Frames are 32x32 with the body in the middle; `radius` is the
 * world-px collision circle, `scale` the sprite blow-up (player is 48px).
 */
export interface EnemyType {
  hp: number;
  speed: number;
  damage: number;
  radius: number;
  scale: number;
  moveFps: number;
  deathFps: number;
}

// --- Gamemode wiring (modes.ts / modeSetup.ts) ------------------------------

/** A playable gamemode's identity/metadata (the shared catalogue in modes.ts). */
export interface Gamemode {
  id: string;
  title: string;
  accent: string;
  glyph: string;
  desc: string;
}

/**
 * The controller setupMode() returns for the run's lifetime:
 *  - destroy(): tear down anything the mode created (on unmount)
 *  - reset():   re-arm the mode for a restart (from the game-over retry)
 *  - dummy?:    the practice dummy, when a mode spawns one (dev handle)
 *  - director?: the Waves director, when a mode runs one (dev handle)
 */
export interface ModeController {
  destroy(): void;
  reset(): void;
  dummy?: Enemy;
  director?: Waves;
}
