import assert from "node:assert/strict";
import test from "node:test";

import { analyzeComposition, findSealedGroups } from "../src/lib/draw/parser/composition.js";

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

// A box shifted right by `dx` columns, so two boxes can sit side by side.
const boxAt = (dx, size) => box(size).map((n) => ({ c: n.c + dx, r: n.r }));

test("a wrap seals only what it encloses; a shape outside it is ignored", () => {
  // A box around one triangle, plus a far triangle entirely outside the box.
  const inner = triangle(2, 2);
  const outside = triangle(20, 20);
  const result = analyzeComposition([inner, box(8), outside]);
  assert.equal(result.sealed, true);
  assert.equal(result.valid, true);
  assert.deepEqual(result.inner, [inner]); // the outsider is not pulled into the seal
});

test("findSealedGroups returns one group for a single wrap", () => {
  const inner = triangle(2, 2);
  const outer = box(8);
  const groups = findSealedGroups([inner, outer]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].wrap, outer);
  assert.deepEqual(groups[0].inner, [inner]);
});

test("findSealedGroups finds every disjoint seal at once (multiple spells)", () => {
  // Two side-by-side wraps, each enclosing its own triangle - the screenshot case.
  const triL = triangle(2, 2);
  const boxL = box(6);
  const triR = triangle(22, 2);
  const boxR = boxAt(20, 6);
  const groups = findSealedGroups([triL, boxL, triR, boxR]);
  assert.equal(groups.length, 2);
  const wraps = groups.map((g) => g.wrap);
  assert.ok(wraps.includes(boxL) && wraps.includes(boxR));
  // Each group claims only its own inner triangle.
  for (const g of groups) {
    assert.equal(g.inner.length, 1);
  }
  assert.deepEqual(
    groups.flatMap((g) => g.inner).sort((a, b) => a[0].c - b[0].c),
    [triL, triR]
  );
});

test("findSealedGroups skips an overlapping wrap but keeps a clean one", () => {
  const triClean = triangle(2, 2);
  const boxClean = box(6);
  const touching = triangle(20, 3); // sits on its wrap's left edge -> overlap
  const boxMessy = boxAt(20, 6);
  const groups = findSealedGroups([triClean, boxClean, touching, boxMessy]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].wrap, boxClean);
});

test("findSealedGroups returns nothing when no wrap encloses anything", () => {
  assert.deepEqual(findSealedGroups([triangle(1, 1), triangle(9, 9)]), []);
});
