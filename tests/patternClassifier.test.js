import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { CONFIG } from "../src/lib/draw/config.js";
import { classifyPattern } from "../src/lib/draw/parser/patternClassifier.js";
import { compileSpell } from "../src/lib/draw/compiler/spellBuilder.js";

const dictionary = {
  sigils: JSON.parse(readFileSync(new URL("../src/lib/draw/dictionary/sigils.json", import.meta.url), "utf8")),
  signs: JSON.parse(readFileSync(new URL("../src/lib/draw/dictionary/signs.json", import.meta.url), "utf8"))
};

const ANCHOR = { x: 0, y: 0 };
const SPACING = CONFIG.grid.spacingPx;

const sigil = (id) => dictionary.sigils.find((s) => s.id === id);
const sign = (id) => dictionary.signs.find((s) => s.id === id);

// Place a corner pattern at a grid offset, returning a node path.
function place(pattern, dc, dr) {
  return pattern.map(([c, r]) => ({ c: c + dc, r: r + dr }));
}
// A rectangular wrap loop from (0,0) to (size,size).
const wrap = (size) => [
  { c: 0, r: 0 },
  { c: size, r: 0 },
  { c: size, r: size },
  { c: 0, r: size },
  { c: 0, r: 0 }
];

function compile(traces) {
  const glyphAST = classifyPattern({ traces, anchor: ANCHOR, spacing: SPACING, dictionary, config: CONFIG });
  return { glyphAST, ir: compileSpell({ glyphAST, config: CONFIG }) };
}

test("a sigil wrapped by a closed shape casts that element", () => {
  const fire = place(sigil("fire").nodePattern, 2, 2); // small, inside the wrap
  const { glyphAST, ir } = compile([fire, wrap(8)]);
  assert.equal(glyphAST.primarySigil.element, "fire");
  assert.equal(ir.active, true);
  assert.equal(ir.element, "fire");
});

test("a lone sigil with no wrap does not cast (wrap required)", () => {
  const { glyphAST, ir } = compile([place(sigil("fire").nodePattern, 2, 2)]);
  assert.equal(glyphAST.ring.found, false);
  assert.equal(ir.active, false);
});

test("the wrap can be any shape and is not read as a sigil", () => {
  // The wrap loop is literally an Earth (square) shape, but as the encloser it is
  // the ring, not a second sigil - the inner triangle is the only sigil.
  const fire = place(sigil("fire").nodePattern, 3, 3);
  const { glyphAST, ir } = compile([fire, wrap(8)]);
  assert.equal(glyphAST.primarySigil.id, "fire");
  assert.deepEqual(glyphAST.unsupportedMultipleSigils, []);
  assert.equal(ir.element, "fire");
});

test("a direction sign inside the wrap aims the spell", () => {
  const fire = place(sigil("fire").nodePattern, 1, 1);
  const east = place(sign("aim-e").nodePattern, 5, 5); // separate area
  const { glyphAST, ir } = compile([fire, east, wrap(8)]);
  assert.equal(ir.active, true);
  assert.equal(ir.element, "fire");
  assert.equal(glyphAST.signs.length, 1);
  assert.equal(ir.primaryManifestation, "projectile");
  assert.ok(ir.directionCoherence > 0); // a direction sign aims the spell
  assert.ok(ir.direction.x > 0); // east -> +x
  assert.ok(Math.abs(ir.direction.y) < 0.01); // no vertical component
});

test("each of the 8 direction signs aims the spell that way", () => {
  // Screen convention: +x is east, -y is north (vectorFromAngleDeg).
  const cases = [
    ["aim-e", +1, 0],
    ["aim-w", -1, 0],
    ["aim-n", 0, -1],
    ["aim-s", 0, +1],
    ["aim-ne", +1, -1],
    ["aim-nw", -1, -1],
    ["aim-se", +1, +1],
    ["aim-sw", -1, +1]
  ];
  for (const [id, sx, sy] of cases) {
    const fire = place(sigil("fire").nodePattern, 1, 1);
    const arrow = place(sign(id).nodePattern, 5, 5);
    const { glyphAST, ir } = compile([fire, arrow, wrap(9)]);
    assert.equal(glyphAST.signs.length, 1, `${id} not recognized as a sign`);
    assert.equal(glyphAST.signs[0].id, id, `${id} matched ${glyphAST.signs[0].id}`);
    assert.ok(ir.directionCoherence > 0, `${id} produced no direction`);
    const sign_x = Math.sign(Math.abs(ir.direction.x) < 1e-6 ? 0 : ir.direction.x);
    const sign_y = Math.sign(Math.abs(ir.direction.y) < 1e-6 ? 0 : ir.direction.y);
    assert.equal(sign_x, sx, `${id} x aim wrong`);
    assert.equal(sign_y, sy, `${id} y aim wrong`);
  }
});

