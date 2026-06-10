// Scale-invariant shape recognition - the deterministic replacement for the
// fuzzy freehand stroke-matching front-end. A traced glyph reduces to a
// canonical, scale-normalized edge set (see shapeNormalizer.js); recognition is
// just a comparison against each dictionary entry's `nodePattern` (a minimal
// corner polygon in grid coordinates). No scoring, no thresholds: an exact match
// is confidence 1, a single-edge slip is 0.85 (only when unambiguous), anything
// further is unrecognized.

import { normalizedEdgeSet } from "./shapeNormalizer.js";
import type { DictionaryEntry, GridNode, ShapeMatch } from "../types.js";

const SINGLE_EDGE_CONFIDENCE = 0.85;

/** Template `nodePattern` is [[c,r], ...]; normalize it like a live trace. */
function templateEdgeSet(nodePattern: number[][]): string[] {
  return normalizedEdgeSet(nodePattern.map(([c, r]) => ({ c, r })));
}

/**
 * Compare a trace's canonical edge set against a template's, split by direction:
 * `missing` = template edges the trace lacks (it drew a *smaller* shape), `extra` =
 * trace edges the template lacks (stray marks). `distance` is their sum (the
 * symmetric difference).
 */
function edgeSetDiff(traceSet: string[], templateSet: string[]) {
  const trace = new Set(traceSet);
  const template = new Set(templateSet);
  let missing = 0;
  let extra = 0;
  for (const edge of templateSet) {
    if (!trace.has(edge)) missing += 1;
  }
  for (const edge of traceSet) {
    if (!template.has(edge)) extra += 1;
  }
  return { distance: missing + extra, missing, extra };
}

/**
 * Match a traced node path against dictionary entries carrying a `nodePattern`.
 * Returns `{ entry, confidence, distance }` for the best match, or null. Generic
 * over the entry type so a matched sigil/sign keeps its full type for callers.
 */
export function matchShape<E extends DictionaryEntry>(
  path: GridNode[],
  entries: E[] | undefined
): ShapeMatch<E> | null {
  const traceSet = normalizedEdgeSet(path);
  if (!traceSet.length) {
    return null;
  }

  const scored = (entries ?? [])
    .filter((entry): entry is E & { nodePattern: number[][] } =>
      Array.isArray(entry.nodePattern) && entry.nodePattern.length >= 2
    )
    .map((entry) => ({ entry, ...edgeSetDiff(traceSet, templateEdgeSet(entry.nodePattern)) }))
    .sort((a, b) => a.distance - b.distance);

  const best = scored[0];
  if (!best) {
    return null;
  }
  if (best.distance === 0) {
    return { entry: best.entry, confidence: 1, distance: 0 };
  }
  // One *stray* edge is forgiven (the trace still contains the whole template), but
  // a *missing* edge is not: an open L is the triangle minus its hypotenuse, a
  // genuinely different, smaller shape - not a slip. Also require the match be
  // unambiguous: no other template equally close.
  if (
    best.distance === 1 &&
    best.missing === 0 &&
    (scored.length < 2 || scored[1].distance >= 2)
  ) {
    return { entry: best.entry, confidence: SINGLE_EDGE_CONFIDENCE, distance: 1 };
  }
  return null;
}
