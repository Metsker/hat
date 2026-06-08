import { Container, Graphics } from 'pixi.js';
import { classifyDrawing } from '../draw/parser/drawingClassifier.js';
import { compileSpell } from '../draw/compiler/spellBuilder.js';
import { CONFIG } from '../draw/config.js';

const INK_COLOR = 0xffb74d;
const INK_WIDTH = 3;
const CAST_MS = 480;
const ERASE_RADIUS = 16; // px; how far around the cursor the right button rubs out
const ERASE_MIN_MOVE = 4; // px; resample distance while dragging the eraser

/**
 * The brush: turns pointer input into floor ink and runs the ported
 * wha-spell-simulator pipeline whenever the ink changes.
 *
 *   strokes -> classifyDrawing() -> glyphAST -> compileSpell() -> SpellIR
 *
 * - Left button: ink a stroke.
 * - Right button (hold + drag): an eraser that rubs out ink within
 *   ERASE_RADIUS of the cursor, splitting strokes rather than wiping the floor.
 * - `c` / Delete: clear the whole floor.
 *
 * Closing a ring around marks seals it (`ring.complete`); a valid sealed glyph
 * compiles to `SpellIR.active` and fires a cast pulse (ADR-0003). The brush owns
 * its own stroke list (`this.strokes`, each `{ id, points }`) so the eraser can
 * split strokes - the pipeline only needs `id` + `points`.
 */
export class Brush {
  /**
   * @param {import('pixi.js').Application} app
   * @param {{ dictionary: any, onSpell?: (s: { ast: any, ir: any, cast: boolean }) => void }} opts
   */
  constructor(app, { dictionary, onSpell } = {}) {
    this.app = app;
    this.dictionary = dictionary;
    this.onSpell = onSpell;

    /** @type {{ id: string, points: {x:number,y:number,t:number}[] }[]} */
    this.strokes = [];
    this.nextId = 1;
    this.previousRing = null;
    this.drawing = false;
    this.erasing = false;
    this.casting = false;
    this.wasActive = false;
    this.lastErase = null;
    /** @type {{x:number,y:number,t:number}[]} */
    this.stroke = [];

    this.layer = new Container();
    this.ink = new Graphics(); // all committed strokes, redrawn from this.strokes
    this.live = new Graphics(); // the stroke in progress
    this.layer.addChild(this.ink);
    this.layer.addChild(this.live);

    this.fx = new Container(); // cast pulses + eraser cursor, above the ink
    this.cursor = new Graphics(); // eraser radius indicator
    this.fx.addChild(this.cursor);

    app.stage.addChild(this.layer);
    app.stage.addChild(this.fx);

    app.stage.eventMode = 'static';
    app.stage.hitArea = app.screen;

    this._onDown = (e) => this.onDown(e);
    this._onMove = (e) => this.onMove(e);
    this._onUp = () => this.onUp();
    app.stage.on('pointerdown', this._onDown);
    app.stage.on('pointermove', this._onMove);
    app.stage.on('pointerup', this._onUp);
    app.stage.on('pointerupoutside', this._onUp);

    this._onContext = (e) => e.preventDefault();
    app.canvas.addEventListener('contextmenu', this._onContext);

    this._onKey = (e) => this.onKey(e);
    window.addEventListener('keydown', this._onKey);
  }

  /** @param {import('pixi.js').FederatedPointerEvent} e */
  onDown(e) {
    if (this.casting) return;
    if (e.button === 2) {
      this.erasing = true;
      const { x, y } = e.global;
      this.lastErase = { x, y };
      this.drawCursor(x, y);
      if (this.eraseAt(x, y)) this.drawCommitted();
      return;
    }
    this.drawing = true;
    this.stroke = [];
    this.addPoint(e);
  }

  /** @param {import('pixi.js').FederatedPointerEvent} e */
  onMove(e) {
    if (this.drawing) {
      this.addPoint(e);
      return;
    }
    if (this.erasing) {
      const { x, y } = e.global;
      this.drawCursor(x, y);
      if (this.lastErase && Math.hypot(x - this.lastErase.x, y - this.lastErase.y) < ERASE_MIN_MOVE) {
        return;
      }
      this.lastErase = { x, y };
      if (this.eraseAt(x, y)) this.drawCommitted();
    }
  }

  onUp() {
    if (this.drawing) {
      this.drawing = false;
      if (this.stroke.length > 1) {
        this.strokes.push({ id: `s${this.nextId++}`, points: this.stroke });
        this.drawCommitted();
      }
      this.stroke = [];
      this.live.clear();
      this.recompute();
    } else if (this.erasing) {
      this.erasing = false;
      this.lastErase = null;
      this.cursor.clear();
      this.recompute();
    }
  }

  /** @param {KeyboardEvent} e */
  onKey(e) {
    const el = /** @type {HTMLElement} */ (e.target);
    if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
    if (e.key === 'c' || e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      this.clearFloor();
    }
  }

  /** @param {import('pixi.js').FederatedPointerEvent} e */
  addPoint(e) {
    this.stroke.push({ x: e.global.x, y: e.global.y, t: this.app.ticker.lastTime });
    this.redrawLive();
  }

