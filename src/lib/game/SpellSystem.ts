import { Application, Container, Graphics } from 'pixi.js';
import { FxLayer } from './fx/FxLayer.js';
import { gameState } from './gameState.svelte.js';
import { CELESTIAL_ELEMENTS, ELEMENT_COLORS, elementDamageMultiplier } from './elements.js';
import { castUnitsForOrigins } from './spellOrigins.js';
import type { World } from './World.js';
import type { Enemies, EnemyObjective } from './Enemies.js';
import type { Enemy } from './Enemy.js';
import type { CastUnit } from './types.js';
import type { Element, Point, SpellIR } from '../draw/index.js';

/** An element behavior: receives every fired unit of its element, plus the system. */
export type ElementBehavior = (unit: CastUnit, sys: SpellSystem) => void;

/** Restyling knobs for the shared bolt primitive. */
interface BoltOpts {
  damage?: number;
  pierce?: number;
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

interface Tower {
  castId: number;
  element: Element;
  x: number;
  y: number;
  aim: Point;
  directed: boolean;
  radius: number;
  range: number;
  hp: number;
  maxHp: number;
  ageMs: number;
  lifetimeMs: number;
  tickMs: number;
  pulseIntervalMs: number;
  wrapPoints: Point[];
  reservedInk: number;
  ir: SpellIR;
  container: Container;
  body: Graphics;
  meter: Graphics;
  objective: EnemyObjective;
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
const SEEK_TURN = 0.16; // per-frame steering blend toward the target
const ECHO_MAX = 3; // echo repeats cap, however many echo signs are stacked
const ECHO_GAP_MS = 380;
const ORBIT_RADIUS = 184; // px around the witch
const ORBIT_SPEED = 2.6; // rad/s
const ORBIT_HIT_COOLDOWN_MS = 450; // per-enemy re-hit window per mote
const TOWER_AGGRO_RANGE = 900;
const TOWER_VOID_DRIFT_SPEED = 58; // px/s
const MOON_SPLASH_RADIUS_SCALE = 1.9; // moon projectile impact-burst radius, in tower radii
const MOON_SPLASH_DAMAGE_SCALE = 0.6; // splash damage as a fraction of the projectile's direct hit

export class SpellSystem {
  app: Application;
  world: World;
  enemies: Enemies;
  fx: FxLayer;
  behaviors: Map<string, ElementBehavior>;
  towers: Tower[];
  onTowerStatsChanged?: () => void;
  /** Notifies the brush a tower's cast ended, so its drawn seal dissolves with it. */
  onTowerRemoved?: (castId: number) => void;
  /** castIds whose tower has broken or expired - their barrage never rebuilds one. */
  private retiredCastIds: Set<number>;

  constructor(app: Application, world: World, enemies: Enemies) {
    this.app = app;
    this.world = world;
    this.enemies = enemies;
    this.fx = new FxLayer(app, world.overlay);
    this.behaviors = new Map();
    this.towers = [];
    this.onTowerStatsChanged = undefined;
    this.onTowerRemoved = undefined;
    this.retiredCastIds = new Set();
  }

  /** Plug in (or override) an element behavior. */
  register(element: string, behavior: ElementBehavior) {
    this.behaviors.set(element, behavior);
  }

