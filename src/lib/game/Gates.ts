import { Container, Graphics } from 'pixi.js';
import { bakeLightTexture, LayeredLight } from './light.js';
import { CELESTIAL_ELEMENTS, ELEMENT_COLORS } from './elements.js';
import type { Application, Texture } from 'pixi.js';
import type { World } from './World.js';
import type { Element, Point } from '../draw/index.js';

/**
 * The wave gates for the "waves" gamemode: glowing portals that drop at random
 * walkable spots across the arena. Each wave the director opens a fresh batch
 * (one for wave 1, more for later waves) and streams that wave's roster in
 * through them. This replaces the old spawn-ring-around-the-player, so the horde
 * pours in from scattered breaches you have to go find and hold.
 *
 * Because a randomly-placed gate is usually off the (much-smaller-than-the-map)
 * viewport, every gate also gets a screen-edge arrow pointing toward it, so it's
 * easy to locate. Two layers: the portal markers live in world space behind the
 * actors (so emerging enemies walk out over the mouth); the pointers live in
 * screen space on top of the stage.
 *
 * Purely presentation + bookkeeping: it owns the markers/pointers and hands out
 * jittered, walkable spawn points around the gates (round-robin) on request.
 */

const BASE_COLOR = 0x14111f; // the dark portal mouth behind the glow
const MIN_PLAYER_DIST_TILES = 6; // never drop a gate on top of the witch
const MIN_GATE_SEP_TILES = 5; // keep gates spread apart
const POINTER_MARGIN = 76; // px the edge arrows sit inside the viewport border (clear of the HUD)
const SPAWN_CLEARANCE = 34; // px a spawn must sit clear of any wall (>= the biggest body's collision radius)

interface Gate {
  cx: number; // world centre of the portal
  cy: number;
  container: Container; // world-space marker (ring + glow + light)
  ring: Graphics;
  disc: Graphics;
  light: LayeredLight;
  pointer: Container; // screen-space edge arrow toward this gate
  element: Element;
  color: number;
  phase: number; // pulse phase offset (ms) so gates throb out of sync
}

interface GateAvoidPoint {
  x: number;
  y: number;
  minDist: number;
}

interface GateArmOptions {
  avoid?: GateAvoidPoint[];
}

export interface GateSpawn extends Point {
  element: Element;
}

export class Gates {
  world: World;
  private app: Application;
  private worldLayer: Container; // portal markers (world space, behind actors)
  private pointerLayer: Container; // edge arrows (screen space, atop the stage)
  private lightTexture: Texture;
  private gates: Gate[];
  private cursor: number; // round-robin index for spawn handout

  constructor(app: Application, world: World) {
    this.app = app;
    this.world = world;
    this.lightTexture = bakeLightTexture(app.renderer); // we own it; freed in destroy()

    this.worldLayer = new Container();
    // Slot the portals directly behind the actors so emerging enemies walk out
    // over the portal mouth (above the floor + lights, below the entities).
    world.cameraFront.addChildAt(this.worldLayer, world.cameraFront.getChildIndex(world.entities));

    // The pointers are screen-space UI: on top of everything the camera scrolls.
    this.pointerLayer = new Container();
    app.stage.addChild(this.pointerLayer);

    this.gates = [];
    this.cursor = 0;
  }

  get activeCount(): number {
    return this.gates.length;
  }

  /** World centres of the currently-open gates - where wave-clear rewards drop. */
  positions(): { cx: number; cy: number }[] {
    return this.gates.map((g) => ({ cx: g.cx, cy: g.cy }));
  }

