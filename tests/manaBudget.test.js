import assert from "node:assert/strict";
import test from "node:test";

import { activeShapeNodeCount, wouldExceedShapeMana } from "../src/lib/game/manaBudget.js";

test("per-shape mana rejects connecting two shapes when the merged result is too large", () => {
  const strokes = [
    [
      { c: 0, r: 0 },
      { c: 1, r: 0 },
      { c: 2, r: 0 }
    ],
    [
      { c: 4, r: 0 },
      { c: 5, r: 0 },
      { c: 6, r: 0 }
    ]
  ];
  const visited = [
    { c: 2, r: 0 },
    { c: 3, r: 0 }
  ];

  assert.equal(wouldExceedShapeMana(strokes, visited, { c: 4, r: 0 }, 6), true);
  assert.equal(wouldExceedShapeMana(strokes, visited, { c: 4, r: 0 }, 7), false);
});

test("active shape count reflects the connected shape being drawn", () => {
  const strokes = [[{ c: 0, r: 0 }, { c: 1, r: 0 }]];
  const visited = [{ c: 1, r: 0 }, { c: 2, r: 0 }, { c: 3, r: 0 }];

  assert.equal(activeShapeNodeCount(strokes, visited), 4);
  assert.equal(activeShapeNodeCount(strokes, []), 0);
});
