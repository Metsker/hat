import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { CONFIG } from "../src/lib/draw/config.js";
import { snapTrace } from "../src/lib/draw/grid/lattice.js";
import { normalizedEdgeSet } from "../src/lib/draw/parser/shapeNormalizer.js";
import { matchShape } from "../src/lib/draw/parser/patternRecognizer.js";

const sigils = JSON.parse(
  readFileSync(new URL("../src/lib/draw/dictionary/sigils.json", import.meta.url), "utf8")
);

function sigil(id) {
  const entry = sigils.find((s) => s.id === id);
  assert.ok(entry, `missing sigil ${id}`);
  return entry;
}

const gcd = (a, b) => {
  a = Math.abs(a);
  b = Math.abs(b);
  while (b) [a, b] = [b, a % b];
  return a;
};

// Every integer grid node a straight move from a to b crosses, inclusive.
function lineNodes(a, b) {
  const dc = b.c - a.c;
  const dr = b.r - a.r;
  const steps = gcd(dc, dr) || 1;
  const out = [];
  for (let k = 0; k <= steps; k++) out.push({ c: a.c + (dc / steps) * k, r: a.r + (dr / steps) * k });
  return out;
}

// The full node path a drawing of `cornerPattern` scaled by `scale` produces -
// every node the pointer would cross, mids included (as real snapping captures).
function scaledTrace(cornerPattern, scale) {
  const verts = cornerPattern.map(([c, r]) => ({ c: c * scale, r: r * scale }));
  const path = [];
  for (let i = 1; i < verts.length; i++) {
    for (const n of lineNodes(verts[i - 1], verts[i])) {
      const last = path[path.length - 1];
      if (!last || last.c !== n.c || last.r !== n.r) path.push(n);
    }
  }
  return path;
}

test("every sigil's nodePattern recognizes as itself with full confidence", () => {
  for (const entry of sigils) {
    const path = entry.nodePattern.map(([c, r]) => ({ c, r }));
    const match = matchShape(path, sigils);
    assert.ok(match, `no match for ${entry.id}`);
    assert.equal(match.entry.id, entry.id);
    assert.equal(match.confidence, 1);
  }
});

test("recognition is scale-invariant: a 2x and a 3x shape are the same spell", () => {
  for (const entry of sigils) {
    for (const scale of [1, 2, 3]) {
      const match = matchShape(scaledTrace(entry.nodePattern, scale), sigils);
      assert.ok(match, `${entry.id} @${scale}x did not match`);
      assert.equal(match.entry.id, entry.id, `${entry.id} @${scale}x matched ${match.entry?.id}`);
    }
  }
});

test("all five sigil shapes are pairwise distinct by at least two edges", () => {
  const sets = sigils.map((s) => new Set(normalizedEdgeSet(s.nodePattern.map(([c, r]) => ({ c, r })))));
  for (let i = 0; i < sets.length; i++) {
    for (let j = i + 1; j < sets.length; j++) {
      let diff = 0;
      for (const e of sets[i]) if (!sets[j].has(e)) diff++;
      for (const e of sets[j]) if (!sets[i].has(e)) diff++;
      assert.ok(diff >= 2, `${sigils[i].id} vs ${sigils[j].id} differ by only ${diff} edge(s)`);
    }
  }
});

test("recognition is order- and direction-invariant (shape only)", () => {
  const fire = sigil("fire");
  const forward = normalizedEdgeSet(fire.nodePattern.map(([c, r]) => ({ c, r })));
  const reversed = [...fire.nodePattern].reverse().map(([c, r]) => ({ c, r }));
  assert.deepEqual(normalizedEdgeSet(reversed), forward);
  assert.equal(matchShape(reversed, sigils).entry.id, "fire");
});

test("an unrelated shape (a plain line) is not recognized", () => {
  const line = [{ c: 0, r: 0 }, { c: 1, r: 0 }, { c: 2, r: 0 }];
  assert.equal(matchShape(line, sigils), null);
});

test("an open right angle (the triangle minus its hypotenuse) is not fire", () => {
  // Fire is the closed triangle (0,1)-(1,1)-(1,0)-(0,1). This L draws only two of
  // its three edges; the missing hypotenuse makes it a different, open shape.
  const ell = [{ c: 1, r: 2 }, { c: 2, r: 2 }, { c: 2, r: 1 }];
  assert.equal(matchShape(ell, sigils), null);
});

test("a stray extra edge on a sigil is still forgiven", () => {
  // The full fire triangle plus a tail to the 4th corner (0,0): every template edge
  // is still present and the extra edge stays inside the same bounding box, so this
  // is a tolerated stray mark, not a missing edge.
  const fireWithSpur = [
    { c: 0, r: 1 }, { c: 1, r: 1 }, { c: 1, r: 0 }, { c: 0, r: 1 }, { c: 0, r: 0 }
  ];
  const match = matchShape(fireWithSpur, sigils);
  assert.equal(match?.entry.id, "fire");
});

test("snapping raw pointer input recovers the shape at any scale", () => {
  const anchor = { x: 300, y: 280 };
  const spacing = CONFIG.grid.spacingPx;
  const fire = sigil("fire");

  for (const scale of [1, 2]) {
    const verts = fire.nodePattern.map(([c, r]) => ({ x: anchor.x + c * scale * spacing, y: anchor.y + r * scale * spacing }));
    const points = [];
    for (let i = 1; i < verts.length; i++) {
      const a = verts[i - 1];
      const b = verts[i];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      const steps = Math.max(1, Math.round(len / 4));
      for (let k = 0; k <= steps; k++) {
        const t = k / steps;
        points.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      }
    }
    const path = snapTrace(points, anchor, CONFIG);
    const match = matchShape(path, sigils);
    assert.equal(match?.entry.id, "fire", `scale ${scale}x failed to recover fire`);
  }
});
