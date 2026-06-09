import { FxLayer } from './fx/FxLayer.js';
import { gameState } from './gameState.svelte.js';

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
 *   unit, orbit turns it into a defensive halo. A new sign authored in the
 *   glyph editor with a fresh mods key only needs a reader here.
 *
 * `unit` (from Brush.fireNode): { directed, origin, at, inside, aim, ir,
 * element, color, radius, distance, speed } - coordinates in world space.
 */

const NODE_SPARK_MS = 260;
const AREA_BLAST_MS = 320;
const AREA_BLAST_SCALE = 2.3;
const BOLT_KNOCKBACK = 150;
const BLAST_KNOCKBACK = 260;

const SPLIT_FAN_DEG = 14; // angular gap between fanned bolts
const SEEK_RANGE = 460; // px; how far a homing bolt looks for prey
const SEEK_TURN = 0.16; // per-frame steering blend toward the target
const ECHO_MAX = 3; // echo repeats cap, however many echo signs are stacked
const ECHO_GAP_MS = 380;
const ORBIT_RADIUS = 92; // px around the witch
const ORBIT_SPEED = 2.6; // rad/s
const ORBIT_HIT_COOLDOWN_MS = 450; // per-enemy re-hit window per mote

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

  /** Brush castHandler entry point: route the unit through mods + element behavior. */
  handleCast(unit) {
    const mods = unit.ir?.mods ?? {};
    const cast = () => {
      if ((mods.orbit ?? 0) > 0) {
        this.orbital(unit); // orbit overrides the element's normal delivery
        return;
      }
      const behavior = this.behaviors.get(unit.element) ?? defaultBehavior;
      behavior(unit, this);
    };
    cast();
    // Echo signs replay the whole unit, staggered.
    const echoes = Math.min(ECHO_MAX, mods.echo ?? 0);
    for (let i = 1; i <= echoes; i += 1) this.delay(ECHO_GAP_MS * i, cast);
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

  /** Slow (or root, factor 0) an enemy on the horde's clock. */
  applySlow(enemy, factor, durationMs) {
    enemy.slowFactor = factor;
    enemy.slowUntil = this.enemies.elapsedMs + durationMs;
  }

  /** Run `fn` after game-time `ms` (rides the shared FX ticker, not setTimeout). */
  delay(ms, fn) {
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
  nearestEnemy(x, y, range) {
    let best = null;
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
    unit,
    {
      damage = this.damageFor(unit.ir),
      pierce = 0,
      color = unit.color,
      radius = unit.radius,
      speed = unit.speed,
      knockback = BOLT_KNOCKBACK,
      onHit = null,
      onDone = null
    } = {}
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

  singleBolt(unit, { damage, pierce, color, radius, speed, knockback, onHit, onDone, homing, ux, uy }) {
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
      },
      onDone
    });
  }

  /** Shared primitive: an in-seal area blast at the unit's inward spot. */
  blast(
    unit,
    {
      damage = this.damageFor(unit.ir, 1.4),
      radius = unit.radius * AREA_BLAST_SCALE,
      at = unit.inside,
      color = unit.color,
      knockback = BLAST_KNOCKBACK,
      onHit = null
    } = {}
  ) {
    const hit = [];
    this.enemies.queryCircle(at.x, at.y, radius, (e) => hit.push(e));
    for (const e of hit) {
      this.damageEnemy(e, damage, e.x - at.x, e.y - at.y, knockback);
      onHit?.(e);
    }
    this.fx.burst({ x: at.x, y: at.y, color, radius, durationMs: AREA_BLAST_MS });
  }

  /**
   * Shared primitive: a lingering ground zone that ticks over the enemies
   * inside it (water puddles, consecrations). Pulsing glow visual.
   */
  zone({ x, y, radius, durationMs, color, tickMs = 280, onTick }) {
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
  orbital(unit) {
    const damage = this.damageFor(unit.ir, 0.8);
    const durationMs = Math.min(9000, Math.max(4000, (unit.ir?.duration ?? 5) * 1000));
    const halo = this.fx.sprite(this.fx.textures.glow, { tint: unit.color });
    const core = this.fx.sprite(this.fx.textures.core, {});
    halo.scale.set(this.fx.scaleFor(unit.radius * 1.6));
    core.scale.set(this.fx.scaleFor(unit.radius * 0.7));
    // start at the angle from the witch to this unit's wrap node, so a full
    // ring of nodes becomes a full ring of motes
    let angle = Math.atan2(unit.at.y - this.world.worldY, unit.at.x - this.world.worldX);
    let elapsed = 0;
    const nextHit = new Map(); // enemy id -> game-time an orbital may bite it again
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
          this.damageEnemy(e, damage, e.x - this.world.worldX, e.y - this.world.worldY, 180);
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
export function defaultBehavior(unit, sys) {
  if (unit.directed) {
    sys.bolt(unit);
  } else {
    sys.blast(unit);
  }
}
