import { Application, Container, FillGradient, Graphics, GraphicsContext } from 'pixi.js';
import type { BLEND_MODES, Ticker } from 'pixi.js';

/** A live effect: ticked once per frame, returns false when finished. */
export interface FxEffect {
  update(dtMS: number): boolean;
}

/**
 * The shared, built-once vector contexts every effect node draws from. Each is a
 * `GraphicsContext`: its geometry is tessellated once and reused by every
 * `Graphics` that references it, so they batch like sprites but stay crisp at any
 * scale (no baked raster to blur when a blast grows past its source size).
 */
interface FxContexts {
  glow: GraphicsContext;
  core: GraphicsContext;
  ring: GraphicsContext;
  beam: GraphicsContext;
}

/** An expanding, fading blast. */
interface BurstOpts {
  x: number;
  y: number;
  color: number;
  radius: number;
  durationMs?: number;
}

/** A one-shot activation/shockwave ring. */
interface PulseRingOpts {
  x: number;
  y: number;
  radius: number;
  color?: number;
  durationMs?: number;
}

/** A flying orb with a comet tail; see projectile() for the hook semantics. */
interface ProjectileOpts {
  x: number;
  y: number;
  ux: number;
  uy: number;
  speed: number;
  distance: number;
  color: number;
  radius: number;
  trailLength?: number;
  shouldStop?: ((x: number, y: number) => boolean) | null;
  onStep?: ((x: number, y: number, dt: number) => boolean | void) | null;
  onDone?: ((x: number, y: number, hit: boolean) => void) | null;
  steer?: ((x: number, y: number, ux: number, uy: number) => { ux: number; uy: number } | null) | null;
}

/** An instant flash beam. */
interface BeamOpts {
  x: number;
  y: number;
  angle: number;
  length: number;
  width?: number;
  color: number;
  durationMs?: number;
}

/**
 * Pooled visual-effects layer. One ticker drives every live effect; effect nodes
 * are drawn from a pool and recycled, and all effect art is built once into four
 * shared vector contexts (tinted per use):
 *
 *   glow - a soft radial-gradient disc (halos, trails, blasts)
 *   core - a hot, near-solid disc (projectile cores, flash centres)
 *   ring - a stroked circle (cast pulses, shockwaves)
 *   beam - a soft-edged bar, stretched/rotated for flash beams
 *
 * The art is vector, not a baked texture: each node is a lightweight `Graphics`
 * sharing its context's tessellated geometry, so scaling it up just transforms
 * the triangles - the edges stay sharp instead of blurring like an upscaled
 * sprite. Per frame an effect only moves/scales/fades nodes - no geometry is
 * re-recorded - so dozens of simultaneous effects stay on the GPU fast path and
 * batch into a handful of draw calls.
 *
 * Extensible: `spawn(effect)` accepts any object with `update(dtMS) -> boolean`
 * (false = finished). The built-in helpers (burst, pulseRing, projectile) are
 * just prefab effects composed of pooled nodes; new effect types follow the
 * same shape and reuse the pool via `node()`/`release()`.
 */

const REF_R = 192; // px radius the round vector contexts are built at; effects scale down from here
const BEAM_W = 64; // px; built beam bar (origin at its left-centre), stretched to any length
const BEAM_H = 16;

export class FxLayer {
  app: Application;
  container: Container;
  effects: FxEffect[];
  private _pool: Map<number, Graphics[]>; // GraphicsContext.uid -> Graphics[]
  private _contexts: FxContexts | null;
  private _tick: ((ticker: Ticker) => void) | null;

  /**
   * @param app
   * @param parent container the FX render into
   */
  constructor(app: Application, parent: Container) {
    this.app = app;
    this.container = new Container();
    parent.addChild(this.container);

    this.effects = [];
    this._pool = new Map();
    this._contexts = null;
    this._tick = null;
  }

