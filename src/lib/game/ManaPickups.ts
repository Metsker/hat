import { Container, Graphics } from 'pixi.js';
import { bakeLightTexture, LayeredLight } from './light.js';
import type { Application, Texture } from 'pixi.js';
import type { World } from './World.js';

/**
 * Wave-clear reward orbs for the "waves" gamemode. When a wave is cleared the
 * {@link Waves} director leaves one glowing orb at each portal's spot; the orb
 * then flies to the witch on its own and is absorbed on contact, permanently
 * raising her mana capacity (the conserved ink buffer of ADR-0002, via
 * {@link Brush.addMaxMana}). Drops are a reward for surviving - she no longer has
 * to chase them down, they come to her once the wave is clear.
 *
 * Purely presentation + an auto-collect: it owns the orb markers (world space,
 * behind the actors - the same slot the portals use - so they sit on the floor)
 * and fires `onCollect` the moment an orb reaches the witch. Each orb eases out
 * of rest, homes in on her, then plays a brief swell-and-fade absorb when it
 * arrives. No filters or render targets - the glow is the shared layered-light
 * texture, matching the rest of the dark-level lighting.
 */

const ORB_COLOR = 0xffd24a; // warm mana gold (distinct from the amber cast ink)
const ORB_RADIUS = 16; // px; the solid core dot
const PICKUP_DIST = 64; // px; contact radius at which the orb is absorbed
const ABSORB_MS = 240; // collect flourish: swell + fade before the orb clears
const FLY_ACCEL = 0.0045; // px/ms^2; the orb eases up from rest as it homes in
const FLY_MAX = 1.7; // px/ms; top homing speed (so it zips the last stretch)

interface Orb {
  cx: number; // world centre (mutates as the orb flies toward the witch)
  cy: number;
  container: Container;
  light: LayeredLight;
  speed: number; // current homing speed (px/ms), eased up from 0
  absorbing: number; // ms into the collect flourish, or -1 while still flying
}

export class ManaPickups {
  private world: World;
  private layer: Container; // world-space markers, behind the actors
  private lightTexture: Texture; // we own it; freed in destroy()
  private orbs: Orb[];
  private onCollect: () => void;

  /**
   * @param app
   * @param world      its worldX/worldY is the witch position the orbs home toward
   * @param onCollect  called once when an orb reaches the witch (grant the upgrade)
   */
  constructor(app: Application, world: World, onCollect: () => void) {
    this.world = world;
    this.onCollect = onCollect;
    this.lightTexture = bakeLightTexture(app.renderer);
    this.orbs = [];

    this.layer = new Container();
    // Behind the actors (above the floor + lights), the same slot the gates use,
    // so the witch's sprite passes over an orb as it reaches her.
    world.cameraFront.addChildAt(this.layer, world.cameraFront.getChildIndex(world.entities));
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

    return { cx, cy, container, light, speed: 0, absorbing: -1 };
  }

  /** Fly every orb toward the witch; collect (and grant) any that reach her. */
  update(dtMS: number) {
    if (this.orbs.length === 0) return;
    const px = this.world.worldX;
    const py = this.world.worldY;
    const survivors: Orb[] = [];
    for (const orb of this.orbs) {
      orb.light.update(dtMS);

      if (orb.absorbing >= 0) {
        // Collect flourish: swell outward and fade, then drop the orb.
        orb.absorbing += dtMS;
        const t = orb.absorbing / ABSORB_MS;
        if (t >= 1) {
          orb.container.destroy({ children: true });
          continue; // fully absorbed; do not keep it
        }
        orb.container.scale.set(1 + t * 1.6);
        orb.container.alpha = 1 - t;
        survivors.push(orb);
        continue;
      }

      // Home in on the witch, easing from rest up to a top speed (a gentle magnet).
      const dx = px - orb.cx;
      const dy = py - orb.cy;
      const d = Math.hypot(dx, dy) || 1;
      if (d <= PICKUP_DIST) {
        orb.absorbing = 0; // reached her - start the absorb and grant the upgrade now
        this.onCollect();
        survivors.push(orb);
        continue;
      }
      orb.speed = Math.min(FLY_MAX, orb.speed + FLY_ACCEL * dtMS);
      const step = Math.min(d, orb.speed * dtMS);
      orb.cx += (dx / d) * step;
      orb.cy += (dy / d) * step;
      orb.container.position.set(orb.cx, orb.cy);
      survivors.push(orb);
    }
    this.orbs = survivors;
  }

  /** Wipe all orbs (restart). */
  reset() {
    for (const orb of this.orbs) orb.container.destroy({ children: true });
    this.orbs = [];
  }

  destroy() {
    this.reset();
    this.layer.destroy({ children: true });
    this.lightTexture.destroy(true); // free the baked texture every orb light shared
  }
}