  /** Open a fresh batch of `count` gates at random walkable spots, clearing the old. */
  arm(count: number, { avoid = [] }: GateArmOptions = {}) {
    this.clear();
    const tm = this.world.tilemap;
    if (!tm) return;
    const placed: { cx: number; cy: number }[] = [];
    // Rotate the celestial cycle by a random offset per batch so a lone gate is
    // not always sun, while a batch of several still fans across distinct types.
    const elementOffset = Math.floor(Math.random() * CELESTIAL_ELEMENTS.length);
    for (let i = 0; i < count; i += 1) {
      const spot = this.pickSpot(placed, avoid);
      if (!spot) continue; // nowhere valid left; just open fewer gates
      placed.push(spot);
      const element = CELESTIAL_ELEMENTS[(i + elementOffset) % CELESTIAL_ELEMENTS.length] ?? 'sun';
      this.gates.push(this.makeGate(spot.cx, spot.cy, tm.tilePx, element));
    }
    this.cursor = 0;
  }

  /** A random walkable tile centre, clear of the witch and other gates; relaxes if cramped. */
  private pickSpot(
    placed: { cx: number; cy: number }[],
    avoid: GateAvoidPoint[]
  ): { cx: number; cy: number } | null {
    const tm = this.world.tilemap;
    if (!tm) return null;
    const t = tm.tilePx;
    const px = this.world.worldX;
    const py = this.world.worldY;
    for (let relax = 0; relax < 3; relax += 1) {
      const minPlayer = MIN_PLAYER_DIST_TILES * t * (1 - relax * 0.4); // ease off the witch on later passes
      const minSep = relax >= 2 ? 0 : MIN_GATE_SEP_TILES * t; // drop separation on the last pass
      for (let a = 0; a < 60; a += 1) {
        const tx = 1 + Math.floor(Math.random() * (tm.width - 2));
        const ty = 1 + Math.floor(Math.random() * (tm.height - 2));
        if (!tm.isWalkableTile(tx, ty)) continue;
        const cx = (tx + 0.5) * t;
        const cy = (ty + 0.5) * t;
        if (tm.isSolidCircle(cx, cy, SPAWN_CLEARANCE)) continue; // keep the mouth clear of walls
        if (Math.hypot(cx - px, cy - py) < minPlayer) continue;
        if (placed.some((s) => Math.hypot(cx - s.cx, cy - s.cy) < minSep)) continue;
        if (avoid.some((s) => Math.hypot(cx - s.x, cy - s.y) < s.minDist)) continue;
        return { cx, cy };
      }
    }
    return null;
  }

  private makeGate(cx: number, cy: number, t: number, element: Element): Gate {
    const ringR = t * 0.7;
    const color = ELEMENT_COLORS[element];

    const container = new Container();
    container.position.set(cx, cy);

    const base = new Graphics();
    base.circle(0, 0, ringR).fill({ color: BASE_COLOR, alpha: 0.85 });

    const disc = new Graphics();
    disc.circle(0, 0, ringR * 0.92).fill({ color: 0xffffff });
    disc.blendMode = 'add';
    disc.tint = color;

    const ring = new Graphics();
    ring.circle(0, 0, ringR).stroke({ width: Math.max(4, t * 0.07), color: 0xffffff });
    ring.tint = color;

    const light = new LayeredLight(this.lightTexture, {
      color,
      radius: t * 1.7,
      intensity: 0.9,
      flicker: 0.12
    });

    // Back to front: glow pool, dark mouth, inner glow, stone rim.
    container.addChild(light.container, base, disc, ring);
    this.worldLayer.addChild(container);

    const pointer = this.makePointer(color);
    this.pointerLayer.addChild(pointer);

    return { cx, cy, container, ring, disc, light, pointer, element, color, phase: ((cx * 13 + cy * 17) | 0) % 1000 };
  }

  /** A glowing chevron pointing along +x; rotated each frame toward its gate. */
  private makePointer(color: number): Container {
    const c = new Container();
    const glow = new Graphics();
    glow.poly([40, 0, -18, -26, -18, 26]).fill({ color: 0xffffff });
    glow.blendMode = 'add';
    glow.tint = color;
    glow.alpha = 0.45;
    const head = new Graphics();
    head.poly([32, 0, -12, -19, -12, 19]).fill({ color: 0xffffff });
    head.tint = color;
    const core = new Graphics();
    core.poly([22, 0, -4, -9, -4, 9]).fill({ color: 0xeaf2ff }); // bright tip so it reads on dark floor
    c.addChild(glow, head, core);
    c.visible = false; // shown only while its gate is off-screen
    return c;
  }

