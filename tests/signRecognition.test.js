import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { normalizedEdgeSet } from "../src/lib/draw/parser/shapeNormalizer.js";
import { matchShape } from "../src/lib/draw/parser/patternRecognizer.js";

const signs = JSON.parse(
  readFileSync(new URL("../src/lib/draw/dictionary/signs.json", import.meta.url), "utf8")
);
const sigils = JSON.parse(
  readFileSync(new URL("../src/lib/draw/dictionary/sigils.json", import.meta.url), "utf8")
);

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

// The full node path a drawing of `cornerPattern` scaled by `scale` produces.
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

test("every sign's nodePattern recognizes as itself with full confidence", () => {
  for (const entry of signs) {
    const path = entry.nodePattern.map(([c, r]) => ({ c, r }));
    const match = matchShape(path, signs);
    assert.ok(match, `no match for ${entry.id}`);
    assert.equal(match.entry.id, entry.id, `${entry.id} matched ${match.entry?.id}`);
    assert.equal(match.confidence, 1);
  }
});

test("sign recognition is scale-invariant (2x and 3x are the same sign)", () => {
  for (const entry of signs) {
    for (const scale of [1, 2, 3]) {
      const match = matchShape(scaledTrace(entry.nodePattern, scale), signs);
      assert.ok(match, `${entry.id} @${scale}x did not match`);
      assert.equal(match.entry.id, entry.id, `${entry.id} @${scale}x matched ${match.entry?.id}`);
    }
  }
});

test("all sign shapes are pairwise distinct by at least two edges", () => {
  const sets = signs.map((s) => new Set(normalizedEdgeSet(s.nodePattern.map(([c, r]) => ({ c, r })))));
  for (let i = 0; i < sets.length; i++) {
    for (let j = i + 1; j < sets.length; j++) {
      let diff = 0;
      for (const e of sets[i]) if (!sets[j].has(e)) diff++;
      for (const e of sets[j]) if (!sets[i].has(e)) diff++;
      assert.ok(diff >= 2, `${signs[i].id} vs ${signs[j].id} differ by only ${diff} edge(s)`);
    }
  }
});

test("only intentionally shared compact signs overlap a sigil shape", () => {
  // The player-requested compact Void sigil shares Echo's tiny crossing shape.
  // classifyPattern resolves that ambiguity by placement: the central ambiguous
  // mark is the sigil, and non-central ambiguous marks can still be signs.
  for (const entry of signs) {
    const asSigil = matchShape(entry.nodePattern.map(([c, r]) => ({ c, r })), sigils);
    if (entry.id === "echo") {
      assert.equal(asSigil?.entry.id, "void");
    } else {
      assert.equal(asSigil, null, `${entry.id} was misread as sigil ${asSigil?.entry?.id}`);
    }
  }
});
