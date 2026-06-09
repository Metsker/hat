import { Container, Graphics } from 'pixi.js';

/**
 * The PixiJS-rendered game world: the witch (player) and a follow-camera.
 *
 * The witch is kept centred on screen; the camera scrolls the world under her.
 * She moves with WASD / arrow keys. Everything that lives in the world is a child
 * of `camera`, so it scrolls together - the casting lattice (Brush) anchors to
 * this same camera offset so its nodes live in world space too.
 */

const MOVE_SPEED = 280; // world pixels per second

export class World {
  /** @param {import('pixi.js').Application} app */
  constructor(app) {
    this.app = app;

    // The player's position in world space (the camera follows this).
    this.worldX = 0;
    this.worldY = 0;
    this.facing = 0;

    // Holds everything that lives in the world and scrolls under the camera.
    this.camera = new Container();
    app.stage.addChildAt(this.camera, 0); // under the ink layer

    // The witch (player) - a placeholder until the Dungeon_Character sprite is
    // wired. A body plus a nose so her facing is readable as she runs.
    this.witch = new Container();
    const body = new Graphics().circle(0, 0, 14).fill(0x9b6bff).stroke({ width: 2, color: 0xffffff });
    const nose = new Graphics().poly([18, 0, 7, -7, 7, 7]).fill(0xffffff);
    this.witch.addChild(body, nose);
    this.camera.addChild(this.witch);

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

  /** @param {import('pixi.js').Ticker} ticker */
  tick(ticker) {
    const dt = ticker.deltaMS / 1000;
    const dx = (this.keys.right ? 1 : 0) - (this.keys.left ? 1 : 0);
    const dy = (this.keys.down ? 1 : 0) - (this.keys.up ? 1 : 0);
    if (!dx && !dy) return;

    const len = Math.hypot(dx, dy); // normalise so diagonals aren't faster
    this.worldX += (dx / len) * MOVE_SPEED * dt;
    this.worldY += (dy / len) * MOVE_SPEED * dt;
    this.facing = Math.atan2(dy, dx);
    this.witch.rotation = this.facing;
    this.updateCamera();
  }

  /** Keep the witch centred on screen and scroll the world behind her. */
  updateCamera() {
    const { width, height } = this.app.screen;
    this.witch.position.set(this.worldX, this.worldY);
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