  /** Built-once shared vector contexts (lazy). All art is centred on the origin. */
  get contexts(): FxContexts {
    if (this._contexts) return this._contexts;
    const r = REF_R;

    // Soft radial bloom: a single circle filled with a white->transparent radial
    // gradient. Smooth (no stepped rings) and crisp at any scale.
    const glowGrad = new FillGradient({
      type: 'radial',
      center: { x: 0.5, y: 0.5 },
      innerRadius: 0,
      outerCenter: { x: 0.5, y: 0.5 },
      outerRadius: 0.5,
      colorStops: [
        { offset: 0, color: 'rgba(255,255,255,1)' },
        { offset: 0.45, color: 'rgba(255,255,255,0.45)' },
        { offset: 1, color: 'rgba(255,255,255,0)' }
      ],
      textureSpace: 'local'
    });
    const glow = new GraphicsContext().circle(0, 0, r).fill(glowGrad);

    // Hot core: solid white centre with a soft gradient edge so it reads as a
    // glowing dot, not a hard disc, even when scaled large.
    const coreGrad = new FillGradient({
      type: 'radial',
      center: { x: 0.5, y: 0.5 },
      innerRadius: 0,
      outerCenter: { x: 0.5, y: 0.5 },
      outerRadius: 0.5,
      colorStops: [
        { offset: 0, color: 'rgba(255,255,255,1)' },
        { offset: 0.7, color: 'rgba(255,255,255,1)' },
        { offset: 1, color: 'rgba(255,255,255,0)' }
      ],
      textureSpace: 'local'
    });
    const core = new GraphicsContext().circle(0, 0, r).fill(coreGrad);

    const ring = new GraphicsContext()
      .circle(0, 0, r * 0.88)
      .stroke({ width: r * 0.12, color: 0xffffff, alpha: 1 });

    // A horizontal bar with soft long edges, origin at its left-centre so it
    // anchors at the beam source and stretches/rotates cleanly.
    const beam = new GraphicsContext()
      .roundRect(0, -BEAM_H / 2, BEAM_W, BEAM_H, BEAM_H / 2)
      .fill({ color: 0xffffff, alpha: 0.25 })
      .roundRect(0, -BEAM_H * 0.2, BEAM_W, BEAM_H * 0.4, BEAM_H * 0.2)
      .fill({ color: 0xffffff, alpha: 0.95 });

    this._contexts = { glow, core, ring, beam };
    return this._contexts;
  }

  /** A pooled vector node of one of the shared contexts, centred, tinted, added to the layer. */
  node(
    context: GraphicsContext,
    { tint = 0xffffff, blendMode = 'add' }: { tint?: number; blendMode?: BLEND_MODES } = {}
  ): Graphics {
    const pool = this._pool.get(context.uid);
    let g = pool?.pop();
    if (!g) {
      g = new Graphics(context);
    }
    g.scale.set(1);
    g.rotation = 0;
    g.tint = tint;
    g.blendMode = blendMode;
    g.alpha = 1;
    g.visible = true;
    this.container.addChild(g);
    return g;
  }

  /** Return a node to the pool (it is detached and hidden, never destroyed). */
  release(node: Graphics) {
    node.visible = false;
    this.container.removeChild(node);
    const uid = node.context.uid;
    let pool = this._pool.get(uid);
    if (!pool) {
      pool = [];
      this._pool.set(uid, pool);
    }
    pool.push(node);
  }

  /** Scale helper: node scale that renders the built context at `radiusPx`. */
  scaleFor(radiusPx: number): number {
    return radiusPx / REF_R;
  }

  /** Register a live effect ({ update(dtMS) -> alive }); starts the shared ticker. */
  spawn(effect: FxEffect): FxEffect {
    this.effects.push(effect);
    if (!this._tick) {
      this._tick = (ticker) => this._update(ticker.deltaMS);
      this.app.ticker.add(this._tick);
    }
    return effect;
  }

  _update(dtMS: number) {
    const live: FxEffect[] = [];
    for (const fx of this.effects) {
      if (fx.update(dtMS)) live.push(fx);
    }
    this.effects = live;
    if (!live.length && this._tick) {
      this.app.ticker.remove(this._tick);
      this._tick = null;
    }
  }

  // --- prefab effects ------------------------------------------------------

  /** An expanding, fading blast: tinted glow + white core + shock ring. */
  burst({ x, y, color, radius, durationMs = 260 }: BurstOpts): FxEffect {
    const glow = this.node(this.contexts.glow, { tint: color });
    const core = this.node(this.contexts.core, {});
    const ring = this.node(this.contexts.ring, {});
    glow.position.set(x, y);
    core.position.set(x, y);
    ring.position.set(x, y);
    let elapsed = 0;
    return this.spawn({
      update: (dt) => {
        elapsed += dt;
        const k = Math.min(1, elapsed / durationMs);
        const r = radius * (1.2 + k * 2.4);
        glow.scale.set(this.scaleFor(r));
        glow.alpha = 0.85 * (1 - k);
        core.scale.set(this.scaleFor(r * 0.55));
        core.alpha = 0.7 * (1 - k);
        ring.scale.set(this.scaleFor(r * 1.15));
        ring.alpha = 1 - k;
        if (k >= 1) {
          this.release(glow);
          this.release(core);
          this.release(ring);
          return false;
        }
        return true;
      }
    });
  }

