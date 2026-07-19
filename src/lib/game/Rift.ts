import { Container, Graphics } from 'pixi.js';
import { bakeLightTexture, LayeredLight } from './light.js';
import { gameState } from './gameState.svelte.js';
import type { Application, Texture } from 'pixi.js';
import type { World } from './World.js';
import type { Enemy } from './Enemy.js';
import type { EnemyObjective } from './Enemies.js';
import type { Point } from '../draw/index.js';

/**
 * The rift: the fixed point the witch defends in the "waves" gamemode. The horde
 * from the {@link Gates} paths to it (it is the enemies' flow-field objective);
 * each enemy that reaches it is a *leak* that docks one point of integrity and is
 * consumed - it passed through, so there is no kill. When integrity hits zero the
 * run is over. This replaces "survive at the witch": the witch can fall and
 * respawn, but the rift going dark is the loss (see ADR-0005 / design.md s15).
 *
 * Rendered in the same vocabulary as the rest of the dark level - a shared baked
 * radial {@link LayeredLight} pool that DIMS as integrity falls and goes dark on
 * collapse, under a dark mouth, an additive core, a stone rim, and an integrity
 * arc. No filters or render targets; all tunable constants below.
 */

const RIFT_RADIUS = 46; // px; the body a leak tests contact against
const RIFT_AGGRO_RANGE = 260; // px; inside this the witch pulls enemies off the rift onto her
const RIFT_COLOR = 0x8f6fff; // arcane violet (distinct from the blue gates and gold orbs)
const RING_COLOR = 0xc6b3ff; // pale violet rim + integrity arc
const DANGER_COLOR = 0xff5d6c; // arc + core when the rift is failing
const BASE_COLOR = 0x120f1f; // the dark mouth behind the glow
const LIGHT_RADIUS = 360; // px; a broad pool so the rift lights the ground it sits on
const LIGHT_INTENSITY = 1.05; // brightness at full integrity (scaled down as it falls)
const DANGER_FRAC = 0.34; // integrity fraction below which the rift reads as "failing"
const LEAK_FLASH_MS = 440; // a red shock ring expands from the rift on each leak

export interface RiftOptions {
  integrity: number;
  onLeak: (enemy: Enemy) => void; // consume the enemy that reached the rift
  onBreak: () => void; // integrity hit zero - end the run
}

export class Rift {
  integrity: number;
  maxIntegrity: number;
  private container: Container;
  private lightTexture: Texture;
  private light: LayeredLight;
  private disc: Graphics; // additive inner glow, tinted
  private arc: Graphics; // integrity arc
  private flash: Graphics; // red shock ring on a leak
  private onLeak: (enemy: Enemy) => void;
  private onBreak: () => void;
  private pulse = 0;
  private scaleT = 1; // current scale, eased back to 1 after a leak punch
  private flashT = 0; // ms left in the current leak flash
  private broken = false;

  constructor(app: Application, world: World, at: Point, opts: RiftOptions) {
    this.integrity = opts.integrity;
    this.maxIntegrity = opts.integrity;
    this.onLeak = opts.onLeak;
    this.onBreak = opts.onBreak;
    this.lightTexture = bakeLightTexture(app.renderer); // owned here; freed in destroy()

    this.container = new Container();
    this.container.position.set(at.x, at.y);

    // Steady light (flicker 0) so update() never overwrites the alpha we drive from integrity.
    this.light = new LayeredLight(this.lightTexture, {
      color: RIFT_COLOR,
      radius: LIGHT_RADIUS,
      intensity: LIGHT_INTENSITY,
      flicker: 0
    });

    const base = new Graphics();
    base.circle(0, 0, RIFT_RADIUS).fill({ color: BASE_COLOR, alpha: 0.9 });

    this.disc = new Graphics();
    this.disc.circle(0, 0, RIFT_RADIUS * 0.9).fill({ color: 0xffffff });
    this.disc.blendMode = 'add';
    this.disc.tint = RIFT_COLOR;

    const rim = new Graphics();
    rim.circle(0, 0, RIFT_RADIUS).stroke({ width: 5, color: 0xffffff });
    rim.tint = RING_COLOR;

    this.arc = new Graphics();
    this.flash = new Graphics();
    this.flash.blendMode = 'add';
    this.flash.visible = false;

    // Back to front: glow pool, dark mouth, inner glow, stone rim, integrity arc, leak flash.
    this.container.addChild(this.light.container, base, this.disc, rim, this.arc, this.flash);
    // Behind the actors (above the floor + lights), the slot the gates use, so the
    // witch and emerging enemies pass over the rift mouth.
    world.cameraFront.addChildAt(this.container, world.cameraFront.getChildIndex(world.entities));

    this.redrawArc();
    gameState.setRift(this.integrity, this.maxIntegrity);
  }

