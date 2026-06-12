import assert from "node:assert/strict";
import test from "node:test";

globalThis.$state = (value) => value;
globalThis.requestAnimationFrame ??= (callback) => setTimeout(() => callback(performance.now()), 16);
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);

const { Texture } = await import("pixi.js");
const { Enemies } = await import("../src/lib/game/Enemies.js");
const { PLAYER_RADIUS } = await import("../src/lib/game/Player.js");

function makeHarness() {
  const world = {
    assets: {
      enemies: {
        skeleton1: {
          move: [Texture.EMPTY],
          death: [Texture.EMPTY]
        }
      }
    },
    entities: { addChild() {} },
    worldX: 0,
    worldY: 0,
    tilemap: null,
    player: {
      dead: false,
      hp: 6,
      maxHp: 6,
      hurt: () => false
    },
    moveCircle: (x, y, dx, dy) => ({ x: x + dx, y: y + dy })
  };
  const enemies = new Enemies({ ticker: { add() {} }, screen: { width: 800, height: 600 } }, world);
  return { enemies, world };
}

test("enemy holds its facing while attacking in contact range", () => {
  const { enemies } = makeHarness();
  const enemy = enemies.spawn("skeleton1", 61, 0);
  const firstContactX = enemy.radius + PLAYER_RADIUS;
  const signs = [];

  for (let i = 0; i < 45; i += 1) {
    enemies.update({ deltaMS: 16 });
    if (Math.hypot(enemy.x, enemy.y) <= firstContactX) {
      signs.push(Math.sign(enemy.sprite.scale.x));
    }
  }

  assert.ok(signs.length > 20);
  assert.deepEqual(new Set(signs), new Set([-1]));
  assert.equal(enemy.vx, 0);

  enemy.destroy();
});