  /** A one-shot activation ring (the wrap-sealed pulse). */
  pulseRing({ x, y, radius, color = 0xffb74d, durationMs = 480 }: PulseRingOpts): FxEffect {
    const ring = this.node(this.contexts.ring, { tint: 0xffe2ad });
    const glow = this.node(this.contexts.glow, { tint: color });
    ring.position.set(x, y);
    glow.position.set(x, y);
    let elapsed = 0;
    return this.spawn({
      update: (dt) => {
        elapsed += dt;
        const k = Math.min(1, elapsed / durationMs);
        const r = radius * (1 + k * 0.7);
        ring.scale.set(this.scaleFor(r));
        ring.alpha = 1 - k;
        glow.scale.set(this.scaleFor(r));
        glow.alpha = 0.5 * (1 - k);
        if (k >= 1) {
          this.release(ring);
          this.release(glow);
          return false;
        }
        return true;
      }
    });
  }

  /**
   * A flying orb with a comet tail, advancing along a unit vector until it has
   * travelled `distance` (or `shouldStop(x, y)` says so), then bursting in place.
   * `onStep(x, y, dt)` lets gameplay hook collisions into the flight; returning
   * true detonates the bolt early at its current spot. `steer(x, y, ux, uy)`
   * may return a new unit vector each frame (homing bolts); position integrates
   * incrementally so course changes hold.
   */
  projectile({
    x,
    y,
    ux,
    uy,
    speed,
    distance,
    color,
    radius,
    trailLength = 9,
    shouldStop = null,
    onStep = null,
    onDone = null,
    steer = null
  }: ProjectileOpts): FxEffect {
    const halo = this.node(this.contexts.glow, { tint: color });
    const core = this.node(this.contexts.core, {});
    halo.scale.set(this.scaleFor(radius * 1.9));
    core.scale.set(this.scaleFor(radius * 0.8));
    const trail: Graphics[] = [];
    for (let i = 0; i < trailLength; i += 1) {
      const t = this.node(this.contexts.glow, { tint: color });
      t.visible = false;
      trail.push(t);
    }
    let traveled = 0;
    let head = { x, y };
    let trailHead = 0; // ring-buffer cursor: oldest node is overwritten next
    const allNodes = [halo, core, ...trail];

    return this.spawn({
      update: (dt) => {
        if (steer) {
          const next = steer(head.x, head.y, ux, uy);
          if (next) {
            ux = next.ux;
            uy = next.uy;
          }
        }
        const step = speed * dt;
        traveled += step;
        head = { x: head.x + ux * step, y: head.y + uy * step };

        // Drop a trail sample at the previous head position, fading the rest.
        const t = trail[trailHead];
        trailHead = (trailHead + 1) % trail.length;
        t.visible = true;
        t.position.set(head.x, head.y);
        for (let i = 0; i < trail.length; i += 1) {
          const ageNorm = ((trailHead - 1 - i + 2 * trail.length) % trail.length) / trail.length;
          const s = trail[i];
          if (!s.visible) continue;
          s.alpha = 0.3 * (1 - ageNorm);
          s.scale.set(this.scaleFor(radius * (0.4 + 0.6 * (1 - ageNorm))));
        }

        halo.position.set(head.x, head.y);
        core.position.set(head.x, head.y);

        const hit = onStep?.(head.x, head.y, dt) === true;
        if (hit || traveled >= distance || shouldStop?.(head.x, head.y)) {
          for (const s of allNodes) this.release(s);
          this.burst({ x: head.x, y: head.y, color, radius, durationMs: 220 });
          onDone?.(head.x, head.y, hit);
          return false;
        }
        return true;
      }
    });
  }

  /** An instant flash beam from (x, y) along `angle`, fading out in place. */
  beam({ x, y, angle, length, width = 18, color, durationMs = 240 }: BeamOpts): FxEffect {
    const bar = this.node(this.contexts.beam, { tint: color });
    const core = this.node(this.contexts.beam, {});
    for (const g of [bar, core]) {
      g.position.set(x, y);
      g.rotation = angle;
    }
    bar.scale.set(length / BEAM_W, width / BEAM_H);
    core.scale.set(length / BEAM_W, (width * 0.45) / BEAM_H);
    let elapsed = 0;
    return this.spawn({
      update: (dt) => {
        elapsed += dt;
        const k = Math.min(1, elapsed / durationMs);
        bar.alpha = 0.85 * (1 - k);
        core.alpha = 1 - k;
        if (k >= 1) {
          this.release(bar);
          this.release(core);
          return false;
        }
        return true;
      }
    });
  }

  /** Stop every effect and recycle its nodes on the next frame. */
  destroy() {
    if (this._tick) {
      this.app.ticker.remove(this._tick);
      this._tick = null;
    }
    this.effects = [];
    this.container.destroy({ children: true });
    if (this._contexts) {
      for (const ctx of Object.values(this._contexts)) ctx.destroy();
      this._contexts = null;
    }
  }
}
