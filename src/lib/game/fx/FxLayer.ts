import { Application, Container, Graphics, Sprite, Texture, Ticker } from 'pixi.js';
import { makeBeam } from './beam.js';
import type { BeamHandle } from './beam.js';
import type { BLEND_MODES } from 'pixi.js';

/** A live effect: ticked once per frame, returns false when finished. */
export interface FxEffect {
  update(dtMS: number): boolean;
}

/** The baked-once shared white textures, tinted per use. */
interface FxTextures {
  glow: Texture;
  core: Texture;
}

/** An expanding, fading blast. */
interface BurstOpts {
  x: number;
  y: number;
  color: number;
  radius: number;
  durationMs?: number;
}

/** A one-shot activation/shockwave glow pulse. */
interface PulseRingOpts {
  x: number;
  y: number;
  radius: number;
  color?: number;
  durationMs?: number;
}

/** A one-shot glow that follows a closed polygon/path. */
interface PulseShapeOpts {
  points: { x: number; y: number }[];
  color: number;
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
 * drawn from a pool and recycled. Most effect art is baked once into shared white
 * textures (tinted per use):
 *
 *   glow - a soft radial falloff disc (halos, trails, blasts)
 *   core - a hot, near-solid disc (projectile cores, flash centres)
 *
 * Large circular pulses use the soft glow texture only - no stroked rings - so
 * spell ticks do not flash harsh outlines over the whole room.
 *
 * Extensible: `spawn(effect)` accepts any object with `update(dtMS) -> boolean`
 * (false = finished). The built-in helpers (burst, pulseRing, projectile) are
 * prefab effects composed of pooled sprites; new effect types follow the same
 * shape and reuse the pool via `sprite()`/`release()`.
 */

const TEX_RADIUS = 32; // px radius the white textures are baked at
const GLOW_STEPS = 5; // alpha rings in the soft falloff

export class FxLayer {
  app: Application;
  container: Container;
  effects: FxEffect[];
  private _pool: Map<number, Sprite[]>; // textureUid -> Sprite[]
  private _beamPool: BeamHandle[]; // recycled solar-lance meshes
  private _beamSeed: number; // per-beam phase counter (varies overlapping shots)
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
    this._beamPool = [];
    this._beamSeed = 0;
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

    this._textures = {
      glow: this.app.renderer.generateTexture({ target: glowG, antialias: true }),
      core: this.app.renderer.generateTexture({ target: coreG, antialias: true })
    };
    glowG.destroy();
    coreG.destroy();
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

  /** An expanding, fading blast: tinted glow + white core, no stroked ring. */
  burst({ x, y, color, radius, durationMs = 260 }: BurstOpts): FxEffect {
    const glow = this.sprite(this.textures.glow, { tint: color });
    const core = this.sprite(this.textures.core, {});
    glow.position.set(x, y);
    core.position.set(x, y);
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
        if (k >= 1) {
          this.release(glow);
          this.release(core);
          return false;
        }
        return true;
      }
    });
  }

  /** A one-shot activation pulse: expanding glow only, no stroked ring. */
  pulseRing({ x, y, radius, color = 0xffb74d, durationMs = 480 }: PulseRingOpts): FxEffect {
    const glow = this.sprite(this.textures.glow, { tint: color });
    glow.position.set(x, y);
    let elapsed = 0;
    return this.spawn({
      update: (dt) => {
        elapsed += dt;
        const k = Math.min(1, elapsed / durationMs);
        const r = radius * (1 + k * 0.7);
        glow.scale.set(this.scaleFor(r));
        glow.alpha = 0.5 * (1 - k);
        if (k >= 1) {
          this.release(glow);
          return false;
        }
        return true;
      }
    });
  }

  /** A one-shot activation pulse that mirrors a wrap path with filled SVG/Graphics glow. */
  pulseShape({ points, color, durationMs = 480 }: PulseShapeOpts): FxEffect {
    if (points.length < 2) {
      const p = points[0] ?? { x: 0, y: 0 };
      return this.pulseRing({ x: p.x, y: p.y, radius: 32, color, durationMs });
    }
    let cx = 0;
    let cy = 0;
    for (const p of points) {
      cx += p.x;
      cy += p.y;
    }
    cx /= points.length;
    cy /= points.length;

    const g = new Graphics();
    const local = points.flatMap((p) => [p.x - cx, p.y - cy]);
    if (points.length >= 3) {
      g.poly(local, true).fill({ color: 0xffffff, alpha: 0.34 });
    } else {
      g.moveTo(local[0], local[1]).lineTo(local[2], local[3]).stroke({ width: 36, color: 0xffffff, alpha: 0.3, cap: 'round' });
    }
    g.position.set(cx, cy);
    g.tint = color;
    g.blendMode = 'add';
    this.container.addChild(g);

    let elapsed = 0;
    return this.spawn({
      update: (dt) => {
        elapsed += dt;
        const k = Math.min(1, elapsed / durationMs);
        g.scale.set(1 + k * 0.18);
        g.alpha = 0.55 * (1 - k);
        if (k >= 1) {
          g.destroy();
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

  /**
   * A solar-lance beam from (x, y) along `angle`: a white-hot core inside a
   * tinted bloom that tapers to a point, with energy streaming outward and a
   * shock front that lances to the tip as it ignites, then fades in place.
   * Drawn by a pooled custom-shader mesh (see beam.ts); `width` is the full
   * bloom width, matching the lane the shot actually damages.
   */
  beam({ x, y, angle, length, width = 18, color, durationMs = 240 }: BeamOpts): FxEffect {
    const handle = this._beamPool.pop() ?? makeBeam();
    const { mesh, uniforms } = handle;
    mesh.position.set(x, y);
    mesh.rotation = angle;
    mesh.scale.set(length, width);
    mesh.visible = true;
    this.container.addChild(mesh);

    this._beamSeed += 1;
    uniforms.uSeed = (this._beamSeed % 256) / 256;
    uniforms.uTime = (this._beamSeed % 97) * 0.137; // vary the flow phase per shot
    uniforms.uProgress = 0;
    uniforms.uBeamColor[0] = ((color >> 16) & 0xff) / 255;
    uniforms.uBeamColor[1] = ((color >> 8) & 0xff) / 255;
    uniforms.uBeamColor[2] = (color & 0xff) / 255;

    let elapsed = 0;
    return this.spawn({
      update: (dt) => {
        elapsed += dt;
        const k = Math.min(1, elapsed / durationMs);
        uniforms.uTime += dt / 1000;
        uniforms.uProgress = k;
        if (k >= 1) {
          mesh.visible = false;
          this.container.removeChild(mesh);
          this._beamPool.push(handle);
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
    for (const beam of this._beamPool) beam.destroy();
    this._beamPool = [];
    this.container.destroy({ children: true });
    if (this._textures) {
      for (const tex of Object.values(this._textures)) tex.destroy(true);
      this._textures = null;
    }
  }
}
