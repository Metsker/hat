import { Container, Graphics } from 'pixi.js';
import { bakeLightTexture, LayeredLight } from './light.js';
import type { Application, Texture } from 'pixi.js';
import type { World } from './World.js';

/**
 * Wave-clear reward orbs for the "waves" gamemode. When a wave is cleared the
 * {@link Waves} director leaves one glowing orb at each portal's spot; the witch
 * collects it by walking over it, which permanently raises her mana capacity (the
 * conserved ink buffer of ADR-0002, via {@link Brush.addMaxMana}). Drops are a
 * reward for surviving and a reason to sweep the map between waves.
 *
 * Purely presentation + a proximity pickup: it owns the orb markers (world space,
 * behind the actors - the same slot the portals use - so they sit on the floor)
 * and fires `onCollect` once per orb the moment the player reaches one. Each orb
 * bobs and glows while waiting, then plays a brief swell-and-fade absorb when
 * grabbed before it clears. No filters or render targets - the glow is the shared
 * layered-light texture, matching the rest of the dark-level lighting.
 */

const ORB_COLOR = 0xffd24a; // warm mana gold (distinct from the amber cast ink)
const ORB_RADIUS = 16; // px; the solid core dot
const PICKUP_DIST = 70; // px; how near the witch must get to collect (< one tile)
const BOB_AMP = 7; // px; vertical bob while waiting
const BOB_HZ = 0.0024; // bob angular speed (radians per ms)
const ABSORB_MS = 240; // collect flourish: swell + fade before the orb clears
const POINTER_MARGIN = 84; // px the edge arrow sits inside the viewport border

interface Orb {
  cx: number; // world centre
  cy: number;
  container: Container;
  light: LayeredLight;
  pointer: Container; // screen-space edge arrow toward this orb when off-screen
  phase: number; // bob/pulse phase offset (ms) so orbs aren't in lockstep
  absorbing: number; // ms into the collect flourish, or -1 while still waiting
}

export class ManaPickups {
  private world: World;
  private app: Application;
  private layer: Container; // world-space markers, behind the actors
  private pointerLayer: Container; // screen-space edge arrows, atop the stage
  private lightTexture: Texture; // we own it; freed in destroy()
  private orbs: Orb[];
  private onCollect: () => void;

  /**
   * @param app
   * @param world      its worldX/worldY is the witch position the pickup tests against
   * @param onCollect  called once when the witch reaches an orb (grant the upgrade)
   */
  constructor(app: Application, world: World, onCollect: () => void) {
    this.world = world;
    this.app = app;
    this.onCollect = onCollect;
    this.lightTexture = bakeLightTexture(app.renderer);
    this.orbs = [];

    this.layer = new Container();
    // Behind the actors (above the floor + lights), the same slot the gates use,
    // so the witch's sprite passes over an orb as she collects it.
    world.cameraFront.addChildAt(this.layer, world.cameraFront.getChildIndex(world.entities));
    // Edge arrows are screen-space UI on top of the scrolling world (like the gates').
    this.pointerLayer = new Container();
    app.stage.addChild(this.pointerLayer);
  }

  /** Leave a reward orb at each given world spot (the portals just cleared). */
  dropAt(spots: { cx: number; cy: number }[]) {
    for (const s of spots) this.orbs.push(this.makeOrb(s.cx, s.cy));
  }

  private makeOrb(cx: number, cy: number): Orb {
    const container = new Container();
    container.position.set(cx, cy);

    const glow = new Graphics();
    glow.circle(0, 0, ORB_RADIUS * 1.7).fill({ color: 0xffffff });
    glow.blendMode = 'add';
    glow.tint = ORB_COLOR;
    glow.alpha = 0.5;

    const core = new Graphics();
    core.circle(0, 0, ORB_RADIUS).fill({ color: 0xfff3c8 }); // bright pale-gold centre
    core.circle(0, 0, ORB_RADIUS).stroke({ width: 2.5, color: ORB_COLOR });

    const light = new LayeredLight(this.lightTexture, {
      color: ORB_COLOR,
      radius: ORB_RADIUS * 6,
      intensity: 0.8,
      flicker: 0.1
    });

    // Back to front: light pool, additive bloom, solid core.
    container.addChild(light.container, glow, core);
    this.layer.addChild(container);

    const pointer = this.makePointer();
    this.pointerLayer.addChild(pointer);

    return { cx, cy, container, light, pointer, phase: ((cx * 13 + cy * 29) | 0) % 1000, absorbing: -1 };
  }

