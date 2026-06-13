import { Application, Container, Ticker } from 'pixi.js';
import type { Texture } from 'pixi.js';
import { Player, PLAYER_RADIUS } from './Player.js';
import { bakeLightTexture, LayeredLight } from './light.js';
import type { Tilemap } from './Tilemap.js';
import type { GameAssets } from './types.js';
import type { Point } from '../draw/index.js';

/**
 * The PixiJS-rendered game world: layered scene + the witch (player) + a
 * follow-camera.
 *
 * The witch is kept centred on screen; the camera scrolls the world under her.
 * She moves with WASD / arrow keys. Everything that lives in the world scrolls
 * together - the casting lattice (Brush) anchors to this same camera offset so
 * its nodes live in world space too.
 *
 * The scroll is split into two stacked containers that share one offset:
 * `camera` (the back: ground) and `cameraFront` (entities + overlay). The split
 * leaves a gap on the stage between them for the Brush's screen-space ink layer,
 * so the casting nodes and lines render below the actors but above the floor.
 *
 * Layers (back to front): ground (tilemap) | [Brush ink] | player light (the
 * witch's carried glow, under the actors) | entities (y-sorted sprites: player,
 * enemies) | overlay (gameplay zone/effect visuals above actors).
 */

const MOVE_SPEED = 560; // world pixels per second

// Mouse-wheel camera zoom. The camera containers scale around screen centre; the
// Brush bakes this same factor into its lattice so the casting grid stays locked
// to the tiles at any zoom. The default (1) is the closest view - the wheel only
// zooms OUT to take in more of the arena, never closer than default.
const ZOOM_MIN = 0.5;
const ZOOM_MAX = 1; // default = closest; no zooming in past it
const ZOOM_STEP = 1.12; // multiplier per wheel notch

// Ambient lighting. The dungeon floor/walls are dimmed so the glowing cast lines
// and the additive projectile/blast FX read as the only real light sources - a
// dark level lit by magic. These are *container tints*: they multiply down onto
// every child sprite for free (no overlay quad, no render target) and compose
// with the per-wall damage tint. The gameplay FX live in `overlay`, which is
// left untinted, so projectiles glow over the dark floor at full strength.
//
// Actors are only mildly dimmed so a horde stays readable. Raise these toward
// 0xffffff for a brighter level, lower them toward 0x000000 for a darker one.
const AMBIENT_GROUND = 0x845e80; // floor + walls multiplied to ~39%, faint blue-violet
const AMBIENT_ACTORS = 0xccc8da; // player + enemies dimmed just slightly (~81%)

// The witch carries a soft light so she's never standing in total black. It's a
// LayeredLight (see light.ts): several additive copies of one baked radial
// texture stacked into a bright core + soft halo - the same layered look as the
// cast-node bloom. It sits just under the actors (lighting the floor around her
// without washing out the sprites), re-centred on her each frame with a gentle
// candle flicker. Additive, no filter/render target - negligible cost.
const PLAYER_LIGHT_COLOR = 0xffd2a0; // warm candle amber
const PLAYER_LIGHT_RADIUS = 200; // px; radius of the lit pool (~4 tiles)
const PLAYER_LIGHT_INTENSITY = 0.7; // overall brightness (container alpha) - the main lever
const PLAYER_LIGHT_FLICKER = 0.05; // flicker depth as a fraction of intensity (subtle; 0 = steady)

// Fire-lit floor decor throws the same layered glow as the witch's lantern, so
// torches and candles actually push back the dark instead of being dim props.
// Torches throw a wide, restless light; candles a small, gentle one. Keyed by
// the *lit* dungeon-tileset indices - the unlit holders (92/94/96) stay dark.
interface DecorLightSpec {
  color: number;
  radius: number;
  intensity: number;
  flicker: number;
  /** Flame position within the tile cell, as fractions (0..1) from the top-left. */
  fx: number;
  fy: number;
}
const TORCH_LIGHT = { color: 0xffae5c, radius: 175, intensity: 0.85, flicker: 0.14 } as const;
const CANDLE_LIGHT = { color: 0xffd2a0, radius: 115, intensity: 0.5, flicker: 0.09 } as const;
// The flame is rarely at the tile centre - tile 91's sits in the left third, the
// candles' near the top - so each light is offset to its flame (fx/fy measured
// from the tileset art) instead of a single shared bias.
const DECOR_LIGHTS = new Map<number, DecorLightSpec>([
  [90, { ...TORCH_LIGHT, fx: 0.5, fy: 0.47 }],
  [91, { ...TORCH_LIGHT, fx: 0.17, fy: 0.45 }],
  [93, { ...CANDLE_LIGHT, fx: 0.52, fy: 0.26 }],
  [95, { ...CANDLE_LIGHT, fx: 0.52, fy: 0.37 }]
]);

