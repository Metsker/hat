// Synthesize a GlyphAST from a node-graph composition, so the unchanged compiler
// (compiler/spellBuilder.js) can turn it into a SpellIR exactly as it did for
// freehand ink. This is the whole point of the pivot: replace *only* the glyph
// front-end, keep the spell semantics, FX, and UI.
//
// Wrap-to-cast model: the player draws a sigil shape and any sign shapes, then a
// closed "wrap" of any shape around them to seal. The wrap is the compiler's
// "ring"; the inner shapes are matched (scale-invariantly) as the sigil (element)
// and signs (pure modifiers). Shapes may not overlap. Drawn sigil size = power.
//
// The GlyphAST shape here is the exact contract spellBuilder.js + semanticRules.js
// + spellQuality.js consume - every field they read is provided or safely defaulted.

import { clamp } from "../utils/geometry.js";
import { gridBounds } from "../grid/lattice.js";
import { matchShape } from "./patternRecognizer.js";
import { analyzeComposition } from "./composition.js";

const CLEAN_NEATNESS = 1;
const CLEAN_INSTABILITY = 0.22;

function noRingGlyph() {
  return {
    type: "GlyphAST",
    ring: { found: false, complete: false },
    primarySigil: null,
    unsupportedMultipleSigils: [],
    signs: [],
    unknowns: [],
    globalMetrics: { neatness: 0, radialSymmetry: 0, instability: 1 },
    warnings: []
  };
}

// Pixel ring (centre + bounding radius) from the wrap's node loop.
function ringFromWrap(wrap, anchor, spacing) {
  const b = gridBounds(wrap);
  return {
    found: true,
    complete: true,
    completeness: 1,
    neatness: CLEAN_NEATNESS,
    center: {
      x: anchor.x + ((b.minC + b.maxC) / 2) * spacing,
      y: anchor.y + ((b.minR + b.maxR) / 2) * spacing
    },
    radius: (Math.max(b.spanC, b.spanR) / 2) * spacing || spacing * 0.5,
    unsupportedMultipleRings: [],
    unsupportedNestedRings: []
  };
}

function sizeNormOf(stroke, referenceUnits) {
  const b = gridBounds(stroke);
  return clamp(Math.max(b.spanC, b.spanR) / referenceUnits);
}

// Pixel centroid of a stroke's distinct nodes - the sigil's position on screen,
// used as the emitter the cast barrage launches its fireballs from.
function centerOf(stroke, anchor, spacing) {
  const seen = new Set();
  let sc = 0;
  let sr = 0;
  let n = 0;
  for (const node of stroke) {
    const key = `${node.c},${node.r}`;
    if (seen.has(key)) continue;
    seen.add(key);
    sc += node.c;
    sr += node.r;
    n += 1;
  }
  if (!n) return { x: anchor.x, y: anchor.y };
  return { x: anchor.x + (sc / n) * spacing, y: anchor.y + (sr / n) * spacing };
}

/**
 * @param {{
 *   traces?: {c:number,r:number}[][],          // snapped node paths, one per stroke
 *   anchor?: {x:number,y:number},              // pixel position of grid node (0,0)
 *   spacing?: number,                          // grid spacing in pixels
 *   dictionary: { sigils?: any[], signs?: any[] },
 *   config: any
 * }} input
 * @returns {object} GlyphAST
 */
export function classifyPattern({ traces = [], anchor = { x: 0, y: 0 }, spacing, dictionary, config }) {
  const px = spacing ?? config.grid?.spacingPx ?? 64;
  const referenceUnits = config.grid?.referenceUnits ?? 5;
  const strokes = traces.filter((t) => Array.isArray(t) && t.length >= 2);

  const comp = analyzeComposition(strokes);
  if (!comp.sealed) {
    return noRingGlyph(); // no enclosing wrap yet -> nothing to cast
  }

  const ring = ringFromWrap(comp.wrap, anchor, px);

  // A wrap exists but shapes overlap -> invalid (no primary sigil).
  if (!comp.valid) {
    return {
      type: "GlyphAST",
      ring,
      primarySigil: null,
      unsupportedMultipleSigils: [],
      signs: [],
      unknowns: [],
      globalMetrics: { neatness: CLEAN_NEATNESS, radialSymmetry: 1, instability: 0.6 },
      warnings: ["shapes-overlap"]
    };
  }

  // Classify each inner shape: a sigil (element), a sign (modifier), or unknown.
  const classified = comp.inner.map((stroke) => {
    const sigil = matchShape(stroke, dictionary.sigils ?? []);
    if (sigil) {
      return { kind: "sigil", stroke, match: sigil };
    }
    const sign = matchShape(stroke, dictionary.signs ?? []);
    if (sign) {
      return { kind: "sign", stroke, match: sign };
    }
    return { kind: "unknown", stroke };
  });

  const sigilHits = classified.filter((x) => x.kind === "sigil");
  const signHits = classified.filter((x) => x.kind === "sign");
  const unknowns = classified
    .filter((x) => x.kind === "unknown")
    .map((_, i) => ({ candidateId: `u${i}`, radiusNorm: 0.5 }));

  if (!sigilHits.length) {
    return {
      type: "GlyphAST",
      ring,
      primarySigil: null,
      unsupportedMultipleSigils: [],
      signs: [],
      unknowns,
      globalMetrics: { neatness: CLEAN_NEATNESS, radialSymmetry: 1, instability: CLEAN_INSTABILITY },
      warnings: []
    };
  }

  const [primaryHit, ...extraSigils] = sigilHits;
  const primary = primaryHit.match.entry;
  const primarySigil = {
    id: primary.id,
    kind: "sigil",
    element: primary.element,
    confidence: primaryHit.match.confidence,
    neatness: CLEAN_NEATNESS,
    sizeNorm: sizeNormOf(primaryHit.stroke, referenceUnits),
    center: centerOf(primaryHit.stroke, anchor, px),
    semantic: primary.semantic ?? {}
  };

  // A second confident sigil inside the wrap trips the compiler's rejection.
  const unsupportedMultipleSigils = extraSigils.map((h) => ({
    id: h.match.entry.id,
    kind: "sigil",
    element: h.match.entry.element,
    confidence: h.match.confidence
  }));

  // Signs carry a manifestation and stat deltas; a direction sign also fixes the
  // spell's aim. The aim is intrinsic to the drawn shape's orientation (recognition
  // isn't rotation-invariant, so each of the 8 chevrons/brackets is one direction),
  // so the angle rides along on the matched dictionary entry.
  const signs = signHits.map((h) => {
    const entry = h.match.entry;
    const size = sizeNormOf(h.stroke, referenceUnits);
    return {
      id: entry.id,
      kind: "sign",
      semantic: entry.semantic ?? {},
      confidence: h.match.confidence,
      neatness: CLEAN_NEATNESS,
      sizeNorm: size,
      lengthNorm: size,
      layer: "outer",
      radiusNorm: 0.5,
      angleDeg: entry.semantic?.directionAngleDeg ?? 0
    };
  });

  return {
    type: "GlyphAST",
    ring,
    primarySigil,
    unsupportedMultipleSigils,
    signs,
    unknowns,
    globalMetrics: { neatness: CLEAN_NEATNESS, radialSymmetry: 1, instability: CLEAN_INSTABILITY },
    warnings: []
  };
}