test("overlapping shapes inside the wrap are invalid", () => {
  // Triangle with a node sitting on the wrap's boundary (c = 0).
  const fire = place(sigil("fire").nodePattern, 0, 3);
  const { glyphAST, ir } = compile([fire, wrap(8)]);
  assert.ok(glyphAST.warnings.includes("shapes-overlap"));
  assert.equal(ir.active, false);
});

test("two sigils inside one wrap are rejected as multiple sigils", () => {
  const fireA = place(sigil("fire").nodePattern, 1, 1);
  const fireB = place(sigil("fire").nodePattern, 4, 4);
  const { glyphAST, ir } = compile([fireA, fireB, wrap(8)]);
  assert.equal(glyphAST.unsupportedMultipleSigils.length, 1);
  assert.equal(ir.status, "Multiple sigils detected");
  assert.equal(ir.active, false);
});

test("the primary sigil carries its pixel centre (the barrage's emitter)", () => {
  const fire = place(sigil("fire").nodePattern, 2, 2);
  const { glyphAST } = compile([fire, wrap(8)]);
  // Centroid of the distinct placed nodes, in pixels (anchor at origin).
  const distinct = [...new Map(fire.map((n) => [`${n.c},${n.r}`, n])).values()];
  const cx = (distinct.reduce((s, n) => s + n.c, 0) / distinct.length) * SPACING;
  const cy = (distinct.reduce((s, n) => s + n.r, 0) / distinct.length) * SPACING;
  assert.ok(glyphAST.primarySigil.center, "no sigil centre");
  assert.ok(Math.abs(glyphAST.primarySigil.center.x - cx) < 1e-6);
  assert.ok(Math.abs(glyphAST.primarySigil.center.y - cy) < 1e-6);
});

test("no speed sign leaves the cast interval at its 1s baseline", () => {
  const fire = place(sigil("fire").nodePattern, 2, 2);
  const { ir } = compile([fire, wrap(8)]);
  assert.equal(ir.active, true);
  assert.equal(ir.castIntervalScale, 1);
});

test("a hasten sign lowers the cast-interval scale by a flat step, slow raises it", () => {
  const fire = place(sigil("fire").nodePattern, 1, 1);
  const hasten = compile([fire, place(sign("hasten").nodePattern, 4, 4), wrap(9)]).ir;
  const slow = compile([fire, place(sign("slow").nodePattern, 4, 4), wrap(9)]).ir;
  assert.equal(hasten.castIntervalScale, 0.5); // 1 + (-0.5)
  assert.equal(slow.castIntervalScale, 1.5); // 1 + (+0.5)
});

test("speed signs stack additively, not multiplicatively (two slow = 2.0, not 4.0)", () => {
  const fire = place(sigil("fire").nodePattern, 1, 1);
  const a = place(sign("slow").nodePattern, 1, 5);
  const b = place(sign("slow").nodePattern, 5, 5);
  const { glyphAST, ir } = compile([fire, a, b, wrap(12)]);
  assert.equal(glyphAST.signs.length, 2);
  assert.ok(glyphAST.signs.every((s) => s.id === "slow"));
  assert.equal(ir.castIntervalScale, 2); // flat: 1 + 0.5 + 0.5, not compounded 2*2
});

test("a hasten and a slow sign cancel to the baseline (flat -0.5 + 0.5)", () => {
  const fire = place(sigil("fire").nodePattern, 1, 1);
  const hasten = place(sign("hasten").nodePattern, 1, 5);
  const slow = place(sign("slow").nodePattern, 5, 5);
  const { ir } = compile([fire, hasten, slow, wrap(12)]);
  assert.equal(ir.castIntervalScale, 1);
});

test("a speed sign does not aim the spell (undirected -> area barrage)", () => {
  const fire = place(sigil("fire").nodePattern, 1, 1);
  const { ir } = compile([fire, place(sign("hasten").nodePattern, 4, 4), wrap(9)]);
  assert.equal(ir.castIntervalScale, 0.5);
  assert.equal(ir.directionCoherence, 0); // no aim -> wrap-area detonation
  assert.ok(Math.hypot(ir.direction.x, ir.direction.y) < 1e-6);
});

test("speed and aim signs combine: hasten keeps the east aim", () => {
  const fire = place(sigil("fire").nodePattern, 1, 1);
  const east = place(sign("aim-e").nodePattern, 4, 1);
  const hasten = place(sign("hasten").nodePattern, 4, 5);
  const { glyphAST, ir } = compile([fire, east, hasten, wrap(11)]);
  assert.equal(glyphAST.signs.length, 2);
  assert.equal(ir.castIntervalScale, 0.5); // hasten still applies
  assert.ok(ir.direction.x > 0); // east aim survives
  assert.ok(Math.abs(ir.direction.y) < 0.01);
});

