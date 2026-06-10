import { Application, Container, Graphics, Sprite, Texture, Ticker } from 'pixi.js';
import { Player, PLAYER_RADIUS } from './Player.js';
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
// single additive Sprite on a baked radial-falloff texture, sitting just under
// the actors (it lights the floor around her without washing out the sprites),
// re-centred on her each frame with a gentle candle flicker. One light, additive,
// no filter/render target - negligible cost.
const PLAYER_LIGHT_COLOR = 0xffd2a0; // warm candle amber
const PLAYER_LIGHT_RADIUS = 200; // px; base radius of the lit pool (~4 tiles)
const PLAYER_LIGHT_TEX_R = 128; // px; resolution the soft falloff is baked at
const PLAYER_LIGHT_ALPHA = 0.34; // overall intensity (additive) - the main brightness lever
const PLAYER_LIGHT_FLICKER = 0.05; // flicker depth as a fraction of alpha (subtle; 0 = steady)

export class World {
  app: Application;
  assets: GameAssets;
  worldX: number;
  worldY: number;
  facing: number;
  moving: boolean;
  camera: Container;
  cameraFront: Container;
  ground: Container;
  entities: Container;
  overlay: Container;
  tilemap: Tilemap | null;
  player: Player;
  playerLight: Sprite;
  keys: { up: boolean; down: boolean; left: boolean; right: boolean };
  private _lightTexture: Texture;
  private _lightFlicker: number;
  private _onKeyDown: (e: KeyboardEvent) => void;
  private _onKeyUp: (e: KeyboardEvent) => void;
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

    // The witch's carried light: additive, at the back of cameraFront so it lights
    // the dark floor around her but renders behind the actors (no sprite washout).
    this.playerLight = this.makePlayerLight();
    this._lightTexture = this.playerLight.texture; // baked here; destroyed in destroy()
    this._lightFlicker = 0;
    this.cameraFront.addChildAt(this.playerLight, 0);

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
  }

  /** Install the level: render it under the actors and start the player at its spawn. */
  setTilemap(tilemap: Tilemap) {
    this.tilemap = tilemap;
    this.ground.addChild(tilemap.container);
    const spawn = tilemap.spawnWorld();
    this.worldX = spawn.x;
    this.worldY = spawn.y;
    this.updateCamera();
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
  moveCircle(x: number, y: number, dx: number, dy: number, radius: number): Point {
    const tm = this.tilemap;
    if (!tm) return { x: x + dx, y: y + dy };
    if (!tm.isSolidCircle(x + dx, y + dy, radius)) return { x: x + dx, y: y + dy };
    if (!tm.isSolidCircle(x + dx, y, radius)) return { x: x + dx, y };
    if (!tm.isSolidCircle(x, y + dy, radius)) return { x, y: y + dy };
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
        PLAYER_RADIUS
      );
      this.worldX = step.x;
      this.worldY = step.y;
      this.facing = Math.atan2(dy, dx);
      if (dx) this.player.facingX = Math.sign(dx);
      this.updateCamera();
    }

    this.player.update(ticker.deltaMS, this.moving);
    this.player.sprite.zIndex = this.worldY;

    // Candle flicker: two slow, out-of-phase sines (no RNG) wobble the light's
    // alpha a touch so the carried glow feels alive without pulsing distractingly.
    this._lightFlicker += ticker.deltaMS;
    const flick = 0.5 + 0.5 * Math.sin(this._lightFlicker * 0.011) * Math.cos(this._lightFlicker * 0.023);
    this.playerLight.alpha = PLAYER_LIGHT_ALPHA * (1 - PLAYER_LIGHT_FLICKER + PLAYER_LIGHT_FLICKER * flick);
  }

  /** Bake the witch's soft radial light once and return an additive sprite for it. */
  private makePlayerLight(): Sprite {
    const r = PLAYER_LIGHT_TEX_R;
    const g = new Graphics();
    // Many concentric discs, large to small, each a faint fill that alpha-stacks
    // toward the centre. With enough thin steps the overlaps blend into a smooth
    // radial falloff (a soft pool of light), not the visible rings a few fat steps
    // would leave. Baked once, so the step count is free.
    const steps = 64;
    for (let i = steps; i >= 1; i -= 1) {
      g.circle(r, r, (r * i) / steps).fill({ color: 0xffffff, alpha: 0.03 });
    }
    const texture = this.app.renderer.generateTexture({ target: g, antialias: true });
    g.destroy();
    const s = new Sprite(texture);
    s.anchor.set(0.5);
    s.blendMode = 'add';
    s.tint = PLAYER_LIGHT_COLOR;
    s.scale.set(PLAYER_LIGHT_RADIUS / r);
    return s;
  }

  /** Keep the witch centred on screen and scroll the world behind her. */
  updateCamera() {
    const { width, height } = this.app.screen;
    this.player.sprite.position.set(this.worldX, this.worldY);
    this.playerLight.position.set(this.worldX, this.worldY); // the light rides with her
    this.camera.position.set(width / 2 - this.worldX, height / 2 - this.worldY);
    this.cameraFront.position.copyFrom(this.camera.position); // front scrolls in lockstep
  }

  destroy() {
    this.app.ticker.remove(this._tick);
    this.app.renderer.off('resize', this._resize);
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    this.camera.destroy({ children: true });
    this.cameraFront.destroy({ children: true }); // destroys the light sprite, not its texture
    this._lightTexture.destroy(true); // free the baked light texture we own
  }
}
