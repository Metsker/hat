import assert from "node:assert/strict";
import test from "node:test";

import { floorTraceFromWorldPoints } from "../src/lib/game/floorTrace.js";
import { buildDungeonRoomLevel, dungeonInscriptionPoints, generateDungeonMap } from "../src/lib/game/dungeonMap.js";

test("floor traces convert room-local tile centers to stable brush nodes", () => {
  const room = generateDungeonMap({ roomCount: 1, seed: 1 }).rooms[0];
  const level = buildDungeonRoomLevel(room);
  const spacing = level.tileSize * level.scale;
  const pattern = [
    [0, 0],
    [1, 1],
    [0, 1],
    [1, 0]
  ];

  const points = dungeonInscriptionPoints(level, pattern);
  const trace = floorTraceFromWorldPoints(points, spacing);

  assert.deepEqual(
    trace,
    points.map((point) => ({
      c: Math.floor(point.x / spacing),
      r: Math.floor(point.y / spacing)
    }))
  );
});

test("floor traces collapse repeated adjacent nodes", () => {
  const spacing = 96;
  const points = [
    { x: 1.5 * spacing, y: 2.5 * spacing },
    { x: 1.5 * spacing, y: 2.5 * spacing },
    { x: 2.5 * spacing, y: 2.5 * spacing }
  ];

  assert.deepEqual(floorTraceFromWorldPoints(points, spacing), [
    { c: 1, r: 2 },
    { c: 2, r: 2 }
  ]);
});
