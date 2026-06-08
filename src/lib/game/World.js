import { Container, Graphics } from 'pixi.js';

/**
 * The PixiJS-rendered game world: the drawable floor and the witch (player).
 *
 * This is a placeholder skeleton drawn entirely with Graphics so the app runs
 * with zero art dependencies. It will grow into the real tilemap (per-tile
 * drawability), follow-camera, and gates - see docs/architecture.md.
 */
export class World {
  /** @param {import('pixi.js').Application} app */
  constructor(app) {
    this.app = app;
    this.elapsed = 0;
    this.baseY = 0;

    this.root = new Container();
    app.stage.addChildAt(this.root, 0); // under the ink layer

    this.floor = new Graphics();
    this.root.addChild(this.floor);

    // The witch (player) - a placeholder until the Dungeon_Character sprite is wired.
    this.witch = new Graphics()
      .circle(0, 0, 14)
      .fill(0x9b6bff)
      .stroke({ width: 2, color: 0xffffff });
    this.root.addChild(this.witch);

    this.drawFloor();

    this._tick = (ticker) => this.tick(ticker);
    app.ticker.add(this._tick);
    this._resize = () => this.drawFloor();
    app.renderer.on('resize', this._resize);
  }

  drawFloor() {
    const { width, height } = this.app.screen;
    const g = this.floor;
    g.clear();
    g.rect(0, 0, width, height).fill(0x1b1830);

    const step = 48;
    for (let x = 0; x <= width; x += step) g.moveTo(x, 0).lineTo(x, height);
    for (let y = 0; y <= height; y += step) g.moveTo(0, y).lineTo(width, y);
    g.stroke({ width: 1, color: 0x2a2742 });

    this.baseY = height / 2;
    this.witch.position.set(width / 2, this.baseY);
  }

  /** @param {import('pixi.js').Ticker} ticker */
  tick(ticker) {
    this.elapsed += ticker.deltaMS;
    // Gentle bob so it is obvious at a glance that the ticker is running.
    this.witch.y = this.baseY + Math.sin(this.elapsed / 400) * 6;
  }

  destroy() {
    this.app.ticker.remove(this._tick);
    this.app.renderer.off('resize', this._resize);
    this.root.destroy({ children: true });
  }
}