  get x(): number {
    return this.container.x;
  }
  get y(): number {
    return this.container.y;
  }

  /** The horde objective: enemies path here and leak on contact. */
  objective(): EnemyObjective {
    const rift = this;
    return {
      x: this.container.x,
      y: this.container.y,
      radius: RIFT_RADIUS,
      aggroRange: RIFT_AGGRO_RANGE,
      ignorePlayer: true, // PATCH (waves trial): enemies can't target the witch - remove to restore aggro
      hitCooldownMs: 0, // a leak consumes the enemy, so there is never a repeat hit
      get active() {
        return !rift.broken && rift.integrity > 0;
      },
      onDamage(_amount: number, enemy: Enemy) {
        rift.leak(enemy);
      }
    };
  }

  /** An enemy reached the rift: consume it and dock one point of integrity. */
  private leak(enemy: Enemy) {
    if (this.broken) return;
    this.onLeak(enemy);
    this.integrity = Math.max(0, this.integrity - 1);
    this.scaleT = 1.16; // a punch on the hit, eased back in update()
    this.flashT = LEAK_FLASH_MS; // and a red shock ring so the leak reads
    this.redrawArc();
    gameState.setRift(this.integrity, this.maxIntegrity);
    if (this.integrity === 0) {
      this.broken = true;
      this.onBreak();
    }
  }

  update(dtMS: number) {
    this.pulse += dtMS;
    const frac = this.maxIntegrity > 0 ? this.integrity / this.maxIntegrity : 0;
    const wobble = 0.85 + 0.15 * Math.sin(this.pulse * 0.004);
    // Dim the pool as integrity falls; a broken rift goes dark.
    this.light.container.alpha = this.broken ? 0 : LIGHT_INTENSITY * (0.18 + 0.82 * frac) * wobble;
    this.disc.alpha = this.broken ? 0.04 : (0.28 + 0.5 * frac) * wobble;
    this.disc.tint = frac <= DANGER_FRAC ? DANGER_COLOR : RIFT_COLOR;
    // Ease the leak punch back to rest.
    this.scaleT += (1 - this.scaleT) * Math.min(1, dtMS * 0.012);
    this.container.scale.set(this.scaleT);

    // Leak flash: a red ring that expands and fades from the rift.
    if (this.flashT > 0) {
      this.flashT = Math.max(0, this.flashT - dtMS);
      const k = this.flashT / LEAK_FLASH_MS; // 1 -> 0
      const rr = RIFT_RADIUS * (1 + (1 - k) * 2.2);
      this.flash.clear();
      this.flash.circle(0, 0, rr).stroke({ width: 3 + 7 * k, color: DANGER_COLOR, alpha: 0.7 * k });
      this.flash.visible = true;
    } else if (this.flash.visible) {
      this.flash.clear();
      this.flash.visible = false;
    }
  }

  private redrawArc() {
    const frac = this.maxIntegrity > 0 ? this.integrity / this.maxIntegrity : 0;
    const color = frac <= DANGER_FRAC ? DANGER_COLOR : RING_COLOR;
    this.arc.clear();
    this.arc
      .arc(0, 0, RIFT_RADIUS + 11, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac)
      .stroke({ width: 6, color, alpha: 0.95, cap: 'round' });
  }

  destroy() {
    this.container.destroy({ children: true }); // frees the light container too
    this.lightTexture.destroy(true); // free the baked texture the light shared
  }
}