test("every sigil casts when wrapped, and bigger sigil = stronger", () => {
  for (const entry of dictionary.sigils) {
    const small = compile([place(entry.nodePattern, 3, 3), wrap(12)]).ir;
    assert.equal(small.active, true, `${entry.id} did not cast`);
    assert.equal(small.element, entry.element);

    const big = compile([place(entry.nodePattern.map(([c, r]) => [c * 2, r * 2]), 3, 3), wrap(16)]).ir;
    assert.ok(big.effectScale > small.effectScale, `${entry.id}: ${big.effectScale} !> ${small.effectScale}`);
  }
});

test("sign mods aggregate key-wise into ir.mods (split + pierce + echo)", () => {
  const fire = place(sigil("fire").nodePattern, 1, 1);
  const split = place(sign("split").nodePattern, 5, 1);
  const pierce = place(sign("pierce").nodePattern, 1, 5);
  const echo = place(sign("echo").nodePattern, 5, 5);
  const { ir } = compile([fire, split, pierce, echo, wrap(9)]);
  assert.equal(ir.active, true);
  assert.equal(ir.mods.split, sign("split").semantic.mods.split);
  assert.equal(ir.mods.pierce, sign("pierce").semantic.mods.pierce);
  assert.equal(ir.mods.echo, sign("echo").semantic.mods.echo);
});

test("stacked mod signs sum (two splits = double the extra bolts)", () => {
  const fire = place(sigil("fire").nodePattern, 1, 1);
  const a = place(sign("split").nodePattern, 6, 1);
  const b = place(sign("split").nodePattern, 1, 6);
  const { ir } = compile([fire, a, b, wrap(10)]);
  assert.equal(ir.active, true);
  assert.equal(ir.mods.split, 2 * sign("split").semantic.mods.split);
});

test("a Range sign adds a flat range boost and does not aim the spell", () => {
  const fire = place(sigil("fire").nodePattern, 1, 1);
  const range = place(sign("range").nodePattern, 4, 4);
  const { glyphAST, ir } = compile([fire, range, wrap(10)]);
  assert.equal(ir.active, true);
  assert.equal(glyphAST.signs.length, 1);
  assert.equal(glyphAST.signs[0].id, "range");
  assert.equal(ir.mods.rangeBoost, 1);
  assert.equal(Math.hypot(ir.direction.x, ir.direction.y), 0);
});

test("Range signs stack additively (two = double the flat boost)", () => {
  const fire = place(sigil("fire").nodePattern, 1, 1);
  const a = place(sign("range").nodePattern, 1, 6);
  const b = place(sign("range").nodePattern, 6, 1);
  const { ir } = compile([fire, a, b, wrap(12)]);
  assert.equal(ir.active, true);
  assert.equal(ir.mods.rangeBoost, 2);
});

test("mod signs are pure modifiers: they do not aim the spell", () => {
  const fire = place(sigil("fire").nodePattern, 1, 1);
  const seek = place(sign("seek").nodePattern, 5, 5);
  const { ir } = compile([fire, seek, wrap(9)]);
  assert.equal(ir.active, true);
  assert.equal(ir.mods.seek, 1);
  assert.equal(Math.hypot(ir.direction.x, ir.direction.y), 0);
});

test("origin signs compile as pure origin modifiers", () => {
  const fire = place(sigil("fire").nodePattern, 1, 1);
  const originWrap = place(sign("origin-wrap").nodePattern, 5, 1);
  const originPlayer = place(sign("origin-player").nodePattern, 1, 5);
  const { glyphAST, ir } = compile([fire, originWrap, originPlayer, wrap(10)]);
  assert.equal(ir.active, true);
  assert.deepEqual(
    glyphAST.signs.map((s) => s.id).sort(),
    ["origin-player", "origin-wrap"]
  );
  assert.equal(ir.mods.originWrap, 1);
  assert.equal(ir.mods.originPlayer, 1);
  assert.equal(Math.hypot(ir.direction.x, ir.direction.y), 0);
});

test("wrap-burst compiles as a timing-only whole-ring modifier", () => {
  const earth = place(sigil("earth").nodePattern, 1, 1);
  const wrapBurst = place(sign("wrap-burst").nodePattern, 5, 1);
  const { glyphAST, ir } = compile([earth, wrapBurst, wrap(10)]);
  assert.equal(ir.active, true);
  assert.deepEqual(
    glyphAST.signs.map((s) => s.id),
    ["wrap-burst"]
  );
  assert.equal(ir.mods.originWrap, undefined);
  assert.equal(ir.mods.originPlayer, undefined);
  assert.equal(ir.mods.wrapBurst, 1);
  assert.equal(Math.hypot(ir.direction.x, ir.direction.y), 0);
});
