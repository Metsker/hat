// Multi-stroke composition analysis for the wrap-to-cast model. The player draws
// a sigil shape and any sign shapes, then a closed "wrap" of any shape around
// them to seal and cast. This module finds the wrap (the closed stroke that
// encloses the others - the compiler's "ring"), and enforces the no-overlap rule:
// the inner shapes may not touch or cross each other or the wrap.
//
// All geometry is on the integer node grid ({c, r}); strokes are node paths.

import { corners } from "./shapeNormalizer.js";
import type { GridNode, Trace } from "../types.js";

/** A pair of node endpoints making one edge. */
type Edge = [GridNode, GridNode];

/** A simple polygon as its corner vertices (no closing duplicate). */
type Polygon = GridNode[];

/**
 * Result of analyzing accumulated strokes for a sealed composition:
 *  - not sealed: no enclosing wrap yet (pending)
 *  - sealed but invalid: a wrap exists, but shapes overlap
 *  - sealed and valid: a clean composition, ready to read
 */
export type Composition =
  | { sealed: false }
  | { sealed: true; valid: false; wrap: Trace; reason: "overlap" }
  | { sealed: true; valid: true; wrap: Trace; inner: Trace[] };

/** A clean, ready-to-read seal: a wrap and the shapes it encloses. */
export interface SealedGroup {
  wrap: Trace;
  inner: Trace[];
}

function sameNode(a: GridNode, b: GridNode): boolean {
  return a.c === b.c && a.r === b.r;
}

/** Corner vertices of a closed stroke (a simple polygon), or null if it's open. */
function polygonOf(path: Trace): Polygon | null {
  const cs = corners(path);
  if (cs.length < 4 || !sameNode(cs[0], cs[cs.length - 1])) {
    return null; // need >= 3 vertices and a closing return to count as a loop
  }
  return cs.slice(0, -1);
}

/** Consecutive-node edges of a path, as [a, b] pairs. */
function edgesOf(path: Trace): Edge[] {
  const edges: Edge[] = [];
  for (let i = 1; i < path.length; i += 1) {
    edges.push([path[i - 1], path[i]]);
  }
  return edges;
}

/** Closing edges of a polygon (vertices wrap around). */
function polygonEdges(poly: Polygon): Edge[] {
  const edges: Edge[] = [];
  for (let i = 0; i < poly.length; i += 1) {
    edges.push([poly[i], poly[(i + 1) % poly.length]]);
  }
  return edges;
}

function cross(ax: number, ay: number, bx: number, by: number): number {
  return ax * by - ay * bx;
}

function orient(a: GridNode, b: GridNode, c: GridNode): number {
  return Math.sign(cross(b.c - a.c, b.r - a.r, c.c - a.c, c.r - a.r));
}

/** Is point p on segment a-b (collinear and within the bounding box)? */
function onSegment(p: GridNode, a: GridNode, b: GridNode): boolean {
  if (orient(a, b, p) !== 0) {
    return false;
  }
  return (
    Math.min(a.c, b.c) <= p.c &&
    p.c <= Math.max(a.c, b.c) &&
    Math.min(a.r, b.r) <= p.r &&
    p.r <= Math.max(a.r, b.r)
  );
}

/** Do segments p1-p2 and p3-p4 intersect (proper crossing or collinear touch)? */
function segmentsCross(p1: GridNode, p2: GridNode, p3: GridNode, p4: GridNode): boolean {
  const o1 = orient(p1, p2, p3);
  const o2 = orient(p1, p2, p4);
  const o3 = orient(p3, p4, p1);
  const o4 = orient(p3, p4, p2);
  if (o1 !== o2 && o3 !== o4) {
    return true;
  }
  return (
    (o1 === 0 && onSegment(p3, p1, p2)) ||
    (o2 === 0 && onSegment(p4, p1, p2)) ||
    (o3 === 0 && onSegment(p1, p3, p4)) ||
    (o4 === 0 && onSegment(p2, p3, p4))
  );
}

/** Is node pt strictly inside polygon poly (ray casting; boundary excluded)? */
function pointInPolygon(pt: GridNode, poly: Polygon): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    const straddles = (a.r > pt.r) !== (b.r > pt.r);
    if (straddles && pt.c < ((b.c - a.c) * (pt.r - a.r)) / (b.r - a.r) + a.c) {
      inside = !inside;
    }
  }
  return inside;
}

function onPolygonBoundary(pt: GridNode, poly: Polygon): boolean {
  return polygonEdges(poly).some(([a, b]) => onSegment(pt, a, b));
}

/** Two strokes overlap if they share a node or any of their edges cross. */
function strokesOverlap(a: Trace, b: Trace): boolean {
  if (a.some((na) => b.some((nb) => sameNode(na, nb)))) {
    return true;
  }
  const ea = edgesOf(a);
  const eb = edgesOf(b);
  return ea.some(([a1, a2]) => eb.some(([b1, b2]) => segmentsCross(a1, a2, b1, b2)));
}