  /**
   * Rub out every point within ERASE_RADIUS of (cx, cy), splitting any stroke
   * that loses an interior run into separate segments. Unchanged strokes keep
   * their id; fragments shorter than 2 points are dropped. Returns whether
   * anything changed.
   */
  eraseAt(cx, cy) {
    const r2 = ERASE_RADIUS * ERASE_RADIUS;
    const within = (p) => {
      const dx = p.x - cx;
      const dy = p.y - cy;
      return dx * dx + dy * dy <= r2;
    };

    const next = [];
    let changed = false;
    for (const s of this.strokes) {
      if (!s.points.some(within)) {
        next.push(s); // untouched - keep id
        continue;
      }
      changed = true;
      let seg = [];
      for (const p of s.points) {
        if (within(p)) {
          if (seg.length >= 2) next.push({ id: `s${this.nextId++}`, points: seg });
          seg = [];
        } else {
          seg.push(p);
        }
      }
      if (seg.length >= 2) next.push({ id: `s${this.nextId++}`, points: seg });
    }
    if (!changed) return false;
    this.strokes = next;
    return true;
  }

  redrawLive() {
    const g = this.live;
    g.clear();
    if (this.stroke.length < 2) return;
    g.moveTo(this.stroke[0].x, this.stroke[0].y);
    for (let i = 1; i < this.stroke.length; i++) g.lineTo(this.stroke[i].x, this.stroke[i].y);
    g.stroke({ width: INK_WIDTH, color: INK_COLOR, cap: 'round', join: 'round' });
  }

  drawCommitted() {
    const g = this.ink;
    g.clear();
    let any = false;
    for (const s of this.strokes) {
      if (s.points.length < 2) continue;
      g.moveTo(s.points[0].x, s.points[0].y);
      for (let i = 1; i < s.points.length; i++) g.lineTo(s.points[i].x, s.points[i].y);
      any = true;
    }
    if (any) g.stroke({ width: INK_WIDTH, color: INK_COLOR, cap: 'round', join: 'round' });
  }

  drawCursor(x, y) {
    this.cursor.clear();
    this.cursor
      .circle(x, y, ERASE_RADIUS)
      .fill({ color: 0xff7a7a, alpha: 0.1 })
      .stroke({ width: 1.5, color: 0xff7a7a, alpha: 0.9 });
  }

  recompute() {
    if (!this.dictionary) return;
    const pipeline = classifyDrawing({
      strokes: this.strokes,
      previousRing: this.previousRing,
      dictionary: this.dictionary,
      config: CONFIG,
    });
    this.previousRing = pipeline.ring; // raw ring, fed back for seal detection
    const ir = compileSpell({ glyphAST: pipeline.glyphAST, config: CONFIG });

    // Fire on the rising edge of `active`: the stroke that first makes a valid
    // sealed glyph. Works whether the ring is one closed stroke or opened then
    // closed. `wasActive` stops it re-firing while the ring stays sealed.
    const cast = ir.active && !this.wasActive;
    this.wasActive = ir.active;

    this.onSpell?.({ ast: pipeline.glyphAST, ir, cast });
    if (cast) this.castPulse(pipeline.ring);
  }

  /** @param {{ center?: {x:number,y:number}, radius?: number }} ring */
  castPulse(ring) {
    this.casting = true;
    const center = ring.center ?? { x: this.app.screen.width / 2, y: this.app.screen.height / 2 };
    const baseRadius = ring.radius ?? 80;
    const g = new Graphics();
    this.fx.addChild(g);

    let elapsed = 0;
    const tick = (ticker) => {
      elapsed += ticker.deltaMS;
      const k = Math.min(1, elapsed / CAST_MS);
      const r = baseRadius * (1 + k * 0.7);
      g.clear();
      g.circle(center.x, center.y, r).fill({ color: INK_COLOR, alpha: 0.28 * (1 - k) });
      g.circle(center.x, center.y, r).stroke({ width: 5 * (1 - k) + 1, color: 0xffe2ad, alpha: 1 - k });
      if (k >= 1) {
        this.app.ticker.remove(tick);
        g.destroy();
        this.casting = false;
        this.clearFloor(); // the glyph is spent; floor is clear to draw again
      }
    };
    this.app.ticker.add(tick);
  }

  clearFloor() {
    this.strokes = [];
    this.nextId = 1;
    this.previousRing = null;
    this.wasActive = false;
    this.stroke = [];
    this.ink.clear();
    this.live.clear();
    this.cursor.clear();
    this.recompute();
  }

  destroy() {
    this.app.stage.off('pointerdown', this._onDown);
    this.app.stage.off('pointermove', this._onMove);
    this.app.stage.off('pointerup', this._onUp);
    this.app.stage.off('pointerupoutside', this._onUp);
    this.app.canvas.removeEventListener('contextmenu', this._onContext);
    window.removeEventListener('keydown', this._onKey);
    this.fx.destroy({ children: true });
    this.layer.destroy({ children: true });
  }
}
