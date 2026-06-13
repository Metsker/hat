/**
 * The five element behaviors - what a sigil's spell actually does to the
 * world. Registered onto a SpellSystem; each receives every fired barrage
 * unit of its element and composes the system's primitives (bolt / blast /
 * zone / beam / terrain) into a distinct combat identity:
 *
 *   fire   - raw damage: explosive bolts that splash on impact; the
 *            undirected seal carpet-bombs its own footprint.
 *   water  - control: tidal bolts that drench and slow; the undirected seal
 *            floods into a lingering pool that drags the horde to a crawl.
 *   wind   - displacement: gales that pierce the whole rank and hurl enemies
 *            back; the undirected seal detonates an outward shockwave.
 *   earth  - terrain: heavy boulders; the undirected seal raises a rampart -
 *            each origin tile turns to stone, walling enemies out (and
 *            rerouting their pathfinding) until it crumbles.
 *   light  - precision: instant searing beams that burn a whole line; the
 *            undirected seal is a consecration nova that roots everything
 *            it touches.
 *
 * Sign mods (split/pierce/echo/seek/orbit/origin mods/wrapBurst, plus aim +
 * hasten/slow) modulate all of these in SpellSystem and Brush, so e.g. a *split
 * seeking water bolt* or an *echoed light nova* falls out of composition for
 * free. Sigils never combine with each other - one element per seal - but every
 * sign stacks onto any element.
 */

import type { SpellSystem } from './SpellSystem.js';
import type { Enemy } from './Enemy.js';
import type { CastUnit } from './types.js';

const WATER_SLOW_FACTOR = 0.45;
const WATER_SLOW_MS = 2600;
const WATER_POOL_TICK_DMG = 1;
const WIND_KNOCKBACK = 1440;
const LIGHT_ROOT_MS = 700;
const LIGHT_BEAM_WIDTH = 52; // px; also the hit corridor half-width-ish
const LIGHT_PIERCE_FALLOFF = 0.6; // each enemy further down the beam takes this much of the previous one's damage
const EARTH_PULSE_RADIUS_SCALE = 1.4;
const EARTH_PULSE_DAMAGE_SCALE = 0.8;
const EARTH_PULSE_KNOCKBACK = 520;

function pulseEarthDamage(
  unit: CastUnit,
  sys: SpellSystem,
  enemies: { queryCircle: (x: number, y: number, r: number, visit: (e: Enemy) => void) => void }
) {
  const radius = unit.radius * EARTH_PULSE_RADIUS_SCALE;
  const damage = sys.damageFor(unit.ir, EARTH_PULSE_DAMAGE_SCALE);
  enemies.queryCircle(unit.origin.x, unit.origin.y, radius, (e) => {
    sys.damageEnemy(e, damage, e.x - unit.origin.x, e.y - unit.origin.y, EARTH_PULSE_KNOCKBACK);
  });
}

