import assert from "node:assert/strict";
import test from "node:test";

import { Texture } from "pixi.js";
import { Tilemap } from "../src/lib/game/Tilemap.js";

function tilemap() {
  const tiles = Array.from({ length: 100 }, () => Texture.EMPTY);
  return new Tilemap(
    { tiles },
    {
      tileSize: 16,
      scale: 1,
      width: 3,
      height: 3,
      spawn: { x: 1, y: 1 },
      rows: ["...", "...", "..."]
    }
  );
}

test("earth ramparts have wall hp and break from wall damage", () => {
  const tm = tilemap();
  assert.deepEqual(tm.raiseWall(1, 1, { ownerCastId: 7, allowPlayerOverlap: true, blocksPlayer: false }), {
    created: true
  });
  assert.equal(tm.hasRampart(1, 1), true);
  assert.equal(tm.isWalkableTile(1, 1), false);
  assert.equal(tm.isSolidCircle(24, 24, 1), true);
  assert.equal(tm.isSolidCircle(24, 24, 1, { ignorePlayerPassableRamparts: true }), false);

  assert.deepEqual(tm.damageWallsInCircle(24, 24, 8, 4), []);
  assert.equal(tm.hasRampart(1, 1), true);

  assert.deepEqual(tm.damageWallsInCircle(24, 24, 8, 6), [{ x: 24, y: 24 }]);
  assert.equal(tm.hasRampart(1, 1), false);
  assert.equal(tm.isWalkableTile(1, 1), true);
});

test("ramparts are removed when every owning cast has completed", () => {
  const tm = tilemap();
  assert.deepEqual(tm.raiseWall(1, 1, { ownerCastId: 1 }), { created: true });
  assert.deepEqual(tm.raiseWall(1, 1, { ownerCastId: 2 }), { created: false });

  tm.lowerRampartsForOwner(1);
  assert.equal(tm.hasRampart(1, 1), true);

  tm.lowerRampartsForOwner(2);
  assert.equal(tm.hasRampart(1, 1), false);
});

test("self-cast ramparts become player-solid after the player clears them", () => {
  const tm = tilemap();
  assert.deepEqual(tm.raiseWall(1, 1, { ownerCastId: 7, allowPlayerOverlap: true, blocksPlayer: false }), {
    created: true
  });
  assert.equal(tm.isSolidCircle(24, 24, 1, { ignorePlayerPassableRamparts: true }), false);

  tm.armPlayerPassableRampartsClearOf(24, 24, 4);
  assert.equal(tm.isSolidCircle(24, 24, 1, { ignorePlayerPassableRamparts: true }), false);

  tm.armPlayerPassableRampartsClearOf(40, 24, 4);
  assert.equal(tm.isSolidCircle(24, 24, 1, { ignorePlayerPassableRamparts: true }), true);
});

test("ramparts can spawn on enemies and become enemy-solid after they clear them", () => {
  const tm = tilemap();
  const enemy = { id: 101, x: 24, y: 24, radius: 4 };
  const enemies = {
    queryCircle: (_x, _y, _r, visit) => visit(enemy)
  };

  assert.equal(tm.raiseWall(1, 1, { enemies }), null);
  assert.deepEqual(tm.raiseWall(1, 1, { ownerCastId: 7, enemies, allowEnemyOverlap: true }), {
    created: true
  });
  assert.equal(tm.isSolidCircle(24, 24, 1, { ignoreEnemyPassableRampartsForId: 101 }), false);
  assert.equal(tm.isSolidCircle(24, 24, 1, { ignoreEnemyPassableRampartsForId: 202 }), true);

  tm.armEnemyPassableRampartsClearOf(101, 24, 24, 4);
  assert.equal(tm.isSolidCircle(24, 24, 1, { ignoreEnemyPassableRampartsForId: 101 }), false);

  tm.armEnemyPassableRampartsClearOf(101, 40, 24, 4);
  assert.equal(tm.isSolidCircle(24, 24, 1, { ignoreEnemyPassableRampartsForId: 101 }), true);
});
