import { Application, Container, Graphics, Sprite, Texture, Ticker } from 'pixi.js';
import type { BLEND_MODES } from 'pixi.js';

/** A live effect: ticked once per frame, returns false when finished. */
export interface FxEffect {
  update(dtMS: number): boolean;
}

/** The baked-once shared white textures, tinted per use. */
interface FxTextures {
  glow: Texture;
  core: Texture;
  ring: Texture;
  beam: Texture;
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
 * Pooled visual-effects layer. One ticker drives every live effect; sprites are
 * drawn from a pool and recycled, and all effect art is baked once into three
 * shared white textures (tinted per use):
 *
 *   glow - a soft radial falloff disc (halos, trails, blasts)
 *   core - a hot, near-solid disc (projectile cores, flash centres)
 *   ring - a stroked circle (cast pulses, shockwaves)
 *
 * Per frame an effect only moves/scales/fades sprites - no Graphics geometry is
 * re-recorded - so dozens of simultaneous effects stay on the GPU fast path and
 * batch into a handful of draw calls.
 *
 * Extensible: `spawn(effect)` accepts any object with `update(dtMS) -> boolean`
 * (false = finished). The built-in helpers (burst, pulseRing, projectile) are
 * just prefab effects composed of pooled sprites; new effect types follow the
 * same shape and reuse the pool via `sprite()`/`release()`.
 */

const TEX_RADIUS = 32; // px radius the white textures are baked at
const GLOW_STEPS = 5; // alpha rings in the soft falloff
const BEAM_TEX_W = 64; // px; baked beam bar, stretched to any length
const BEAM_TEX_H = 16;

export class FxLayer {
  app: Application;
  container: Container;
  effects: FxEffect[];
  private _pool: Map<number, Sprite[]>; // textureUid -> Sprite[]
  private _textures: FxTextures | null;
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
    this._textures = null;
    this._tick = null;
  }

  /** Baked-once shared textures (lazy: needs the renderer). */
  get textures(): FxTextures {
    if (this._textures) return this._textures;
    const r = TEX_RADIUS;

    const glowG = new Graphics();
    for (let i = GLOW_STEPS; i >= 1; i -= 1) {
      const t = i / GLOW_STEPS;
      glowG.circle(r, r, r * t).fill({ color: 0xffffff, alpha: 0.16 + 0.1 * (1 - t) });
    }
    const coreG = new Graphics();
    coreG.circle(r, r, r).fill({ color: 0xffffff, alpha: 0.35 });
    coreG.circle(r, r, r * 0.72).fill({ color: 0xffffff, alpha: 1 });

    const ringG = new Graphics();
    ringG.circle(r, r, r * 0.88).stroke({ width: r * 0.12, color: 0xffffff, alpha: 1 });

    // A horizontal bar with soft long edges - stretched/rotated for beams.
    const beamG = new Graphics();
    beamG.roundRect(0, 0, BEAM_TEX_W, BEAM_TEX_H, BEAM_TEX_H / 2).fill({ color: 0xffffff, alpha: 0.25 });
    beamG
      .roundRect(0, BEAM_TEX_H * 0.3, BEAM_TEX_W, BEAM_TEX_H * 0.4, BEAM_TEX_H * 0.2)
      .fill({ color: 0xffffff, alpha: 0.95 });

    this._textures = {
      glow: this.app.renderer.generateTexture({ target: glowG, antialias: true }),
      core: this.app.renderer.generateTexture({ target: coreG, antialias: true }),
      ring: this.app.renderer.generateTexture({ target: ringG, antialias: true }),
      beam: this.app.renderer.generateTexture({ target: beamG, antialias: true })
    };
    glowG.destroy();
    coreG.destroy();
    ringG.destroy();
    beamG.destroy();
    return this._textures;
  }

  /** A pooled sprite of one of the shared textures, centred, tinted, added to the layer. */
  sprite(
    texture: Texture,
    { tint = 0xffffff, blendMode = 'add' }: { tint?: number; blendMode?: BLEND_MODES } = {}
  ): Sprite {
    const pool = this._pool.get(texture.uid);
    let s = pool?.pop();
    if (!s) {
      s = new Sprite(texture);
    }
    s.anchor.set(0.5); // pool default; effects that re-anchor restore it on release
    s.rotation = 0;
    s.tint = tint;
    s.blendMode = blendMode;
    s.alpha = 1;
    s.visible = true;
    this.container.addChild(s);
    return s;
  }

  /** Return a sprite to the pool (it is detached and hidden, never destroyed). */
  release(sprite: Sprite) {
    sprite.visible = false;
    this.container.removeChild(sprite);
    const uid = sprite.texture.uid;
    let pool = this._pool.get(uid);
    if (!pool) {
      pool = [];
      this._pool.set(uid, pool);
    }
    pool.push(sprite);
  }

  /** Scale helper: sprite scale that renders the baked texture at `radiusPx`. */
  scaleFor(radiusPx: number): number {
    return radiusPx / TEX_RADIUS;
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
    const glow = this.sprite(this.textures.glow, { tint: color });
    const core = this.sprite(this.textures.core, {});
    const ring = this.sprite(this.textures.ring, {});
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
    const ring = this.sprite(this.textures.ring, { tint: 0xffe2ad });
    const glow = this.sprite(this.textures.glow, { tint: color });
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
    const halo = this.sprite(this.textures.glow, { tint: color });
    const core = this.sprite(this.textures.core, {});
    halo.scale.set(this.scaleFor(radius * 1.9));
    core.scale.set(this.scaleFor(radius * 0.8));
    const trail: Sprite[] = [];
    for (let i = 0; i < trailLength; i += 1) {
      const t = this.sprite(this.textures.glow, { tint: color });
      t.visible = false;
      trail.push(t);
    }
    let traveled = 0;
    let head = { x, y };
    let trailHead = 0; // ring-buffer cursor: oldest sprite is overwritten next
    const allSprites = [halo, core, ...trail];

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
          for (const s of allSprites) this.release(s);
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
    const bar = this.sprite(this.textures.beam, { tint: color });
    const core = this.sprite(this.textures.beam, {});
    for (const s of [bar, core]) {
      s.anchor.set(0, 0.5);
      s.position.set(x, y);
      s.rotation = angle;
    }
    bar.scale.set(length / BEAM_TEX_W, width / BEAM_TEX_H);
    core.scale.set(length / BEAM_TEX_W, (width * 0.45) / BEAM_TEX_H);
    let elapsed = 0;
    return this.spawn({
      update: (dt) => {
        elapsed += dt;
        const k = Math.min(1, elapsed / durationMs);
        bar.alpha = 0.85 * (1 - k);
        core.alpha = 1 - k;
        if (k >= 1) {
          bar.anchor.set(0.5); // restore pool defaults
          core.anchor.set(0.5);
          this.release(bar);
          this.release(core);
          return false;
        }
        return true;
      }
    });
  }

  /** Stop every effect and recycle its sprites on the next frame. */
  destroy() {
    if (this._tick) {
      this.app.ticker.remove(this._tick);
      this._tick = null;
    }
    this.effects = [];
    this.container.destroy({ children: true });
    if (this._textures) {
      for (const tex of Object.values(this._textures)) tex.destroy(true);
      this._textures = null;
    }
  }
}
