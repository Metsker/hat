import { Container } from 'pixi.js';
import { Player, PLAYER_RADIUS } from './Player.js';

/**
 * The PixiJS-rendered game world: layered scene + the witch (player) + a
 * follow-camera.
 *
 * The witch is kept centred on screen; the camera scrolls the world under her.
 * She moves with WASD / arrow keys. Everything that lives in the world is a child
 * of `camera`, so it scrolls together - the casting lattice (Brush) anchors to
 * this same camera offset so its nodes live in world space too.
 *
 * Layers (back to front): ground (tilemap), entities (y-sorted sprites: player,
 * enemies), overlay (gameplay zone/effect visuals that sit above actors).
 */

const MOVE_SPEED = 280; // world pixels per second

export class World {
  /**
   * @param {import('pixi.js').Application} app
   * @param {{ assets: any }} opts
   */
  constructor(app, { assets }) {
    this.app = app;
    this.assets = assets;

    // The player's position in world space (the camera follows this).
    this.worldX = 0;
    this.worldY = 0;
    this.facing = 0;
    this.moving = false;

    // Holds everything that lives in the world and scrolls under the camera.
    this.camera = new Container();
    app.stage.addChildAt(this.camera, 0); // under the ink layer

    this.ground = new Container(); // tilemap floor + walls
    this.entities = new Container(); // actors, y-sorted so south overlaps north
    this.entities.sortableChildren = true;
    this.overlay = new Container(); // zone/effect gameplay visuals above actors
    this.camera.addChild(this.ground, this.entities, this.overlay);

    /** @type {import('./Tilemap.js').Tilemap|null} set via setTilemap */
    this.tilemap = null;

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
  setTilemap(tilemap) {
    this.tilemap = tilemap;
    this.ground.addChild(tilemap.container);
    const spawn = tilemap.spawnWorld();
    this.worldX = spawn.x;
    this.worldY = spawn.y;
    this.updateCamera();
  }

  /** @param {KeyboardEvent} e */
  setKey(e, down) {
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
  moveCircle(x, y, dx, dy, radius) {
    const solid = this.tilemap?.isSolidCircle;
    if (!solid) return { x: x + dx, y: y + dy };
    if (!solid.call(this.tilemap, x + dx, y + dy, radius)) return { x: x + dx, y: y + dy };
    if (!solid.call(this.tilemap, x + dx, y, radius)) return { x: x + dx, y };
    if (!solid.call(this.tilemap, x, y + dy, radius)) return { x, y: y + dy };
    return { x, y };
  }

  /** @param {import('pixi.js').Ticker} ticker */
  tick(ticker) {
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
  }

  destroy() {
    this.app.ticker.remove(this._tick);
    this.app.renderer.off('resize', this._resize);
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    this.camera.destroy({ children: true });
  }
}
