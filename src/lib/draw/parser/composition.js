// Multi-stroke composition analysis for the wrap-to-cast model. The player draws
// a sigil shape and any sign shapes, then a closed "wrap" of any shape around
// them to seal and cast. This module finds the wrap (the closed stroke that
// encloses the others - the compiler's "ring"), and enforces the no-overlap rule:
// the inner shapes may not touch or cross each other or the wrap.
//
// All geometry is on the integer node grid ({c, r}); strokes are node paths.

import { corners } from "./shapeNormalizer.js";

function sameNode(a, b) {
  return a.c === b.c && a.r === b.r;
}

/** Corner vertices of a closed stroke (a simple polygon), or null if it's open. */
function polygonOf(path) {
  const cs = corners(path);
  if (cs.length < 4 || !sameNode(cs[0], cs[cs.length - 1])) {
    return null; // need >= 3 vertices and a closing return to count as a loop
  }
  return cs.slice(0, -1);
}

/** Consecutive-node edges of a path, as [a, b] pairs. */
function edgesOf(path) {
  const edges = [];
  for (let i = 1; i < path.length; i += 1) {
    edges.push([path[i - 1], path[i]]);
  }
  return edges;
}

/** Closing edges of a polygon (vertices wrap around). */
function polygonEdges(poly) {
  const edges = [];
  for (let i = 0; i < poly.length; i += 1) {
    edges.push([poly[i], poly[(i + 1) % poly.length]]);
  }
  return edges;
}

function cross(ax, ay, bx, by) {
  return ax * by - ay * bx;
}

function orient(a, b, c) {
  return Math.sign(cross(b.c - a.c, b.r - a.r, c.c - a.c, c.r - a.r));
}

/** Is point p on segment a-b (collinear and within the bounding box)? */
function onSegment(p, a, b) {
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
function segmentsCross(p1, p2, p3, p4) {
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
function pointInPolygon(pt, poly) {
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

function onPolygonBoundary(pt, poly) {
  return polygonEdges(poly).some(([a, b]) => onSegment(pt, a, b));
}

/** Two strokes overlap if they share a node or any of their edges cross. */
function strokesOverlap(a, b) {
  if (a.some((na) => b.some((nb) => sameNode(na, nb)))) {
    return true;
  }
  const ea = edgesOf(a);
  const eb = edgesOf(b);
  return ea.some(([a1, a2]) => eb.some(([b1, b2]) => segmentsCross(a1, a2, b1, b2)));
}

/** Corner-vertex polygon of a closed wrap loop (no closing duplicate), or null. */
export function polygonFromLoop(stroke) {
  return polygonOf(stroke);
}

/** Is grid node `node` inside `poly` or on its boundary - i.e. on the seal's footprint? */
export function loopContainsNode(poly, node) {
  return pointInPolygon(node, poly) || onPolygonBoundary(node, poly);
}

/**
 * Analyze accumulated strokes for a sealed composition.
 *
 * Returns one of:
 *  - { sealed: false }                          no enclosing wrap yet (pending)
 *  - { sealed: true, valid: false, wrap, reason } a wrap, but shapes overlap
 *  - { sealed: true, valid: true, wrap, inner }   a clean composition, ready to read
 *
 * @param {{c:number,r:number}[][]} strokes
 */
export function analyzeComposition(strokes) {
  const valid = strokes.filter((s) => Array.isArray(s) && s.length >= 2);
  if (valid.length < 2) {
    return { sealed: false };
  }

  // The wrap is a closed stroke whose polygon contains every node of all others.
  let wrap = null;
  let wrapPoly = null;
  let inner = null;
  for (let i = 0; i < valid.length; i += 1) {
    const poly = polygonOf(valid[i]);
    if (!poly) {
      continue;
    }
    const others = valid.filter((_, j) => j !== i);
    if (others.length && others.every((s) => s.every((n) => pointInPolygon(n, poly)))) {
      wrap = valid[i];
      wrapPoly = poly;
      inner = others;
      break;
    }
  }
  if (!wrap) {
    return { sealed: false };
  }

  // No overlap: inner shapes must not touch the wrap boundary, cross it, or touch
  // each other.
  const wrapEdges = polygonEdges(wrapPoly);
  let overlap = false;
  for (const s of inner) {
    if (s.some((n) => onPolygonBoundary(n, wrapPoly))) {
      overlap = true;
    }
    if (edgesOf(s).some(([a, b]) => wrapEdges.some(([c, d]) => segmentsCross(a, b, c, d)))) {
      overlap = true;
    }
  }
  for (let i = 0; i < inner.length && !overlap; i += 1) {
    for (let j = i + 1; j < inner.length; j += 1) {
      if (strokesOverlap(inner[i], inner[j])) {
        overlap = true;
        break;
      }
    }
  }
  if (overlap) {
    return { sealed: true, valid: false, wrap, reason: "overlap" };
  }

  return { sealed: true, valid: true, wrap, inner };
}
