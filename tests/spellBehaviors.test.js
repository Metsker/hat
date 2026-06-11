import assert from "node:assert/strict";
import test from "node:test";

import { registerElementBehaviors } from "../src/lib/game/spellBehaviors.js";

function earthHarness(tilemap, enemies = { queryCircle: () => {} }) {
  let earth = null;
  const bursts = [];
  const blasts = [];
  const delays = [];
  const damaged = [];
  const sys = {
    world: { tilemap },
    enemies,
    fx: {
      burst: (args) => bursts.push(args),
      pulseRing: () => {}
    },
    register: (element, behavior) => {
      if (element === "earth") earth = behavior;
    },
    bolt: () => {},
    blast: (_unit, opts = {}) => blasts.push(opts),
    damageFor: (_ir, scale = 1) => 3 * scale,
    damageEnemy: (enemy, amount, dirX, dirY, knockback) => {
      damaged.push({ enemy, amount, dirX, dirY, knockback });
      return false;
    },
    delay: (ms, fn) => delays.push({ ms, fn })
  };
  registerElementBehaviors(sys);
  assert.equal(typeof earth, "function");
  return { earth, bursts, blasts, damaged, delays };
}

function earthUnit(overrides = {}) {
  return {
    directed: false,
    castId: 42,
    completesCast: false,
    completionDelayMs: 0,
    originKind: "player",
    origin: { x: 120, y: 72 },
    at: { x: 240, y: 240 },
    inside: { x: 120, y: 72 },
    aim: { x: 0, y: 0 },
    ir: { duration: 2.3, mods: {} },
    element: "earth",
    color: 0xc6924a,
    radius: 26,
    distance: 720,
    speed: 1.7,
    ...overrides
  };
}

test("earth self-cast raises a player-passable rampart owned by the cast", () => {
  const raiseCalls = [];
  const enemy = { x: 125, y: 72 };
  const enemies = { queryCircle: (_x, _y, _r, visit) => visit(enemy) };
  const tilemap = {
    tilePx: 48,
    raiseWall: (tx, ty, opts) => {
      raiseCalls.push({ tx, ty, opts });
      return { created: true };
    },
    hasRampart: () => false
  };
  const { earth, bursts, blasts, damaged, delays } = earthHarness(tilemap, enemies);

  earth(earthUnit());

  assert.equal(raiseCalls.length, 1);
  assert.equal(raiseCalls[0].tx, 2);
  assert.equal(raiseCalls[0].ty, 1);
  assert.equal(raiseCalls[0].opts.allowPlayerOverlap, true);
  assert.equal(raiseCalls[0].opts.allowEnemyOverlap, true);
  assert.equal(raiseCalls[0].opts.blocksPlayer, false);
  assert.equal(raiseCalls[0].opts.ownerCastId, 42);
  assert.equal(delays.length, 0);
  assert.equal(bursts.length, 1);
  assert.deepEqual(damaged, [{ enemy, amount: 2.4000000000000004, dirX: 5, dirY: 0, knockback: 520 }]);
  assert.equal(blasts.length, 0);
});

test("earth pulses on an accepted existing rampart", () => {
  const enemy = { x: 120, y: 80 };
  const enemies = { queryCircle: (_x, _y, _r, visit) => visit(enemy) };
  const tilemap = {
    tilePx: 48,
    raiseWall: () => ({ created: false }),
    hasRampart: () => true
  };
  const { earth, bursts, blasts, damaged, delays } = earthHarness(tilemap, enemies);

  earth(earthUnit());

  assert.equal(bursts.length, 1);
  assert.deepEqual(damaged, [{ enemy, amount: 2.4000000000000004, dirX: 0, dirY: 8, knockback: 520 }]);
  assert.equal(blasts.length, 0);
  assert.equal(delays.length, 0);
});

test("earth does not fallback damage when wall placement is rejected", () => {
  const tilemap = {
    tilePx: 48,
    raiseWall: () => null,
    hasRampart: () => false
  };
  const { earth, bursts, blasts, damaged, delays } = earthHarness(tilemap, {
    queryCircle: (_x, _y, _r, visit) => visit({ x: 120, y: 72 })
  });

  earth(earthUnit());

  assert.equal(bursts.length, 0);
  assert.deepEqual(damaged, []);
  assert.equal(blasts.length, 0);
  assert.equal(delays.length, 0);
});