  /** Brush castHandler entry point: route the unit through mods + element behavior. */
  handleCast(unit: CastUnit) {
    const celestial = CELESTIAL_ELEMENTS.includes(unit.element);
    if (celestial && (unit.resolveEffect ?? true)) this.ensureTower(unit);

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
    if (!celestial && (unit.resolveEffect ?? true)) {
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

  private ensureTower(unit: CastUnit) {
    // Once this cast's tower has broken or expired, later barrage nodes for the
    // same cast must not resurrect it - the spell is spent.
    if (this.retiredCastIds.has(unit.castId)) return;
    const existing = this.towers.find((tower) => tower.castId === unit.castId);
    if (existing) {
      this.addTowerWrapPoint(existing, unit.at);
      return;
    }
    const effectScale = unit.ir?.effectScale ?? 1;
    const lifetimeMs = Math.max(1, unit.castDurationMs);
    const maxHp = Math.max(6, Math.round(7 + effectScale * 8 + (unit.ir?.focus ?? 0) * 5));
    const radius = Math.max(28, unit.radius * 0.95);
    const baseRange = Math.max(170, unit.distance * 0.42 + unit.radius * 2);
    const range = Math.max(1, Math.min(unit.distance, baseRange));
    const container = new Container({ label: `${unit.element}-tower-${unit.castId}`, x: unit.origin.x, y: unit.origin.y });
    const body = new Graphics();
    const meter = new Graphics();
    container.addChild(body, meter);
    this.world.overlay.addChild(container);

    const tower: Tower = {
      castId: unit.castId,
      element: unit.element,
      x: unit.origin.x,
      y: unit.origin.y,
      aim: unit.aim,
      directed: unit.directed,
      radius,
      range,
      hp: maxHp,
      maxHp,
      ageMs: 0,
      lifetimeMs,
      tickMs: 0,
      pulseIntervalMs: Math.max(1, unit.castPulseIntervalMs ?? unit.castDurationMs),
      wrapPoints: unit.wrapPoints.length ? unit.wrapPoints.map((p) => ({ ...p })) : [{ ...unit.at }],
      reservedInk: unit.reservedInk,
      ir: unit.ir,
      container,
      body,
      meter,
      objective: {
        x: unit.origin.x,
        y: unit.origin.y,
        radius: radius * 0.78,
        aggroRange: TOWER_AGGRO_RANGE,
        active: true,
        element: unit.element,
        hitCooldownMs: 650,
        onDamage: (amount) => this.damageTower(tower, amount)
      }
    };

    this.towers.push(tower);
    this.drawTower(tower);
    this.syncTowerObjectives();
    this.publishTowerStats();
    this.fx.burst({ x: tower.x, y: tower.y, color: ELEMENT_COLORS[tower.element], radius: tower.radius * 1.8, durationMs: 420 });
    this.fx.spawn({ update: (dt) => this.updateTower(tower, dt) });
  }

  private addTowerWrapPoint(tower: Tower, point: Point) {
    if (tower.directed) return;
    if (tower.wrapPoints.some((p) => Math.hypot(p.x - point.x, p.y - point.y) < 1)) return;
    tower.wrapPoints.push({ ...point });
    this.drawTower(tower);
  }

  private updateTower(tower: Tower, dtMS: number): boolean {
    if (!this.towers.includes(tower)) return false;
    if (tower.hp <= 0) {
      this.removeTower(tower);
      return false;
    }

    tower.ageMs += dtMS;
    if (tower.ageMs >= tower.lifetimeMs) {
      this.removeTower(tower);
      return false;
    }

    if (tower.element === 'void' && tower.directed) {
      const dt = dtMS / 1000;
      tower.x += tower.aim.x * TOWER_VOID_DRIFT_SPEED * dt;
      tower.y += tower.aim.y * TOWER_VOID_DRIFT_SPEED * dt;
      tower.container.position.set(tower.x, tower.y);
    }

    tower.objective.x = tower.x;
    tower.objective.y = tower.y;
    tower.tickMs += dtMS;

    switch (tower.element) {
      case 'sun':
        if (tower.directed) this.towerLane(tower, tower.pulseIntervalMs, 1.15, 210);
        else this.towerPulse(tower, tower.pulseIntervalMs, 1.05, (e) => this.applySlow(e, 0, 160));
        break;
      case 'moon':
        if (tower.directed)
          this.towerProjectile(tower, tower.pulseIntervalMs, 0.85, (e) => this.applySlow(e, 0.45, 1200), {
            radius: tower.radius * MOON_SPLASH_RADIUS_SCALE,
            scale: MOON_SPLASH_DAMAGE_SCALE
          });
        else this.towerPulse(tower, tower.pulseIntervalMs, 0.42, (e) => this.applySlow(e, 0.42, 1100));
        break;
      case 'void':
        this.towerVoid(tower);
        break;
    }

    this.drawTower(tower);
    return true;
  }

  private towerPulse(tower: Tower, intervalMs: number, damageScale: number, onHit?: (enemy: Enemy) => void) {
    if (tower.tickMs < intervalMs) return;
    tower.tickMs -= intervalMs;
    const color = ELEMENT_COLORS[tower.element];
    const damage = this.damageForTower(tower, damageScale);
    if (!tower.directed && tower.wrapPoints.length > 1) {
      this.damageWrapShape(tower, damage, onHit);
      this.fx.pulseShape({ points: tower.wrapPoints, color });
      return;
    }
    this.enemies.queryCircle(tower.x, tower.y, tower.range, (e) => {
      this.damageEnemy(e, damage, e.x - tower.x, e.y - tower.y, 180, tower.element);
      onHit?.(e);
    });
    this.fx.pulseRing({ x: tower.x, y: tower.y, radius: tower.range, color });
  }

  private damageWrapShape(tower: Tower, damage: number, onHit?: (enemy: Enemy) => void) {
    const hitIds = new Set<number>();
    const influenceRadius = Math.min(tower.range, Math.max(36, tower.radius * 1.35));
    for (const p of tower.wrapPoints) {
      this.enemies.queryCircle(p.x, p.y, influenceRadius, (e) => {
        if (hitIds.has(e.id)) return;
        hitIds.add(e.id);
        this.damageEnemy(e, damage, e.x - p.x, e.y - p.y, 180, tower.element);
        onHit?.(e);
      });
    }
  }

  private towerLane(tower: Tower, intervalMs: number, damageScale: number, width: number) {
    if (tower.tickMs < intervalMs) return;
    tower.tickMs -= intervalMs;
    const damage = this.damageForTower(tower, damageScale);
    const len = tower.range;
    const ux = tower.aim.x;
    const uy = tower.aim.y;
    const hitIds = new Set<number>();
    for (let d = 0; d <= len; d += 36) {
      const px = tower.x + ux * d;
      const py = tower.y + uy * d;
      this.enemies.queryCircle(px, py, width * 0.5, (e) => {
        if (hitIds.has(e.id)) return;
        hitIds.add(e.id);
        this.damageEnemy(e, damage, ux, uy, 220, tower.element);
        this.applySlow(e, 0, 120);
      });
    }
    this.fx.beam({ x: tower.x, y: tower.y, angle: Math.atan2(uy, ux), length: len, width, color: ELEMENT_COLORS[tower.element] });
  }

  private towerProjectile(
    tower: Tower,
    intervalMs: number,
    damageScale: number,
    onHit?: (enemy: Enemy) => void,
    splash?: { radius: number; scale: number }
  ) {
    if (tower.tickMs < intervalMs) return;
    tower.tickMs -= intervalMs;
    const unit = this.towerUnit(tower);
    this.bolt(unit, {
      damage: this.damageForTower(tower, damageScale),
      color: ELEMENT_COLORS[tower.element],
      radius: tower.radius * 0.55,
      speed: 1.25,
      knockback: 110,
      onHit: onHit ?? null,
      // Splash on impact: the projectile bursts where it lands, dealing area
      // damage and applying its onHit to everything caught in the radius.
      onDone: splash
        ? (x, y) =>
            this.blast(unit, {
              at: { x, y },
              radius: splash.radius,
              damage: this.damageForTower(tower, damageScale * splash.scale),
              knockback: 160,
              onHit: onHit ?? null
            })
        : null
    });
  }

  private towerVoid(tower: Tower) {
    if (tower.tickMs < tower.pulseIntervalMs) return;
    tower.tickMs -= tower.pulseIntervalMs;
    const damage = this.damageForTower(tower, 0.34);
    if (!tower.directed && tower.wrapPoints.length > 1) {
      this.voidWrapShape(tower, damage);
      this.fx.pulseShape({ points: tower.wrapPoints, color: ELEMENT_COLORS[tower.element] });
      return;
    }
    this.enemies.queryCircle(tower.x, tower.y, tower.range, (e) => {
      const dx = tower.x - e.x;
      const dy = tower.y - e.y;
      const dist = Math.max(1, Math.hypot(dx, dy));
      const proximity = 1 - Math.min(1, dist / tower.range);
      e.kbx += (dx / dist) * (260 + 560 * proximity);
      e.kby += (dy / dist) * (260 + 560 * proximity);
      const scaled = Math.max(1, Math.round(damage * (0.65 + proximity * 2.2)));
      this.damageEnemy(e, scaled, e.x - tower.x, e.y - tower.y, 0, tower.element);
    });
    this.fx.pulseRing({ x: tower.x, y: tower.y, radius: tower.range * 0.45, color: ELEMENT_COLORS[tower.element] });
  }

  private voidWrapShape(tower: Tower, damage: number) {
    const influenceRadius = Math.min(tower.range, Math.max(36, tower.radius * 1.35));
    const hitIds = new Set<number>();
    for (const p of tower.wrapPoints) {
      this.enemies.queryCircle(p.x, p.y, influenceRadius, (e) => {
        if (hitIds.has(e.id)) return;
        hitIds.add(e.id);
        const dx = p.x - e.x;
        const dy = p.y - e.y;
        const dist = Math.max(1, Math.hypot(dx, dy));
        const proximity = 1 - Math.min(1, dist / influenceRadius);
        e.kbx += (dx / dist) * (260 + 560 * proximity);
        e.kby += (dy / dist) * (260 + 560 * proximity);
        const scaled = Math.max(1, Math.round(damage * (0.65 + proximity * 2.2)));
        this.damageEnemy(e, scaled, e.x - p.x, e.y - p.y, 0, tower.element);
      });
    }
  }

  private towerUnit(tower: Tower): CastUnit {
    return {
      directed: true,
      castId: tower.castId,
      completesCast: false,
      completionDelayMs: 0,
      castDurationMs: tower.lifetimeMs,
      castPulseIntervalMs: tower.pulseIntervalMs,
      resolveEffect: true,
      showNodeSpark: false,
      originKind: 'sigil',
      origin: { x: tower.x, y: tower.y },
      at: { x: tower.x, y: tower.y },
      inside: { x: tower.x, y: tower.y },
      wrapPoints: tower.wrapPoints.map((p) => ({ ...p })),
      aim: tower.aim,
      ir: tower.ir,
      element: tower.element,
      color: ELEMENT_COLORS[tower.element],
      radius: tower.radius,
      distance: tower.range,
      speed: 1.25,
      reservedInk: 0
    };
  }

  private damageForTower(tower: Tower, scale: number): number {
    const size = tower.radius / 26;
    return Math.max(1, Math.round((2 + size * 2) * scale));
  }

  private damageTower(tower: Tower, amount: number) {
    tower.hp -= amount;
    this.fx.burst({ x: tower.x, y: tower.y, color: 0xff7060, radius: tower.radius * 0.75, durationMs: 180 });
    this.publishTowerStats();
  }

  eraseTowerAt(x: number, y: number, radius: number): boolean {
    let best: Tower | null = null;
    let bestD2 = Infinity;
    for (const tower of this.towers) {
      const rr = radius + tower.radius;
      const dx = tower.x - x;
      const dy = tower.y - y;
      const d2 = dx * dx + dy * dy;
      if (d2 <= rr * rr && d2 < bestD2) {
        bestD2 = d2;
        best = tower;
      }
    }
    if (!best) return false;
    this.removeTower(best);
    return true;
  }

  clearTowers() {
    // Silent bulk teardown: the brush is cleared by the same reset, so don't fade seals one by one.
    for (const tower of [...this.towers]) this.removeTower(tower, { burst: false, notify: false });
    this.retiredCastIds.clear(); // full reset: a recycled castId may legitimately build again
  }

  private removeTower(tower: Tower, { burst = true, notify = true }: { burst?: boolean; notify?: boolean } = {}) {
    tower.objective.active = false;
    tower.hp = 0;
    if (!tower.container.destroyed) tower.container.destroy({ children: true });
    const i = this.towers.indexOf(tower);
    if (i >= 0) this.towers.splice(i, 1);
    this.retiredCastIds.add(tower.castId);
    this.syncTowerObjectives();
    this.publishTowerStats();
    if (notify) this.onTowerRemoved?.(tower.castId); // dissolve the brush's drawn seal with the tower
    if (burst) this.fx.burst({ x: tower.x, y: tower.y, color: ELEMENT_COLORS[tower.element], radius: tower.radius * 1.4, durationMs: 320 });
  }

  private syncTowerObjectives() {
    this.enemies.setObjectives(this.towers.map((tower) => tower.objective));
  }

  private publishTowerStats() {
    let hp = 0;
    let maxHp = 0;
    let reserved = 0;
    for (const tower of this.towers) {
      hp += Math.max(0, tower.hp);
      maxHp += tower.maxHp;
      reserved += tower.reservedInk;
    }
    gameState.setTowerStats(this.towers.length, reserved, Math.round(hp), maxHp);
    this.onTowerStatsChanged?.();
  }

  private drawTower(tower: Tower) {
    const color = ELEMENT_COLORS[tower.element];
    const life = Math.max(0, 1 - tower.ageMs / tower.lifetimeMs);
    tower.body.clear();
    tower.meter.clear();
    if (tower.directed) {
      this.drawDirectedAim(tower, color);
    } else if (tower.wrapPoints.length >= 3) {
      const local = tower.wrapPoints.flatMap((p) => [p.x - tower.x, p.y - tower.y]);
      tower.body.poly(local, true).fill({ color, alpha: tower.element === 'void' ? 0.09 : 0.07 });
    } else if (tower.wrapPoints.length > 0) {
      for (const p of tower.wrapPoints) {
        tower.body.circle(p.x - tower.x, p.y - tower.y, Math.min(tower.range, tower.radius * 1.35)).fill({ color, alpha: 0.045 });
      }
    } else {
      tower.body.circle(0, 0, tower.range).fill({ color, alpha: tower.element === 'void' ? 0.045 : 0.03 });
    }
    tower.body.circle(0, 0, tower.radius).fill({ color, alpha: 0.26 + 0.12 * life });
    tower.body.circle(0, 0, tower.radius * 0.48).fill({ color: 0xffffff, alpha: 0.32 });
    const w = tower.radius * 1.7;
    const hpPct = Math.max(0, tower.hp / tower.maxHp);
    tower.meter.rect(-w / 2, -tower.radius - 14, w, 5).fill({ color: 0x1b1830, alpha: 0.82 });
    tower.meter.rect(-w / 2, -tower.radius - 14, w * hpPct, 5).fill({ color, alpha: 0.95 });
    tower.meter.rect(-w / 2, -tower.radius - 7, w * life, 3).fill({ color: 0xffffff, alpha: 0.65 });
  }

  /**
   * Slim aim cue for a directed tower: just a faint firing corridor that fades
   * out before its reach, so it reads as direction without a full-range disc or
   * a heavy aim line - the beam itself paints the rest when it fires.
   */
  private drawDirectedAim(tower: Tower, color: number) {
    const g = tower.body;
    const ax = tower.aim.x;
    const ay = tower.aim.y;
    const px = -ay; // unit perpendicular to the aim
    const py = ax;
    const r = tower.radius;
    const near = r * 1.25;
    const reach = tower.range;
    const muzzleHalf = r * 0.42;

    // Firing corridor: a slim wedge, widening slightly and fading toward reach,
    // so it reads as direction rather than a hit-disc. Two stacked passes give a
    // soft length gradient.
    const wedge = (to: number, farHalf: number, alpha: number) => {
      g.poly(
        [
          ax * near + px * muzzleHalf, ay * near + py * muzzleHalf,
          ax * to + px * farHalf, ay * to + py * farHalf,
          ax * to - px * farHalf, ay * to - py * farHalf,
          ax * near - px * muzzleHalf, ay * near - py * muzzleHalf
        ],
        true
      ).fill({ color, alpha });
    };
    wedge(reach * 0.62, r * 0.72, 0.07);
    wedge(reach * 0.95, r * 0.95, 0.035);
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

  /** Damage one enemy, with the run's kill bookkeeping. Returns true on kill. */
  damageEnemy(enemy: Enemy, amount: number, dirX: number, dirY: number, knockback: number, attackElement?: Element): boolean {
    const scaled = amount * elementDamageMultiplier(attackElement, enemy.blessing);
    const killed = enemy.takeDamage(scaled, dirX, dirY, knockback);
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
    { damage, pierce, color, radius, speed, knockback, onHit, onDone, homing, ux, uy }: SingleBoltOpts
  ) {
    let hitsLeft = 1 + pierce;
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
        this.damageWalls(x, y, radius, damage); // the bolt chips the wall it slams into
        return true;
      },
      onStep: (x, y) => {
        this.enemies.queryCircle(x, y, radius, (e) => {
          if (hitsLeft <= 0 || hitIds.has(e.id)) return;
          hitIds.add(e.id);
          hitsLeft -= 1;
          this.damageEnemy(e, damage, ux, uy, knockback);
          onHit?.(e, x, y);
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
      onHit = null
    }: BlastOpts = {}
  ) {
    const hit: Enemy[] = [];
    this.enemies.queryCircle(at.x, at.y, radius, (e) => hit.push(e));
    for (const e of hit) {
      this.damageEnemy(e, damage, e.x - at.x, e.y - at.y, knockback);
      onHit?.(e);
    }
    this.damageWalls(at.x, at.y, radius, damage); // the blast also batters any walls it engulfs
    this.fx.burst({ x: at.x, y: at.y, color, radius, durationMs: AREA_BLAST_MS });
  }

  /**
   * Shared primitive: a lingering ground zone that ticks over the enemies
   * inside it (water puddles, consecrations). Pulsing glow visual.
   */
  zone({ x, y, radius, durationMs, color, tickMs = 280, onTick }: ZoneOpts) {
    const glow = this.fx.sprite(this.fx.textures.glow, { tint: color });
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
    const halo = this.fx.sprite(this.fx.textures.glow, { tint: unit.color });
    const core = this.fx.sprite(this.fx.textures.core, {});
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
    this.clearTowers();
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
