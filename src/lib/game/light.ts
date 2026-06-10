import { Container, Graphics, Sprite } from 'pixi.js';
import type { Renderer, Texture } from 'pixi.js';

/**
 * Node-glow-style layered light. The cast-node bloom (Brush.NODE_GLOW_STEPS)
 * reads so well because it is not one smooth disc but several additive copies of
 * the same soft shape stacked at shrinking scale and rising alpha: a broad faint
 * wash, a mid halo, and a tight bright core. This module carries that same look
 * on a movable emitter so the witch's lantern, wall torches, and candles all
 * glow with a layered pool of light instead of a flat radial fade.
 *
 * Cost is negligible: every light shares one baked radial texture, so all their
 * layers batch into a couple of additive draw calls - no filters, no render
 * targets, matching the rest of the dark-level lighting.
 */

export interface LightStep {
  /** Layer radius as a fraction of the light's full radius (1 = outermost). */
  scale: number;
  /** Additive alpha of this layer at rest (before the overall intensity/flicker). */
  alpha: number;
}

/**
 * The default stack: outermost faint wash -> mid halo -> bright tight core. Same
 * philosophy as Brush's NODE_GLOW_STEPS, retuned for a light pool rather than a
 * dot. Stacked additively over the dark floor they sum into a concentrated core
 * inside a soft halo - the layered look. Tune scales/alphas to taste.
 */
export const LIGHT_LAYERS: readonly LightStep[] = [
  { scale: 1.0, alpha: 0.1 }, // broad outer wash - defines the lit radius
  { scale: 0.6, alpha: 0.16 }, // mid halo
  { scale: 0.28, alpha: 0.26 } // bright tight core
];

const TEX_R = 128; // px; resolution the soft radial falloff is baked at

/**
 * Bake the soft radial-falloff texture every light shares. Many concentric
 * discs, large to small, each a faint fill that alpha-stacks toward the centre:
 * with enough thin steps the overlaps blend into a smooth pool, not the visible
 * rings a few fat steps would leave. Baked once, so the step count is free. The
 * caller owns the returned texture and must destroy it.
 */
export function bakeLightTexture(renderer: Renderer): Texture {
  const r = TEX_R;
  const g = new Graphics();
  const steps = 64;
  for (let i = steps; i >= 1; i -= 1) {
    g.circle(r, r, (r * i) / steps).fill({ color: 0xffffff, alpha: 0.03 });
  }
  const texture = renderer.generateTexture({ target: g, antialias: true });
  g.destroy();
  return texture;
}

export interface LayeredLightOptions {
  /** Tint of the glow (warm amber for fire-lit sources). */
  color: number;
  /** Radius in px of the outermost layer - the size of the lit pool. */
  radius: number;
  /** Overall brightness: the light's container alpha at rest. Default 1. */
  intensity?: number;
  /** Layer stack; defaults to {@link LIGHT_LAYERS}. */
  layers?: readonly LightStep[];
  /** Flicker depth as a fraction of intensity (0 = steady flame). Default 0. */
  flicker?: number;
  /** Starting flicker phase in ms, so neighbouring lights wobble out of sync. */
  phase?: number;
}

/**
 * A layered additive light: one Container holding several copies of the shared
 * radial texture at decreasing scale / rising alpha. Position the `container`
 * where the light should sit; call {@link update} each frame to flicker it.
 */
export class LayeredLight {
  readonly container: Container;
  private readonly intensity: number;
  private readonly flickerDepth: number;
  private phase: number;

  constructor(texture: Texture, opts: LayeredLightOptions) {
    const { color, radius, intensity = 1, layers = LIGHT_LAYERS, flicker = 0, phase = 0 } = opts;
    this.intensity = intensity;
    this.flickerDepth = flicker;
    this.phase = phase;

    const texR = texture.width / 2; // baked square texture: half-width = its radius
    const c = new Container();
    for (const step of layers) {
      const s = new Sprite(texture);
      s.anchor.set(0.5);
      s.blendMode = 'add';
      s.tint = color;
      s.alpha = step.alpha;
      s.scale.set((radius * step.scale) / texR);
      c.addChild(s);
    }
    c.alpha = intensity; // overall brightness; flicker rides on top of this
    this.container = c;
  }

  /**
   * Advance the flame flicker by this frame's delta. Two slow, out-of-phase
   * sines (no RNG) wobble the whole light's alpha a touch so it feels alive
   * without pulsing distractingly. Steady lights (flicker 0) skip the work.
   */
  update(elapsedMS: number) {
    if (this.flickerDepth <= 0) return;
    this.phase += elapsedMS;
    const flick = 0.5 + 0.5 * Math.sin(this.phase * 0.011) * Math.cos(this.phase * 0.023);
    this.container.alpha = this.intensity * (1 - this.flickerDepth + this.flickerDepth * flick);
  }

  destroy() {
    this.container.destroy({ children: true });
  }
}