interface MoveCircleOptions {
  ignorePlayerPassableRamparts?: boolean;
  ignoreEnemyPassableRampartsForId?: number;
}

export class World {
  app: Application;
  assets: GameAssets;
  worldX: number;
  worldY: number;
  facing: number;
  moving: boolean;
  zoom: number; // camera scale (mouse wheel); 1 = unzoomed
  camera: Container;
  cameraFront: Container;
  ground: Container;
  entities: Container;
  overlay: Container;
  lights: Container;
  tilemap: Tilemap | null;
  player: Player;
  playerLight: LayeredLight;
  decorLights: LayeredLight[];
  keys: { up: boolean; down: boolean; left: boolean; right: boolean };
  private _lightTexture: Texture;
  private _onKeyDown: (e: KeyboardEvent) => void;
  private _onKeyUp: (e: KeyboardEvent) => void;
  private _onWheel: (e: WheelEvent) => void;
  private _tick: (ticker: Ticker) => void;
  private _resize: () => void;

  constructor(app: Application, { assets }: { assets: GameAssets }) {
    this.app = app;
    this.assets = assets;

    // The player's position in world space (the camera follows this).
    this.worldX = 0;
    this.worldY = 0;
    this.facing = 0;
    this.moving = false;
    this.zoom = 1;

    // Two scrolling containers sharing one camera offset. The back holds the
    // ground; the front holds the actors and their effects. Brush slots its
    // ink layer onto the stage between them (back at index 0, front pushed up),
    // so the casting nodes/lines sit under the actors and over the floor.
    this.camera = new Container(); // back: tilemap floor + walls
    this.cameraFront = new Container(); // front: actors + their effect visuals
    app.stage.addChild(this.camera, this.cameraFront);

    this.ground = new Container(); // tilemap floor + walls
    this.ground.tint = AMBIENT_GROUND; // dim the level; magic lights it back up
    this.entities = new Container(); // actors, y-sorted so south overlaps north
    this.entities.sortableChildren = true;
    this.entities.tint = AMBIENT_ACTORS; // actors sit slightly in shadow, still readable
    this.overlay = new Container(); // zone/effect gameplay visuals above actors
    this.camera.addChild(this.ground);
    this.cameraFront.addChild(this.entities, this.overlay);

    // All lights live in one additive container at the back of cameraFront, so
    // they brighten the dark floor but render behind the actors (no sprite
    // washout). Every light shares this baked radial texture (we own it; freed
    // in destroy()). The witch's carried lantern is the first light in.
    this._lightTexture = bakeLightTexture(app.renderer);
    this.lights = new Container();
    this.cameraFront.addChildAt(this.lights, 0);
    this.decorLights = [];
    this.playerLight = new LayeredLight(this._lightTexture, {
      color: PLAYER_LIGHT_COLOR,
      radius: PLAYER_LIGHT_RADIUS,
      intensity: PLAYER_LIGHT_INTENSITY,
      flicker: PLAYER_LIGHT_FLICKER
    });
    this.lights.addChild(this.playerLight.container);

    this.tilemap = null; // set via setTilemap

    this.player = new Player(assets);
    this.entities.addChild(this.player.sprite);

    // Keyboard state. Listening on window keeps it working without the canvas
    // needing focus.
    this.keys = { up: false, down: false, left: false, right: false };
    this._onKeyDown = (e) => this.setKey(e, true);
    this._onKeyUp = (e) => this.setKey(e, false);
    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);

    this.updateCamera();

    this._tick = (ticker) => this.tick(ticker);
    app.ticker.add(this._tick);
    this._resize = () => this.updateCamera();
    app.renderer.on('resize', this._resize);

