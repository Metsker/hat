import { FxLayer } from './fx/FxLayer.js';
import { gameState } from './gameState.svelte.js';

/**
 * Turns Brush barrage units into gameplay: every unit a casting seal fires is
 * routed here (Brush's castHandler) and resolved against the world - enemies,
 * walls, zones - with its visuals on a pooled FxLayer that lives in the world
 * overlay (so effects scroll with the level and sit above the actors).
 *
 * Extensible by registration: each element id maps to a behavior
 * `(unit, sys) => void`; new elements (or themed overrides) plug in via
 * `register()` without touching Brush or the FX plumbing. Behaviors compose
 * from the shared primitives below (bolt, blast) plus whatever they bring.
 *
 * `unit` (from Brush.fireNode): { directed, origin, at, inside, aim, ir,
 * element, color, radius, distance, speed } - coordinates in world space.
 */

const NODE_SPARK_MS = 260;
const AREA_BLAST_MS = 320;
const AREA_BLAST_SCALE = 2.3;
const BOLT_KNOCKBACK = 150;
const BLAST_KNOCKBACK = 260;

export class SpellSystem {
  /**
   * @param {import('pixi.js').Application} app
   * @param {import('./World.js').World} world
   * @param {import('./Enemies.js').Enemies} enemies
   */
  constructor(app, world, enemies) {
    this.app = app;
    this.world = world;
    this.enemies = enemies;
    this.fx = new FxLayer(app, world.overlay);
    /** @type {Map<string, (unit: object, sys: SpellSystem) => void>} */
    this.behaviors = new Map();
  }

  /** Plug in (or override) an element behavior. */
  register(element, behavior) {
    this.behaviors.set(element, behavior);
  }

  /** Brush castHandler entry point: route the unit to its element behavior. */
  handleCast(unit) {
    const behavior = this.behaviors.get(unit.element) ?? defaultBehavior;
    behavior(unit, this);
    // The little spark on the wrap node the progress line just consumed.
    this.fx.burst({ x: unit.at.x, y: unit.at.y, color: unit.color, radius: unit.radius * 0.7, durationMs: NODE_SPARK_MS });
  }

  /** Hit points one unit deals: the drawn size (effectScale) is the power knob. */
  damageFor(ir, scale = 1) {
    const effect = ir?.effectScale ?? 1;
    const force = ir?.force ?? 0;
    return Math.max(1, Math.round((1.2 + (effect - 1) * 2.4 + force * 1.6) * scale));
  }

  /** Does a wall block this world point (for projectiles)? */
  hitsWall(x, y) {
    return this.world.tilemap?.isSolidCircle(x, y, 5) ?? false;
  }

  /** Damage one enemy, with the run's kill bookkeeping. Returns true on kill. */
  damageEnemy(enemy, amount, dirX, dirY, knockback) {
    const killed = enemy.takeDamage(amount, dirX, dirY, knockback);
    if (killed) gameState.addKill();
    return killed;
  }

  /**
   * Shared primitive: a damaging projectile from the unit's sigil along its aim.
   * Options let element behaviors restyle it (pierce, homing, extra hit logic).
   */
  bolt(
    unit,
    {
      damage = this.damageFor(unit.ir),
      pierce = 0,
      color = unit.color,
      radius = unit.radius,
      speed = unit.speed,
      knockback = BOLT_KNOCKBACK,
      onHit = null,
      ux = unit.aim.x,
      uy = unit.aim.y
    } = {}
  ) {
    let hitsLeft = 1 + pierce;
    const hitIds = new Set(); // an enemy is hit once per bolt, even piercing
    this.fx.projectile({
      x: unit.origin.x,
      y: unit.origin.y,
      ux,
      uy,
      speed,
      distance: unit.distance,
      color,
      radius,
      shouldStop: (x, y) => this.hitsWall(x, y),
      onStep: (x, y) => {
        this.enemies.queryCircle(x, y, radius, (e) => {
          if (hitsLeft <= 0 || hitIds.has(e.id)) return;
          hitIds.add(e.id);
          hitsLeft -= 1;
          this.damageEnemy(e, damage, ux, uy, knockback);
          onHit?.(e, x, y);
        });
        return hitsLeft <= 0; // true detonates the bolt here
      }
    });
    // muzzle flash at the sigil
    this.fx.burst({ x: unit.origin.x, y: unit.origin.y, color, radius: radius * 0.9, durationMs: NODE_SPARK_MS });
  }

  /** Shared primitive: an in-seal area blast at the unit's inward spot. */
  blast(
    unit,
    {
      damage = this.damageFor(unit.ir, 1.4),
      radius = unit.radius * AREA_BLAST_SCALE,
      at = unit.inside,
      color = unit.color,
      knockback = BLAST_KNOCKBACK
    } = {}
  ) {
    this.enemies.damageCircle(at.x, at.y, radius, damage, {
      knockback,
      fromX: at.x,
      fromY: at.y
    });
    this.fx.burst({ x: at.x, y: at.y, color, radius, durationMs: AREA_BLAST_MS });
  }

  destroy() {
    this.fx.destroy();
  }
}

/** Aimed -> a bolt; sealed without aim -> blasts inside the wrap. */
export function defaultBehavior(unit, sys) {
  if (unit.directed) {
    sys.bolt(unit);
  } else {
    sys.blast(unit);
  }
}