  /** A jittered, walkable spawn point around the next gate (round-robin). */
  nextSpawn(): GateSpawn | null {
    if (this.gates.length === 0) return null;
    const g = this.gates[this.cursor % this.gates.length];
    this.cursor += 1;
    const p = this.jitter(g);
    return { ...p, element: g.element };
  }

  /** Spread spawns around a gate so a beat of arrivals doesn't fully stack. */
  private jitter(g: Gate): Point {
    const tm = this.world.tilemap;
    const t = tm?.tilePx ?? 96;
    for (let a = 0; a < 8; a += 1) {
      const ang = Math.random() * Math.PI * 2;
      const r = Math.random() * 0.8 * t;
      const x = g.cx + Math.cos(ang) * r;
      const y = g.cy + Math.sin(ang) * r;
      if (!tm) return { x, y };
      // Reject points whose body would clip a wall - not just the tile centre.
      if (!tm.isSolidCircle(x, y, SPAWN_CLEARANCE)) return { x, y };
    }
    return { x: g.cx, y: g.cy }; // gate centre is clearance-checked at placement
  }

  /** Breathe the portals and park each off-screen gate's arrow on the viewport rim. */
  update(dtMS: number) {
    const cam = this.world.camera.position;
    const sc = this.app.screen;
    for (const g of this.gates) {
      g.light.update(dtMS);
      g.phase += dtMS;
      const pulse = 0.5 + 0.5 * Math.sin(g.phase * 0.004);
      g.disc.alpha = 0.18 + 0.22 * pulse;
      g.ring.alpha = 0.8 + 0.2 * pulse;
      this.layoutPointer(g, cam.x, cam.y, sc.width, sc.height, pulse);
    }
  }

  /**
   * Place a gate's pointer. The gate's screen position is its world point plus
   * the camera offset; when that falls outside the viewport (inset by a margin),
   * the arrow is clamped to the border along the line from screen centre and
   * aimed outward. On-screen gates need no arrow - the glowing portal shows.
   */
  private layoutPointer(g: Gate, camX: number, camY: number, w: number, h: number, pulse: number) {
    const sx = g.cx + camX;
    const sy = g.cy + camY;
    const halfW = w / 2;
    const halfH = h / 2;
    const dx = sx - halfW;
    const dy = sy - halfH;
    const bx = halfW - POINTER_MARGIN;
    const by = halfH - POINTER_MARGIN;
    if (Math.abs(dx) <= bx && Math.abs(dy) <= by) {
      g.pointer.visible = false; // gate is comfortably in view
      return;
    }
    const scale = Math.min(bx / (Math.abs(dx) || 1e-3), by / (Math.abs(dy) || 1e-3));
    g.pointer.visible = true;
    g.pointer.position.set(halfW + dx * scale, halfH + dy * scale);
    g.pointer.rotation = Math.atan2(dy, dx);
    g.pointer.alpha = 0.65 + 0.35 * pulse;
  }

  /** Tear down the current batch of gates (markers + pointers). */
  private clear() {
    for (const g of this.gates) {
      g.container.destroy({ children: true }); // destroys the marker + its light container
      g.pointer.destroy({ children: true });
    }
    this.gates = [];
  }

  /** Seal everything (restart); the director re-arms for the next wave. */
  reset() {
    this.clear();
    this.cursor = 0;
  }

  destroy() {
    this.clear();
    this.worldLayer.destroy({ children: true });
    this.pointerLayer.destroy({ children: true });
    this.lightTexture.destroy(true); // free the baked texture every gate light shared
  }
}
