import assert from "node:assert/strict";
import test from "node:test";

globalThis.$state = (value) => value;
const { SpellSystem } = await import("../src/lib/game/SpellSystem.js");

function castUnit(overrides = {}) {
  return {
    directed: false,
    castId: 9,
    completesCast: true,
    completionDelayMs: 2500,
    originKind: "sigil",
    origin: { x: 10, y: 20 },
    at: { x: 30, y: 40 },
    inside: { x: 10, y: 20 },
    aim: { x: 0, y: 0 },
    ir: { mods: {} },
    element: "fire",
    color: 0xff6a2c,
    radius: 26,
    distance: 720,
    speed: 1.7,
    ...overrides
  };
}

test("final cast cleanup waits for the unit completion delay", () => {
  const handled = [];
  const delays = [];
  const completed = [];
  const sys = {
    behaviors: new Map([["fire", (unit) => handled.push(unit)]]),
    world: { worldX: 0, worldY: 0, tilemap: null },
    fx: { burst: () => {} },
    delay: (ms, fn) => delays.push({ ms, fn }),
    completeCast: (castId) => completed.push(castId)
  };

  SpellSystem.prototype.handleCast.call(sys, castUnit());

  assert.equal(handled.length, 1);
  assert.equal(delays.length, 1);
  assert.equal(delays[0].ms, 2500);
  assert.deepEqual(completed, []);

  delays[0].fn();
  assert.deepEqual(completed, [9]);
});

test("cast units can separate effect resolution from node sparkle", () => {
  const handled = [];
  const bursts = [];
  const sys = {
    behaviors: new Map([["fire", (unit) => handled.push(unit)]]),
    world: { worldX: 0, worldY: 0, tilemap: null },
    fx: { burst: (args) => bursts.push(args) },
    delay: () => {},
    completeCast: () => {}
  };

  SpellSystem.prototype.handleCast.call(
    sys,
    castUnit({ completesCast: false, resolveEffect: false, showNodeSpark: true })
  );
  assert.equal(handled.length, 0);
  assert.equal(bursts.length, 1);

  SpellSystem.prototype.handleCast.call(
    sys,
    castUnit({ completesCast: false, resolveEffect: true, showNodeSpark: false })
  );
  assert.equal(handled.length, 1);
  assert.equal(bursts.length, 1);
});

test("orbit phases from the selected origin, not the visual wrap node", () => {
  const effects = [];
  const makeSprite = () => ({
    alpha: 1,
    scale: { set: () => {} },
    position: {
      x: 0,
      y: 0,
      set(x, y) {
        this.x = x;
        this.y = y;
      }
    }
  });
  const halo = makeSprite();
  const core = makeSprite();
  const sys = {
    world: { worldX: 0, worldY: 0 },
    enemies: { elapsedMs: 0, queryCircle: () => {} },
    fx: {
      textures: { glow: {}, core: {} },
      scaleFor: () => 1,
      sprite: (_texture, opts) => (opts.tint ? halo : core),
      spawn: (effect) => effects.push(effect),
      release: () => {}
    },
    damageFor: () => 1,
    damageEnemy: () => false
  };

  SpellSystem.prototype.orbital.call(
    sys,
    castUnit({
      origin: { x: 100, y: 0 },
      at: { x: 0, y: 100 },
      ir: { duration: 4, mods: { orbit: 1 } }
    })
  );

  assert.equal(effects.length, 1);
  effects[0].update(0);
  assert.ok(halo.position.x > 180);
  assert.ok(Math.abs(halo.position.y) < 1e-6);
});
