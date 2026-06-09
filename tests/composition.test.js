import assert from "node:assert/strict";
import test from "node:test";

import { analyzeComposition } from "../src/lib/draw/parser/composition.js";

const box = (size) => [
  { c: 0, r: 0 },
  { c: size, r: 0 },
  { c: size, r: size },
  { c: 0, r: size },
  { c: 0, r: 0 }
];
const triangle = (dc, dr) => [
  { c: dc, r: dr + 1 },
  { c: dc + 1, r: dr + 1 },
  { c: dc + 1, r: dr },
  { c: dc, r: dr + 1 }
];

test("a single stroke is never sealed (a wrap needs contents)", () => {
  assert.equal(analyzeComposition([box(6)]).sealed, false);
  assert.equal(analyzeComposition([triangle(2, 2)]).sealed, false);
});

test("the enclosing closed stroke is found as the wrap, regardless of draw order", () => {
  const inner = triangle(2, 2);
  const outer = box(8);
  for (const order of [[inner, outer], [outer, inner]]) {
    const result = analyzeComposition(order);
    assert.equal(result.sealed, true);
    assert.equal(result.valid, true);
    assert.equal(result.wrap, outer);
    assert.deepEqual(result.inner, [inner]);
  }
});

test("no wrap when nothing encloses the others", () => {
  // Two separate triangles, neither enclosing the other.
  const result = analyzeComposition([triangle(1, 1), triangle(5, 5)]);
  assert.equal(result.sealed, false);
});

test("a shape touching the wrap boundary is an overlap", () => {
  const touching = triangle(0, 3); // node at c = 0 sits on the wrap edge
  const result = analyzeComposition([touching, box(8)]);
  assert.equal(result.sealed, true);
  assert.equal(result.valid, false);
  assert.equal(result.reason, "overlap");
});

test("two inner shapes sharing a node overlap", () => {
  const a = triangle(2, 2);
  const b = triangle(3, 2); // shares node (3,3) with a's (3,3)? offset to force a shared node
  const result = analyzeComposition([a, b, box(10)]);
  assert.equal(result.valid, false);
  assert.equal(result.reason, "overlap");
});

test("two well-separated inner shapes are valid", () => {
  const result = analyzeComposition([triangle(1, 1), triangle(5, 5), box(10)]);
  assert.equal(result.sealed, true);
  assert.equal(result.valid, true);
  assert.equal(result.inner.length, 2);
});
