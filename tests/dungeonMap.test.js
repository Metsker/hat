import assert from "node:assert/strict";
import test from "node:test";

import {
  buildDungeonRoomLevel,
  dungeonDoorPoint,
  dungeonEntryPoint,
  dungeonInscriptionPoints,
  dungeonInscriptionTiles,
  dungeonMapSnapshot,
  generateDungeonMap,
  isDungeonFloorTile,
  tileCenterPoint,
  oppositeDirection
} from "../src/lib/game/dungeonMap.js";

test("generated dungeon rooms are connected through bidirectional exits", () => {
  const dungeon = generateDungeonMap({ roomCount: 12, seed: 42, signIds: ["hasten", "split"] });
  assert.equal(dungeon.startId, 0);
  assert.equal(dungeon.rooms.length, 12);

  const seen = new Set([dungeon.startId]);
  const queue = [dungeon.startId];
  while (queue.length) {
    const id = queue.shift();
    const room = dungeon.rooms[id];
    for (const [dir, next] of Object.entries(room.exits)) {
      assert.equal(dungeon.rooms[next].exits[oppositeDirection(dir)], room.id);
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }

  assert.equal(seen.size, dungeon.rooms.length);
});

test("generated dungeon includes the prototype room types", () => {
  const dungeon = generateDungeonMap({ roomCount: 10, seed: 7, signIds: ["hasten", "split", "pierce"] });
  const types = new Set(dungeon.rooms.map((room) => room.type));

  assert.equal(types.has("gates"), true);
  assert.equal(types.has("core"), true);
  assert.equal(types.has("sign"), true);
  assert.equal(dungeon.rooms[0].type, "sign");
  assert.equal(dungeon.rooms[0].signId, "hasten");
});

test("dungeon room levels use the compact room shell", () => {
  const room = generateDungeonMap({ roomCount: 1, seed: 1 }).rooms[0];
  const level = buildDungeonRoomLevel(room);

  assert.equal(level.width, 22);
  assert.equal(level.height, 17);
  assert.equal(level.rows.length, level.height);
  assert.equal(level.rows.every((row) => row.length === level.width), true);
  assert.deepEqual(level.spawn, { x: 11, y: 8 });
});

test("dungeon room decor leaves the center drawable area clear", () => {
  const room = generateDungeonMap({ roomCount: 1, seed: 1 }).rooms[0];
  const level = buildDungeonRoomLevel(room);
  const center = { x: level.width / 2, y: level.height / 2 };

  for (const decor of level.decor ?? []) {
    const nearestX = Math.max(decor.x, Math.min(center.x, decor.x + 1));
    const nearestY = Math.max(decor.y, Math.min(center.y, decor.y + 1));
    assert.equal(Math.hypot(center.x - nearestX, center.y - nearestY) > 1.35, true);
  }
});

test("dungeon entry points land on floor tile centers", () => {
  const room = generateDungeonMap({ roomCount: 1, seed: 1 }).rooms[0];
  const level = buildDungeonRoomLevel(room);
  const tilePx = level.tileSize * level.scale;

  for (const from of [null, "north", "east", "south", "west"]) {
    const point = dungeonEntryPoint(level, from);
    const tx = Math.floor(point.x / tilePx);
    const ty = Math.floor(point.y / tilePx);

    assert.equal(point.x, (tx + 0.5) * tilePx);
    assert.equal(point.y, (ty + 0.5) * tilePx);
    assert.equal(isDungeonFloorTile(level, tx, ty), true);
  }
});

test("dungeon room doors live off the drawable floor", () => {
  const room = generateDungeonMap({ roomCount: 1, seed: 1 }).rooms[0];
  const level = buildDungeonRoomLevel(room);
  const tilePx = level.tileSize * level.scale;

  for (const dir of ["north", "east", "south", "west"]) {
    const point = dungeonDoorPoint(level, dir);
    const tx = Math.floor(point.x / tilePx);
    const ty = Math.floor(point.y / tilePx);

    assert.equal(isDungeonFloorTile(level, tx, ty), false);
    assert.equal(Math.hypot(point.x - dungeonEntryPoint(level, dir).x, point.y - dungeonEntryPoint(level, dir).y) <= tilePx * 4, true);
  }
});

test("core room decor stays clear of the core footprint", () => {
  const dungeon = generateDungeonMap({ roomCount: 10, seed: 7 });
  const coreRoom = dungeon.rooms.find((room) => room.type === "core");
  assert.ok(coreRoom);

  const coreLevel = buildDungeonRoomLevel(coreRoom);
  const center = { x: coreLevel.width / 2, y: coreLevel.height / 2 };
  for (const decor of coreLevel.decor ?? []) {
    const nearestX = Math.max(decor.x, Math.min(center.x, decor.x + 1));
    const nearestY = Math.max(decor.y, Math.min(center.y, decor.y + 1));
    assert.equal(Math.hypot(center.x - nearestX, center.y - nearestY) > 1.35, true);
  }
});

test("dungeon inscriptions use the same floor nodes as player drawing", () => {
  const room = generateDungeonMap({ roomCount: 1, seed: 1 }).rooms[0];
  const level = buildDungeonRoomLevel(room);
  const pattern = [
    [0, 0],
    [1, 0],
    [1, 1],
    [2, 1],
    [2, 2]
  ];

  const tiles = dungeonInscriptionTiles(level, pattern);
  const points = dungeonInscriptionPoints(level, pattern);

  assert.equal(tiles.length, pattern.length);
  assert.equal(points.length, pattern.length);
  for (let i = 0; i < tiles.length; i += 1) {
    const tile = tiles[i];
    const point = points[i];
    assert.ok(tile);
    assert.ok(point);
    assert.equal(isDungeonFloorTile(level, tile.tx, tile.ty), true);
    assert.deepEqual(point, tileCenterPoint(level, tile));
  }
});

test("dungeon map snapshot marks current, explored, unexplored, and link state", () => {
  const dungeon = generateDungeonMap({ roomCount: 4, seed: 3, signIds: ["hasten"] });
  dungeon.rooms[0].explored = true;
  dungeon.rooms[1].explored = true;
  dungeon.rooms[1].completed = true;

  const snapshot = dungeonMapSnapshot(dungeon, 1);
  assert.equal(snapshot.rooms.find((room) => room.id === 1)?.current, true);
  assert.equal(snapshot.rooms.find((room) => room.id === 0)?.explored, true);
  assert.equal(snapshot.rooms.some((room) => !room.explored), true);
  assert.equal(snapshot.rooms.find((room) => room.id === 1)?.completed, true);
  assert.equal(snapshot.links.some((link) => link.explored), true);
  assert.equal(snapshot.links.some((link) => !link.explored), true);
});
