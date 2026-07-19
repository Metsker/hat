import { Application } from 'pixi.js';
import { FxLayer } from './fx/FxLayer.js';
import { gameState } from './gameState.svelte.js';
import { castUnitsForOrigins } from './spellOrigins.js';
import type { World } from './World.js';
import type { Enemies } from './Enemies.js';
import type { Enemy } from './Enemy.js';
import type { CastUnit } from './types.js';
import type { Point, SpellIR } from '../draw/index.js';

/** An element behavior: receives every fired unit of its element, plus the system. */
export type ElementBehavior = (unit: CastUnit, sys: SpellSystem) => void;

/** Restyling knobs for the shared bolt primitive. */
interface BoltOpts {
  damage?: number;
  pierce?: number;
  // Per-enemy damage decay as the bolt punches through a rank: each enemy deeper
  // takes this fraction of the previous one's hit. 1 = no falloff (the default).
  pierceFalloff?: number;
  // An inert shell carries no damage of its own: it still stops on the first
  // body/wall (or at range) but deals nothing on contact, leaving all the harm
  // to an onDone explosion. Used by the explosive fire/water projectiles.
  inert?: boolean;
  color?: number;
  radius?: number;
  speed?: number;
  knockback?: number;
  onHit?: ((e: Enemy, x: number, y: number) => void) | null;
  onDone?: ((x: number, y: number, hit: boolean) => void) | null;
}

/** One resolved bolt's parameters (computed by bolt(), consumed by singleBolt()). */
interface SingleBoltOpts {
  damage: number;
  pierce: number;
  pierceFalloff: number;
  inert: boolean;
  color: number;
  radius: number;
  speed: number;
  knockback: number;
  onHit: ((e: Enemy, x: number, y: number) => void) | null;
  onDone: ((x: number, y: number, hit: boolean) => void) | null;
  homing: boolean;
  ux: number;
  uy: number;
}

/** Restyling knobs for the shared area-blast primitive. */
interface BlastOpts {
  damage?: number;
  radius?: number;
  at?: Point;
  color?: number;
  knockback?: number;
  // Smooth radial damage falloff (hot core): full at the epicenter, easing to ~0
  // at the rim by 1 - (d/R)^2. Off by default - the blast hits everyone equally.
  falloff?: boolean;
  onHit?: ((e: Enemy) => void) | null;
}

/** A lingering ground zone that ticks over the enemies inside it. */
interface ZoneOpts {
  x: number;
  y: number;
  radius: number;
  durationMs: number;
  color: number;
  tickMs?: number;
  onTick: (e: Enemy) => void;
}

/**
 * Turns Brush barrage units into gameplay: every unit a casting seal fires is
 * routed here (Brush's castHandler) and resolved against the world - enemies,
 * walls, zones - with its visuals on a pooled FxLayer that lives in the world
 * overlay (so effects scroll with the level and sit above the actors).
 *
 * Extensible on two axes, both data-driven from the drawing dictionary:
 *
 * - Elements: each sigil's element id maps to a behavior `(unit, sys)` via
 *   `register()` (see spellBehaviors.js). New elements plug in without
 *   touching Brush or the FX plumbing.
 * - Signs: numeric knobs a sign declares under `semantic.mods` arrive summed
 *   on `unit.ir.mods` and modulate any behavior - split fans bolts out,
 *   pierce lets them punch through, seek makes them home, echo replays the
 *   unit, origin signs add emitters, orbit turns it into a defensive halo. A
 *   new sign authored in the glyph editor with a fresh mods key only needs a
 *   reader here or in Brush.
 *
 * `unit` (from Brush.fireNode): { directed, castId, completesCast,
 * completionDelayMs, resolveEffect, showNodeSpark, origin, at, inside, aim, ir,
 * element, color, radius, distance, speed } - coordinates in world space.
 */

const NODE_SPARK_MS = 260;
const AREA_BLAST_MS = 320;
const AREA_BLAST_SCALE = 2.3;
const BOLT_KNOCKBACK = 300;
const BLAST_KNOCKBACK = 520;

const SPLIT_FAN_DEG = 14; // angular gap between fanned bolts
const SEEK_RANGE = 920; // px; how far a homing bolt looks for prey
const SEEK_TURN = 0.08; // per-frame steering blend toward the target (gentle arc, not a hard turn)
const ECHO_MAX = 3; // echo repeats cap, however many echo signs are stacked
const ECHO_GAP_MS = 380;
const ORBIT_RADIUS = 184; // px around the witch
const ORBIT_SPEED = 2.6; // rad/s
const ORBIT_HIT_COOLDOWN_MS = 450; // per-enemy re-hit window per mote
// Combo enabler: a slowed enemy takes more damage, so a slow trap (water) feeding
// a damage trap (fire/bolt) - the classic OMD tar-then-burn - pays off. Applies
// everywhere, but it is the waves maze where slow zones and damage lanes overlap.
const SLOWED_DAMAGE_BONUS = 1.35;

