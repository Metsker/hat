import { Application, Container, Ticker } from 'pixi.js';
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
 * Layers (back to front): ground (tilemap) | [Brush ink] | entities (y-sorted
 * sprites: player, enemies), overlay (gameplay zone/effect visuals above actors).
 */

const MOVE_SPEED = 560; // world pixels per second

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
  keys: { up: boolean; down: boolean; left: boolean; right: boolean };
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
    this.entities = new Container(); // actors, y-sorted so south overlaps north
    this.entities.sortableChildren = true;
    this.overlay = new Container(); // zone/effect gameplay visuals above actors
    this.camera.addChild(this.ground);
    this.cameraFront.addChild(this.entities, this.overlay);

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
  }

  /** Keep the witch centred on screen and scroll the world behind her. */
  updateCamera() {
    const { width, height } = this.app.screen;
    this.player.sprite.position.set(this.worldX, this.worldY);
    this.camera.position.set(width / 2 - this.worldX, height / 2 - this.worldY);
    this.cameraFront.position.copyFrom(this.camera.position); // front scrolls in lockstep
  }

  destroy() {
    this.app.ticker.remove(this._tick);
    this.app.renderer.off('resize', this._resize);
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    this.camera.destroy({ children: true });
    this.cameraFront.destroy({ children: true });
  }
}