  /** A small gold chevron pointing along +x; rotated each frame toward its orb. */
  private makePointer(): Container {
    const c = new Container();
    const glow = new Graphics();
    glow.poly([34, 0, -14, -22, -14, 22]).fill({ color: 0xffffff });
    glow.blendMode = 'add';
    glow.tint = ORB_COLOR;
    glow.alpha = 0.4;
    const head = new Graphics();
    head.poly([26, 0, -10, -15, -10, 15]).fill({ color: 0xffffff });
    head.tint = ORB_COLOR;
    const core = new Graphics();
    core.poly([18, 0, -3, -7, -3, 7]).fill({ color: 0xfff3c8 });
    c.addChild(glow, head, core);
    c.visible = false; // shown only while its orb is off-screen
    return c;
  }

  /** Park an orb's arrow on the viewport rim when the orb is off-screen; else hide it. */
  private layoutPointer(orb: Orb) {
    const cam = this.world.camera.position;
    const sc = this.app.screen;
    const z = this.world.zoom; // orb world pos -> screen accounts for camera zoom
    const halfW = sc.width / 2;
    const halfH = sc.height / 2;
    const dx = orb.cx * z + cam.x - halfW;
    const dy = orb.cy * z + cam.y - halfH;
    const bx = halfW - POINTER_MARGIN;
    const by = halfH - POINTER_MARGIN;
    if (Math.abs(dx) <= bx && Math.abs(dy) <= by) {
      orb.pointer.visible = false; // orb is comfortably in view
      return;
    }
    const scale = Math.min(bx / (Math.abs(dx) || 1e-3), by / (Math.abs(dy) || 1e-3));
    orb.pointer.visible = true;
    orb.pointer.position.set(halfW + dx * scale, halfH + dy * scale);
    orb.pointer.rotation = Math.atan2(dy, dx);
  }

  /** Animate every orb; collect (and grant) any the witch has reached this frame. */
  update(dtMS: number) {
    if (this.orbs.length === 0) return;
    const px = this.world.worldX;
    const py = this.world.worldY;
    const survivors: Orb[] = [];
    for (const orb of this.orbs) {
      orb.phase += dtMS;
      orb.light.update(dtMS);

      if (orb.absorbing >= 0) {
        // Collect flourish: swell outward and fade, then drop the orb.
        orb.absorbing += dtMS;
        orb.pointer.visible = false; // collected - no arrow
        const t = orb.absorbing / ABSORB_MS;
        if (t >= 1) {
          orb.container.destroy({ children: true });
          orb.pointer.destroy({ children: true });
          continue; // fully absorbed; do not keep it
        }
        orb.container.scale.set(1 + t * 1.6);
        orb.container.alpha = 1 - t;
        survivors.push(orb);
        continue;
      }

      // Waiting: bob gently and watch for the witch; the arrow tracks it if off-screen.
      orb.container.position.set(orb.cx, orb.cy + Math.sin(orb.phase * BOB_HZ) * BOB_AMP);
      this.layoutPointer(orb);
      if (Math.hypot(orb.cx - px, orb.cy - py) <= PICKUP_DIST) {
        orb.absorbing = 0; // reached - start the absorb and grant the upgrade now
        this.onCollect();
      }
      survivors.push(orb);
    }
    this.orbs = survivors;
  }

  /** Wipe all orbs (restart). */
  reset() {
    for (const orb of this.orbs) {
      orb.container.destroy({ children: true });
      orb.pointer.destroy({ children: true });
    }
    this.orbs = [];
  }

  destroy() {
    this.reset();
    this.layer.destroy({ children: true });
    this.pointerLayer.destroy({ children: true });
    this.lightTexture.destroy(true); // free the baked texture every orb light shared
  }
}