/** Corner-vertex polygon of a closed wrap loop (no closing duplicate), or null. */
export function polygonFromLoop(stroke: Trace): Polygon | null {
  return polygonOf(stroke);
}

/** Is grid node `node` inside `poly` or on its boundary - i.e. on the seal's footprint? */
export function loopContainsNode(poly: Polygon, node: GridNode): boolean {
  return pointInPolygon(node, poly) || onPolygonBoundary(node, poly);
}

/**
 * How a single candidate wrap sits against the other strokes:
 *  - `inside`: strokes whose every node falls strictly inside the wrap polygon
 *  - `straddles`: at least one stroke has some nodes inside and some not - it
 *    crosses the wrap boundary, which is an overlap
 * Strokes entirely outside the wrap are ignored: a wrap seals only what it
 * encloses, leaving the rest for another wrap (or pending). This is what lets
 * several independent spells be sealed on the grid at once.
 */
function partitionByWrap(poly: Polygon, others: Trace[]): { inside: Trace[]; straddles: boolean } {
  const inside: Trace[] = [];
  let straddles = false;
  for (const s of others) {
    let nIn = 0;
    for (const n of s) {
      if (pointInPolygon(n, poly)) nIn += 1;
    }
    if (nIn === s.length) {
      inside.push(s);
    } else if (nIn > 0) {
      straddles = true; // partly in, partly out -> crosses the seal
    }
  }
  return { inside, straddles };
}

/** Do a wrap's inner shapes touch its boundary, cross it, or touch each other? */
function groupOverlaps(poly: Polygon, inner: Trace[]): boolean {
  const wrapEdges = polygonEdges(poly);
  for (const s of inner) {
    if (s.some((n) => onPolygonBoundary(n, poly))) {
      return true;
    }
    if (edgesOf(s).some(([a, b]) => wrapEdges.some(([c, d]) => segmentsCross(a, b, c, d)))) {
      return true;
    }
  }
  for (let i = 0; i < inner.length; i += 1) {
    for (let j = i + 1; j < inner.length; j += 1) {
      if (strokesOverlap(inner[i], inner[j])) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Analyze accumulated strokes for a sealed composition. A wrap seals only the
 * shapes it encloses; strokes outside it belong to another composition and are
 * ignored here (see {@link findSealedGroups} for all seals at once).
 *
 * Returns the first clean seal if there is one, otherwise the first overlapping
 * one (so a messy wrap still reports its error rather than being hidden by a
 * clean wrap elsewhere):
 *  - { sealed: false }                            no enclosing wrap yet (pending)
 *  - { sealed: true, valid: false, wrap, reason } a wrap, but shapes overlap
 *  - { sealed: true, valid: true, wrap, inner }   a clean composition, ready to read
 */
export function analyzeComposition(strokes: Trace[]): Composition {
  const valid = strokes.filter((s) => Array.isArray(s) && s.length >= 2);
  if (valid.length < 2) {
    return { sealed: false };
  }

  let firstOverlap: Composition | null = null;
  for (let i = 0; i < valid.length; i += 1) {
    const poly = polygonOf(valid[i]);
    if (!poly) {
      continue;
    }
    const others = valid.filter((_, j) => j !== i);
    const { inside, straddles } = partitionByWrap(poly, others);
    if (!inside.length && !straddles) {
      continue; // this closed stroke encloses nothing - not a wrap (a sigil shape)
    }
    if (straddles || groupOverlaps(poly, inside)) {
      if (!firstOverlap) {
        firstOverlap = { sealed: true, valid: false, wrap: valid[i], reason: "overlap" };
      }
      continue; // keep looking - a clean wrap elsewhere still seals
    }
    return { sealed: true, valid: true, wrap: valid[i], inner: inside };
  }
  return firstOverlap ?? { sealed: false };
}

/**
 * Every clean, non-overlapping seal on the grid at once, each a wrap plus the
 * shapes it encloses. Disjoint - a stroke is claimed by at most one wrap (the
 * first to enclose it). This is the multi-spell entry point: the brush fires one
 * barrage per group, so several independent spells run concurrently. Overlapping
 * (invalid) wraps are skipped here; {@link analyzeComposition} surfaces those for
 * the live preview.
 */
export function findSealedGroups(strokes: Trace[]): SealedGroup[] {
  const valid = strokes.filter((s) => Array.isArray(s) && s.length >= 2);
  if (valid.length < 2) {
    return [];
  }
  const groups: SealedGroup[] = [];
  const claimed = new Set<Trace>();
  for (let i = 0; i < valid.length; i += 1) {
    const wrap = valid[i];
    if (claimed.has(wrap)) {
      continue;
    }
    const poly = polygonOf(wrap);
    if (!poly) {
      continue;
    }
    const others = valid.filter((s) => s !== wrap && !claimed.has(s));
    const { inside, straddles } = partitionByWrap(poly, others);
    if (!inside.length || straddles || groupOverlaps(poly, inside)) {
      continue;
    }
    groups.push({ wrap, inner: inside });
    claimed.add(wrap);
    for (const s of inside) {
      claimed.add(s);
    }
  }
  return groups;
}