export class SpellSystem {
  app: Application;
  world: World;
  enemies: Enemies;
  fx: FxLayer;
  behaviors: Map<string, ElementBehavior>;

  constructor(app: Application, world: World, enemies: Enemies) {
    this.app = app;
    this.world = world;
    this.enemies = enemies;
    this.fx = new FxLayer(app, world.overlay);
    this.behaviors = new Map();
  }

  /** Plug in (or override) an element behavior. */
  register(element: string, behavior: ElementBehavior) {
    this.behaviors.set(element, behavior);
  }

  /** Brush castHandler entry point: route the unit through mods + element behavior. */
  handleCast(unit: CastUnit) {
    const mods = unit.ir?.mods ?? {};
    const echoes = Math.min(ECHO_MAX, mods.echo ?? 0);
    const cast = (originUnit: CastUnit) => {
      if ((mods.orbit ?? 0) > 0) {
        this.orbital(originUnit); // orbit overrides the element's normal delivery
        return;
      }
      const behavior = this.behaviors.get(originUnit.element) ?? defaultBehavior;
      behavior(originUnit, this);
    };
    if (unit.resolveEffect ?? true) {
      const originUnits = castUnitsForOrigins(unit, { player: { x: this.world.worldX, y: this.world.worldY } });
      for (const originUnit of originUnits) {
        cast(originUnit);
        // Echo signs replay the whole unit from this origin, staggered.
        for (let i = 1; i <= echoes; i += 1) this.delay(ECHO_GAP_MS * i, () => cast(originUnit));
      }
    }
    if (unit.completesCast) {
      const cleanup = () => this.completeCast(unit.castId);
      const cleanupDelay = (unit.completionDelayMs ?? 0) + ECHO_GAP_MS * echoes;
      if (cleanupDelay > 0) this.delay(cleanupDelay, cleanup);
      else cleanup();
    }
    // The little spark on the wrap node the progress line just consumed.
    if (unit.showNodeSpark ?? true) {
      this.fx.burst({
        x: unit.at.x,
        y: unit.at.y,
        color: unit.color,
        radius: unit.radius * 0.7,
        durationMs: NODE_SPARK_MS
      });
    }
  }

  /** End-of-barrage cleanup for terrain owned by one sealed cast. */
  completeCast(castId: number) {
    this.world.tilemap?.lowerRampartsForOwner(castId);
  }

  /**
   * Hit points one unit deals. The sigil's drawn size (effectScale) is the
   * dominant power knob - bigger sigil, harder hit - with force (signs) a
   * secondary contribution. effectScale spans ~0.85..3 (see config.effectSize).
   */
  damageFor(ir: SpellIR, scale = 1): number {
    const effect = ir?.effectScale ?? 1;
    const force = ir?.force ?? 0;
    return Math.max(1, Math.round((1 + (effect - 1) * 2.8 + force * 1.5) * scale));
  }

  /** Does a wall block this world point (for projectiles)? */
  hitsWall(x: number, y: number): boolean {
    return this.world.tilemap?.isSolidCircle(x, y, 10) ?? false;
  }

  /** Spend spell damage on any breakable walls in a circle; debris-burst each break. */
  damageWalls(x: number, y: number, radius: number, amount: number) {
    const tm = this.world.tilemap;
    if (!tm) return;
    for (const b of tm.damageWallsInCircle(x, y, radius, amount)) {
      this.fx.burst({ x: b.x, y: b.y, color: 0xb9a48c, radius: tm.tilePx * 0.55, durationMs: 300 });
    }
  }

  /**
   * Wall damage is fire's exclusive privilege: only fire is hot enough to scorch
   * and break terrain. Every primitive routes its wall hits through here, so other
   * elements (water splashes, wind shockwaves, light beams, earth boulders) wash
   * over walls without marking them. Flip the element check to broaden it.
   */
  damageWallsFor(unit: CastUnit, x: number, y: number, radius: number, amount: number) {
    if (unit.element !== 'fire') return;
    this.damageWalls(x, y, radius, amount);
  }

  /** Damage one enemy, with the run's kill bookkeeping. Returns true on kill. */
  damageEnemy(enemy: Enemy, amount: number, dirX: number, dirY: number, knockback: number): boolean {
    // A slowed enemy is more vulnerable - the slow-then-hit trap combo.
    const slowed = enemy.slowUntil > this.enemies.elapsedMs;
    const dealt = slowed ? Math.max(1, Math.round(amount * SLOWED_DAMAGE_BONUS)) : amount;
    const killed = enemy.takeDamage(dealt, dirX, dirY, knockback);
    if (killed) gameState.addKill();
    return killed;
  }