    // Mouse wheel zooms the camera (scroll up = zoom in).
    this._onWheel = (e) => {
      e.preventDefault();
      this.setZoom(this.zoom * (e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP));
    };
    app.canvas.addEventListener('wheel', this._onWheel, { passive: false });
  }

  /** Set the camera zoom (clamped); rescales the scene around screen centre. */
  setZoom(z: number) {
    const clamped = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z));
    if (clamped === this.zoom) return;
    this.zoom = clamped;
    this.updateCamera();
  }

  /** Install the level: render it under the actors and start the player at its spawn. */
  setTilemap(tilemap: Tilemap) {
    if (this.tilemap) {
      this.tilemap.destroy();
    }
    this.tilemap = tilemap;
    this.ground.addChild(tilemap.container);
    this.buildDecorLights(tilemap);
    const spawn = tilemap.spawnWorld();
    this.worldX = spawn.x;
    this.worldY = spawn.y;
    this.updateCamera();
  }

  /**
   * Give every fire-lit decor tile (torch / candle) a static layered light at
   * its flame. The decor sprites themselves live in the dimmed ground layer;
   * their lights live up in the additive `lights` container, so they push real
   * glow onto the surrounding floor. Phase-offset per cell so neighbouring
   * flames flicker out of sync.
   */
  private buildDecorLights(tilemap: Tilemap) {
    for (const light of this.decorLights) light.destroy();
    this.decorLights.length = 0;
    const tilePx = tilemap.tilePx;
    for (const d of tilemap.level.decor ?? []) {
      const spec = DECOR_LIGHTS.get(d.t);
      if (!spec) continue;
      const { fx, fy, ...lightOpts } = spec;
      const light = new LayeredLight(this._lightTexture, {
        ...lightOpts,
        phase: (d.x * 131 + d.y * 197) % 1000
      });
      light.container.position.set((d.x + fx) * tilePx, (d.y + fy) * tilePx);
      this.lights.addChild(light.container);
      this.decorLights.push(light);
    }
  }

  setKey(e: KeyboardEvent, down: boolean) {
    switch (e.code) {
      case 'KeyW': case 'ArrowUp': this.keys.up = down; break;
      case 'KeyS': case 'ArrowDown': this.keys.down = down; break;
      case 'KeyA': case 'ArrowLeft': this.keys.left = down; break;
      case 'KeyD': case 'ArrowRight': this.keys.right = down; break;
      default: return;
    }
    e.preventDefault(); // arrow keys would otherwise scroll the page
  }

  /**
   * Collision-aware circle move shared by every actor: tries the full step, then
   * each axis separately (so walls let you slide along them). Returns the final
   * position. With no tilemap the move is free.
   */
  moveCircle(x: number, y: number, dx: number, dy: number, radius: number, options: MoveCircleOptions = {}): Point {
    const tm = this.tilemap;
    if (!tm) return { x: x + dx, y: y + dy };
    if (!tm.isSolidCircle(x + dx, y + dy, radius, options)) return { x: x + dx, y: y + dy };
    if (!tm.isSolidCircle(x + dx, y, radius, options)) return { x: x + dx, y };
    if (!tm.isSolidCircle(x, y + dy, radius, options)) return { x, y: y + dy };
    return { x, y };
  }

  tick(ticker: Ticker) {
    const dt = ticker.deltaMS / 1000;
    const dx = (this.keys.right ? 1 : 0) - (this.keys.left ? 1 : 0);
    const dy = (this.keys.down ? 1 : 0) - (this.keys.up ? 1 : 0);
    this.moving = Boolean(dx || dy) && !this.player.dead;

    if (this.moving) {
      const len = Math.hypot(dx, dy); // normalise so diagonals aren't faster
      const step = this.moveCircle(
        this.worldX,
        this.worldY,
        (dx / len) * MOVE_SPEED * dt,
        (dy / len) * MOVE_SPEED * dt,
        PLAYER_RADIUS,
        { ignorePlayerPassableRamparts: true }
      );
      this.worldX = step.x;
      this.worldY = step.y;
      this.facing = Math.atan2(dy, dx);
      if (dx) this.player.facingX = Math.sign(dx);
      this.updateCamera();
    }
    this.tilemap?.armPlayerPassableRampartsClearOf(this.worldX, this.worldY, PLAYER_RADIUS);

    this.player.update(ticker.deltaMS, this.moving);
    this.player.sprite.zIndex = this.worldY;

    // Wobble every flame's glow a touch so the lit world feels alive.
    this.playerLight.update(ticker.deltaMS);
    for (const light of this.decorLights) light.update(ticker.deltaMS);
  }

  /** Keep the witch centred on screen and scroll the world behind her (scaled by zoom). */
  updateCamera() {
    const { width, height } = this.app.screen;
    const z = this.zoom;
    this.player.sprite.position.set(this.worldX, this.worldY);
    this.playerLight.container.position.set(this.worldX, this.worldY); // the light rides with her
    this.camera.scale.set(z);
    this.cameraFront.scale.set(z);
    this.camera.position.set(width / 2 - this.worldX * z, height / 2 - this.worldY * z);
    this.cameraFront.position.copyFrom(this.camera.position); // front scrolls in lockstep
  }

  destroy() {
    this.app.ticker.remove(this._tick);
    this.app.renderer.off('resize', this._resize);
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    this.app.canvas.removeEventListener('wheel', this._onWheel);
    this.camera.destroy({ children: true });
    this.cameraFront.destroy({ children: true }); // destroys the light containers, not their shared texture
    this._lightTexture.destroy(true); // free the baked light texture every light shared
  }
}
