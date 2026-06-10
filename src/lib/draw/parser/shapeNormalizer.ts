// Scale-invariant shape normalization. The same shape drawn at two sizes - a
// 1-unit triangle and a 2-unit triangle - must reduce to one canonical form so
// they recognize as the same spell (the 2-unit one merely casts stronger). We do
// that in three steps: collapse collinear runs to corners, translate to the
// origin, and divide every coordinate by their GCD. A 2x shape's coordinates are
// all even, so the GCD divide folds it back onto the 1x shape.
//
// Pure integer-grid math: input is {c, r} node lists, no pixels involved.

import type { GridNode } from "../types.js";

function gcd(a: number, b: number): number {
  a = Math.abs(a);
  b = Math.abs(b);
  while (b) {
    [a, b] = [b, a % b];
  }
  return a;
}

/** Reduced (lowest-terms) direction vector from node a to node b. */
function reducedDirection(a: GridNode, b: GridNode): GridNode {
  const dc = b.c - a.c;
  const dr = b.r - a.r;
  const g = gcd(dc, dr) || 1;
  return { c: dc / g, r: dr / g };
}

function sameNode(a: GridNode, b: GridNode): boolean {
  return a.c === b.c && a.r === b.r;
}

/** Drop consecutive duplicate nodes. */
function dedupe(nodes: GridNode[]): GridNode[] {
  const out: GridNode[] = [];
  for (const node of nodes) {
    const last = out[out.length - 1];
    if (!last || !sameNode(last, node)) {
      out.push(node);
    }
  }
  return out;
}

/**
 * Reduce a traced node path to its corner vertices, collapsing collinear runs
 * (e.g. the three nodes along a 2-unit edge become its two endpoints). Closed
 * paths (first === last) are handled cyclically so the start node is only kept
 * when it is a genuine corner.
 */
export function corners(path: GridNode[]): GridNode[] {
  const pts = dedupe(path);
  if (pts.length <= 2) {
    return pts;
  }
  const closed = sameNode(pts[0], pts[pts.length - 1]);
  const ring = closed ? pts.slice(0, -1) : pts;
  const n = ring.length;
  const out: GridNode[] = [];

  for (let i = 0; i < n; i += 1) {
    if (!closed && (i === 0 || i === n - 1)) {
      out.push(ring[i]);
      continue;
    }
    const prev = ring[(i - 1 + n) % n];
    const next = ring[(i + 1) % n];
    const into = reducedDirection(prev, ring[i]);
    const outOf = reducedDirection(ring[i], next);
    if (into.c !== outOf.c || into.r !== outOf.r) {
      out.push(ring[i]);
    }
  }

  if (closed && out.length) {
    out.push(out[0]); // re-close the polygon
  }
  return out;
}

/**
 * Canonical, scale- and translation-invariant edge set of a traced shape: a
 * sorted array of "c,r|c,r" strings (endpoints ordered, edges sorted). Order and
 * draw direction are discarded - only the shape remains. Both dictionary
 * templates and live traces pass through this, so they compare identically.
 */
export function normalizedEdgeSet(path: GridNode[]): string[] {
  const verts = corners(path);
  if (verts.length < 2) {
    return [];
  }

  let minC = Infinity;
  let minR = Infinity;
  for (const v of verts) {
    if (v.c < minC) minC = v.c;
    if (v.r < minR) minR = v.r;
  }

  let g = 0;
  const shifted = verts.map((v) => ({ c: v.c - minC, r: v.r - minR }));
  for (const v of shifted) {
    g = gcd(g, v.c);
    g = gcd(g, v.r);
  }
  g = g || 1;
  const norm = shifted.map((v) => ({ c: v.c / g, r: v.r / g }));

  const edges = new Set<string>();
  for (let i = 1; i < norm.length; i += 1) {
    const a = `${norm[i - 1].c},${norm[i - 1].r}`;
    const b = `${norm[i].c},${norm[i].r}`;
    if (a === b) {
      continue;
    }
    edges.add(a < b ? `${a}|${b}` : `${b}|${a}`);
  }
  return [...edges].sort();
}