  /** Slow (or root, factor 0) an enemy on the horde's clock. */
  applySlow(enemy: Enemy, factor: number, durationMs: number) {
    enemy.slowFactor = factor;
    enemy.slowUntil = this.enemies.elapsedMs + durationMs;
  }

  /** Run `fn` after game-time `ms` (rides the shared FX ticker, not setTimeout). */
  delay(ms: number, fn: () => void) {
    let t = 0;
    this.fx.spawn({
      update: (dt) => {
        t += dt;
        if (t >= ms) {
          fn();
          return false;
        }
        return true;
      }
    });
  }

  /** Nearest live enemy to (x, y) within `range`, or null. */
  nearestEnemy(x: number, y: number, range: number): Enemy | null {
    let best: Enemy | null = null;
    let bestD2 = range * range;
    for (const e of this.enemies.list) {
      if (e.dying) continue;
      const dx = e.x - x;
      const dy = e.y - y;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = e;
      }
    }
    return best;
  }

  /**
   * Shared primitive: damaging projectile(s) from the unit's sigil along its
   * aim. Split signs fan extra bolts; pierce signs let each punch through;
   * seek signs steer them onto the nearest target. Options let element
   * behaviors restyle everything else.
   */
  bolt(
    unit: CastUnit,
    {
      damage = this.damageFor(unit.ir),
      pierce = 0,
      pierceFalloff = 1,
      inert = false,
      color = unit.color,
      radius = unit.radius,
      speed = unit.speed,
      knockback = BOLT_KNOCKBACK,
      onHit = null,
      onDone = null
    }: BoltOpts = {}
  ) {
    const mods = unit.ir?.mods ?? {};
    const count = 1 + (mods.split ?? 0);
    const totalPierce = pierce + (mods.pierce ?? 0);
    const homing = (mods.seek ?? 0) > 0;
    const baseAngle = Math.atan2(unit.aim.y, unit.aim.x);

    for (let i = 0; i < count; i += 1) {
      const offset = (i - (count - 1) / 2) * ((SPLIT_FAN_DEG * Math.PI) / 180);
      const angle = baseAngle + offset;
      this.singleBolt(unit, {
        damage,
        pierce: totalPierce,
        pierceFalloff,
        inert,
        color,
        radius,
        speed,
        knockback,
        onHit,
        onDone,
        homing,
        ux: Math.cos(angle),
        uy: Math.sin(angle)
      });
    }
    // muzzle flash at the sigil
    this.fx.burst({ x: unit.origin.x, y: unit.origin.y, color, radius: radius * 0.9, durationMs: NODE_SPARK_MS });
  }

  singleBolt(
    unit: CastUnit,
    { damage, pierce, pierceFalloff, inert, color, radius, speed, knockback, onHit, onDone, homing, ux, uy }: SingleBoltOpts
  ) {
    let hitsLeft = 1 + pierce;
    let pierced = 0; // enemies already punched through; powers the depth falloff
    const hitIds = new Set<number>(); // an enemy is hit once per bolt, even piercing
    this.fx.projectile({
      x: unit.origin.x,
      y: unit.origin.y,
      ux,
      uy,
      speed,
      distance: unit.distance,
      color,
      radius,
      steer: homing
        ? (x, y, cux, cuy) => {
            const target = this.nearestEnemy(x, y, SEEK_RANGE);
            if (!target) return null;
            const dx = target.x - x;
            const dy = target.y - y;
            const m = Math.hypot(dx, dy) || 1;
            const nx = cux * (1 - SEEK_TURN) + (dx / m) * SEEK_TURN;
            const ny = cuy * (1 - SEEK_TURN) + (dy / m) * SEEK_TURN;
            const nm = Math.hypot(nx, ny) || 1;
            return { ux: nx / nm, uy: ny / nm };
          }
        : null,
      shouldStop: (x, y) => {
        if (!this.hitsWall(x, y)) return false;
        if (!inert) this.damageWallsFor(unit, x, y, radius, damage); // a live fire bolt chips the wall it slams into
        return true;
      },
      onStep: (x, y) => {
        this.enemies.queryCircle(x, y, radius, (e) => {
          if (hitsLeft <= 0 || hitIds.has(e.id)) return;
          hitIds.add(e.id);
          hitsLeft -= 1;
          // An inert shell still registers the contact (so it detonates here) but
          // does no damage itself - its onDone explosion is the sole damage source.
          if (!inert) {
            const dmg = Math.max(1, Math.round(damage * Math.pow(pierceFalloff, pierced)));
            this.damageEnemy(e, dmg, ux, uy, knockback);
            onHit?.(e, x, y);
          }
          pierced += 1;
        });
        return hitsLeft <= 0; // true detonates the bolt here
      },
      onDone
    });
  }

  /** Shared primitive: an in-seal area blast at the unit's inward spot. */
  blast(
    unit: CastUnit,
    {
      damage = this.damageFor(unit.ir, 1.4),
      radius = unit.radius * AREA_BLAST_SCALE,
      at = unit.inside,
      color = unit.color,
      knockback = BLAST_KNOCKBACK,
      falloff = false,
      onHit = null
    }: BlastOpts = {}
  ) {
    const hit: Enemy[] = [];
    this.enemies.queryCircle(at.x, at.y, radius, (e) => hit.push(e));
    const r2 = radius * radius || 1;
    for (const e of hit) {
      const dx = e.x - at.x;
      const dy = e.y - at.y;
      // Hot core: full at the epicenter, easing to ~0 at the rim by 1 - (d/R)^2.
      // Damage and knockback both fade with it. (onHit - e.g. water's drench -
      // still reaches the whole splash.)
      const k = falloff ? 1 - Math.min(1, (dx * dx + dy * dy) / r2) : 1;
      this.damageEnemy(e, Math.max(0, Math.round(damage * k)), dx, dy, knockback * k);
      onHit?.(e);
    }
    this.damageWallsFor(unit, at.x, at.y, radius, damage); // a fire blast also batters any walls it engulfs
    this.fx.burst({ x: at.x, y: at.y, color, radius, durationMs: AREA_BLAST_MS });
  }

  /**
   * Shared primitive: a lingering ground zone that ticks over the enemies
   * inside it (water puddles, consecrations). Pulsing glow visual.
   */
  zone({ x, y, radius, durationMs, color, tickMs = 280, onTick }: ZoneOpts) {
    const glow = this.fx.node(this.fx.contexts.glow, { tint: color });
    glow.position.set(x, y);
    glow.scale.set(this.fx.scaleFor(radius * 1.25));
    let elapsed = 0;
    let tickAcc = 0;
    this.fx.spawn({
      update: (dt) => {
        elapsed += dt;
        tickAcc += dt;
        glow.alpha = 0.3 + 0.14 * Math.sin(elapsed / 160);
        if (tickAcc >= tickMs) {
          tickAcc -= tickMs;
          this.enemies.queryCircle(x, y, radius, (e) => onTick(e));
        }
        if (elapsed >= durationMs) {
          this.fx.release(glow);
          return false;
        }
        return true;
      }
    });
  }

  /**
   * Orbit sign: instead of firing outward, the unit becomes a mote circling
   * the witch for a while, biting whatever it sweeps through.
   */
  orbital(unit: CastUnit) {
    const damage = this.damageFor(unit.ir, 0.8);
    const durationMs = Math.min(9000, Math.max(4000, (unit.ir?.duration ?? 5) * 1000));
    const halo = this.fx.node(this.fx.contexts.glow, { tint: unit.color });
    const core = this.fx.node(this.fx.contexts.core, {});
    halo.scale.set(this.fx.scaleFor(unit.radius * 1.6));
    core.scale.set(this.fx.scaleFor(unit.radius * 0.7));
    // Start from the selected spell origin. With Origin: Wrap this fans motes
    // around the seal; without it, the wrap remains timing/visual only.
    let angle = Math.atan2(unit.origin.y - this.world.worldY, unit.origin.x - this.world.worldX);
    let elapsed = 0;
    const nextHit = new Map<number, number>(); // enemy id -> game-time an orbital may bite it again
    this.fx.spawn({
      update: (dt) => {
        elapsed += dt;
        angle += (ORBIT_SPEED * dt) / 1000;
        const x = this.world.worldX + Math.cos(angle) * ORBIT_RADIUS;
        const y = this.world.worldY + Math.sin(angle) * ORBIT_RADIUS;
        halo.position.set(x, y);
        core.position.set(x, y);
        const fade = Math.min(1, (durationMs - elapsed) / 600);
        halo.alpha = 0.9 * Math.min(1, fade);
        core.alpha = Math.min(1, fade);
        this.enemies.queryCircle(x, y, unit.radius, (e) => {
          const now = this.enemies.elapsedMs;
          if ((nextHit.get(e.id) ?? 0) > now) return;
          nextHit.set(e.id, now + ORBIT_HIT_COOLDOWN_MS);
          this.damageEnemy(e, damage, e.x - this.world.worldX, e.y - this.world.worldY, 360);
        });
        if (elapsed >= durationMs) {
          this.fx.release(halo);
          this.fx.release(core);
          return false;
        }
        return true;
      }
    });
  }

  destroy() {
    this.fx.destroy();
  }
}

/** Aimed -> a bolt; sealed without aim -> blasts inside the wrap. */
export function defaultBehavior(unit: CastUnit, sys: SpellSystem) {
  if (unit.directed) {
    sys.bolt(unit);
  } else {
    sys.blast(unit);
  }
}