export function registerElementBehaviors(sys: SpellSystem) {
  const { world, enemies, fx } = sys;

  // --- fire: explosive bolts / carpet blasts -------------------------------
  sys.register('fire', (unit) => {
    if (unit.directed) {
      sys.bolt(unit, {
        // splash where the bolt lands (hit, wall, or end of range)
        onDone: (x, y) => {
          sys.blast(unit, {
            at: { x, y },
            radius: unit.radius * 1.7,
            damage: sys.damageFor(unit.ir, 0.6),
            knockback: 360
          });
        }
      });
    } else {
      sys.blast(unit, { damage: sys.damageFor(unit.ir, 1.5) });
    }
  });

  // --- water: drenching bolts / a slowing pool ------------------------------
  sys.register('water', (unit) => {
    const drench = (e: Enemy) => sys.applySlow(e, WATER_SLOW_FACTOR, WATER_SLOW_MS);
    if (unit.directed) {
      sys.bolt(unit, {
        pierce: 1, // a wave washes through the first rank
        damage: sys.damageFor(unit.ir, 0.8),
        onHit: drench
      });
    } else {
      // The seal floods: one lingering pool per unit, scattered inside the wrap.
      const duration = Math.max(2500, (unit.ir?.duration ?? 4) * 900);
      sys.zone({
        x: unit.inside.x,
        y: unit.inside.y,
        radius: unit.radius * 2.1,
        durationMs: duration,
        color: unit.color,
        onTick: (e) => {
          drench(e);
          sys.damageEnemy(e, WATER_POOL_TICK_DMG, 0, 0, 0);
        }
      });
    }
  });

  // --- wind: piercing gales / a radial shockwave ----------------------------
  sys.register('wind', (unit) => {
    if (unit.directed) {
      sys.bolt(unit, {
        pierce: 999, // the gale howls through the whole rank
        damage: Math.max(1, sys.damageFor(unit.ir, 0.55)),
        speed: unit.speed * 1.7,
        radius: unit.radius * 0.85,
        knockback: WIND_KNOCKBACK
      });
    } else {
      sys.blast(unit, {
        at: unit.inside,
        radius: unit.radius * 3.1,
        damage: Math.max(1, sys.damageFor(unit.ir, 0.5)),
        knockback: WIND_KNOCKBACK * 1.2
      });
      fx.pulseRing({ x: unit.inside.x, y: unit.inside.y, radius: unit.radius * 3.1, color: unit.color });
    }
  });

  // --- earth: boulders / a stone rampart -------------------------------------
  sys.register('earth', (unit) => {
    if (unit.directed) {
      sys.bolt(unit, {
        damage: sys.damageFor(unit.ir, 2),
        speed: unit.speed * 0.55,
        radius: unit.radius * 1.5,
        knockback: 840
      });
    } else {
      // The spell petrifies origin by origin. With the wrap-origin sign, that
      // origin is this unit's wrap node; otherwise it is the sigil by default.
      const tm = world.tilemap;
      if (!tm) return sys.blast(unit);
      const tx = Math.floor(unit.origin.x / tm.tilePx);
      const ty = Math.floor(unit.origin.y / tm.tilePx);
      const selfCast = unit.originKind === 'player';
      const raised = tm.raiseWall(tx, ty, {
        world,
        enemies,
        allowPlayerOverlap: selfCast,
        allowEnemyOverlap: true,
        blocksPlayer: !selfCast,
        ownerCastId: unit.castId
      });
      if (raised) {
        pulseEarthDamage(unit, sys, enemies);
        fx.burst({
          x: unit.origin.x,
          y: unit.origin.y,
          color: unit.color,
          radius: unit.radius * EARTH_PULSE_RADIUS_SCALE,
          durationMs: 300
        });
      } else {
        if (tm.hasRampart(tx, ty)) return;
      }
    }
  });

  // --- light: searing beams / a rooting nova ----------------------------------
  sys.register('light', (unit) => {
    if (unit.directed) {
      // A beam is instant, so "homing" (the seek sign) means it snaps its aim onto
      // the nearest enemy rather than curving - a self-targeting laser (great on a
      // light trap, which re-aims every volley).
      let ax = unit.aim.x;
      let ay = unit.aim.y;
      if ((unit.ir?.mods?.seek ?? 0) > 0) {
        const target = sys.nearestEnemy(unit.origin.x, unit.origin.y, unit.distance);
        if (target) {
          const dx = target.x - unit.origin.x;
          const dy = target.y - unit.origin.y;
          const m = Math.hypot(dx, dy) || 1;
          ax = dx / m;
          ay = dy / m;
        }
      }
      // Instant ray from the sigil along the (possibly retargeted) aim, stopped by the first wall.
      const step = 28;
      let len = 0;
      let x = unit.origin.x;
      let y = unit.origin.y;
      while (len < unit.distance && !sys.hitsWall(x, y)) {
        len += step;
        x = unit.origin.x + ax * len;
        y = unit.origin.y + ay * len;
      }
      const damage = sys.damageFor(unit.ir, 1.1);
      if (sys.hitsWall(x, y)) sys.damageWalls(x, y, LIGHT_BEAM_WIDTH, damage); // sear the wall it ends on
      // The beam marches from the sigil outward, so enemies are hit in order of
      // distance; each one it pierces saps it, so deeper enemies take less.
      const hitIds = new Set();
      let pierced = 0;
      for (let d = 0; d <= len; d += step) {
        const px = unit.origin.x + ax * d;
        const py = unit.origin.y + ay * d;
        enemies.queryCircle(px, py, LIGHT_BEAM_WIDTH, (e) => {
          if (hitIds.has(e.id)) return;
          hitIds.add(e.id);
          const dmg = Math.max(1, Math.round(damage * Math.pow(LIGHT_PIERCE_FALLOFF, pierced)));
          sys.damageEnemy(e, dmg, ax, ay, 240);
          sys.applySlow(e, 0, LIGHT_ROOT_MS / 2); // a flash-blind stagger
          pierced += 1;
        });
      }
      fx.beam({
        x: unit.origin.x,
        y: unit.origin.y,
        angle: Math.atan2(ay, ax),
        length: len,
        width: LIGHT_BEAM_WIDTH,
        color: unit.color
      });
    } else {
      // Consecration nova: modest damage, but everything caught is rooted.
      sys.blast(unit, {
        at: unit.inside,
        radius: unit.radius * 2.8,
        damage: sys.damageFor(unit.ir, 0.7),
        knockback: 0,
        onHit: (e) => sys.applySlow(e, 0, LIGHT_ROOT_MS)
      });
      fx.pulseRing({ x: unit.inside.x, y: unit.inside.y, radius: unit.radius * 2.8, color: unit.color });
    }
  });
}
