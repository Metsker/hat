// Connected-shape merging for the casting grid.
//
// Drawing builds a graph on the node grid: each segment between two consecutive
// snapped nodes is an edge, and each node is a vertex. A node is lit once and an
// edge is drawn once - re-tracing either is ignored. A "shape" is a connected
// component of that graph, so when a freshly drawn stroke touches an existing one
// they fall into the same component and merge into a single shape; cutting an edge
// (see removeEdge) can split one back into two.
//
// This turns the list of raw drawn strokes (one per pen drag) into the deduped set
// of shape paths the recognizer consumes. Pure integer-grid math: input is {c, r}
// node lists, no pixels, no engine.

import type { GridNode, Trace } from "../types.js";

/** nodeKey -> set of neighbor nodeKeys; the immutable adjacency graph. */
type Graph = Map<string, Set<string>>;
/** Array-backed adjacency, so edges can be consumed during traversal. */
type MutableGraph = Map<string, string[]>;

export interface TraceEdge {
  a: GridNode;
  b: GridNode;
}

function nodeKey(n: GridNode): string {
  return `${n.c},${n.r}`;
}

function edgeKey(a: GridNode, b: GridNode): string {
  const ak = nodeKey(a);
  const bk = nodeKey(b);
  return ak < bk ? `${ak}|${bk}` : `${bk}|${ak}`;
}

function fromKey(key: string): GridNode {
  const [c, r] = key.split(",").map(Number);
  return { c, r };
}

/** Do node paths a and b share at least one node (and so connect)? */
export function pathsTouch(a: Trace, b: Trace): boolean {
  const set = new Set(a.map(nodeKey));
  return b.some((n) => set.has(nodeKey(n)));
}

export function traceContainsNode(path: Trace, node: GridNode): boolean {
  const key = nodeKey(node);
  return path.some((n) => nodeKey(n) === key);
}

export function traceIsClosed(path: Trace): boolean {
  if (path.length < 4) return false;
  return nodeKey(path[0]) === nodeKey(path[path.length - 1]);
}

export function isOpenTraceEndpoint(path: Trace, node: GridNode): boolean {
  if (path.length === 0 || traceIsClosed(path)) return false;
  const key = nodeKey(node);
  return nodeKey(path[0]) === key || nodeKey(path[path.length - 1]) === key;
}

/**
 * Whether a live stroke may add `node`. Re-entering a painted node is ignored;
 * the only legal revisit is returning to the first node to close a 3+ node loop.
 */
export function canAppendTraceNode(path: Trace, node: GridNode): boolean {
  const last = path[path.length - 1];
  if (last && nodeKey(last) === nodeKey(node)) return false;
  if (traceIsClosed(path)) return false;
  if (path.length > 2 && nodeKey(path[0]) === nodeKey(node)) return true;
  return !traceContainsNode(path, node);
}

/**
 * Whether `node` may be used to attach to committed shapes. Open endpoints stay
 * usable for extension or re-closing; internal nodes and closed shapes are paint.
 */
export function canAppendToCommittedTraces(paths: Trace[], node: GridNode): boolean {
  for (const path of paths) {
    if (!traceContainsNode(path, node)) continue;
    if (!isOpenTraceEndpoint(path, node)) return false;
  }
  return true;
}

/**
 * Full drawing admission rule for the active stroke + committed shapes. A
 * committed open endpoint may anchor an extension, but once a live stroke
 * arrives at an open endpoint, that drag is done; continuing would make a
 * junction that cannot be represented as one mark.
 */
export function canAppendDrawingNode(committed: Trace[], active: Trace, node: GridNode): boolean {
  if (traceDetachesDrawingPointer(committed, active)) return false;
  if (!canAppendTraceNode(active, node)) return false;
  const closingActiveLoop =
    active.length > 2 && active.length > 0 && nodeKey(active[0]) === nodeKey(node);
  if (closingActiveLoop && committed.some((path) => traceContainsNode(path, node))) return false;
  return canAppendToCommittedTraces(committed, node);
}

export function traceClosesOpenTrace(path: Trace, connector: Trace): boolean {
  if (traceIsClosed(path) || connector.length < 2) return false;
  const first = connector[0];
  const last = connector[connector.length - 1];
  if (nodeKey(first) === nodeKey(last)) return false;
  return isOpenTraceEndpoint(path, first) && isOpenTraceEndpoint(path, last);
}

export function traceClosesAnyOpenTrace(paths: Trace[], connector: Trace): boolean {
  return paths.some((path) => traceClosesOpenTrace(path, connector));
}

export function traceEndsAtOpenTraceEndpoint(paths: Trace[], connector: Trace): boolean {
  if (connector.length < 2) return false;
  const last = connector[connector.length - 1];
  return paths.some((path) => isOpenTraceEndpoint(path, last));
}

export function traceDetachesDrawingPointer(paths: Trace[], connector: Trace): boolean {
  return traceIsClosed(connector) || traceEndsAtOpenTraceEndpoint(paths, connector);
}

/** Unique nodes from traces in first-painted order, for display and resource counts. */
export function uniqueTraceNodes(paths: Trace[]): GridNode[] {
  const seen = new Set<string>();
  const nodes: GridNode[] = [];
  for (const path of paths) {
    for (const node of path) {
      const key = nodeKey(node);
      if (seen.has(key)) continue;
      seen.add(key);
      nodes.push(node);
    }
  }
  return nodes;
}

/**
 * Unique undirected edges from traces in first-painted order. Re-tracing an edge
 * in either direction keeps the recognizer's path intact but draws that link once.
 */
export function uniqueTraceEdges(paths: Trace[]): TraceEdge[] {
  const seen = new Set<string>();
  const edges: TraceEdge[] = [];
  for (const path of paths) {
    for (let i = 1; i < path.length; i += 1) {
      const a = path[i - 1];
      const b = path[i];
      const ak = nodeKey(a);
      const bk = nodeKey(b);
      if (ak === bk) continue;
      const key = edgeKey(a, b);
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push({ a, b });
    }
  }
  return edges;
}

/**
 * Simple (deduped) adjacency from a set of node paths. Each segment between
 * consecutive distinct nodes is one undirected edge; re-tracing an edge is ignored,
 * so the graph holds each edge at most once.
 */
function buildGraph(paths: Trace[]): Graph {
  const adj: Graph = new Map(); // nodeKey -> Set(neighborKey)
  const vertex = (k: string): Set<string> => {
    let nbrs = adj.get(k);
    if (!nbrs) {
      nbrs = new Set();
      adj.set(k, nbrs);
    }
    return nbrs;
  };
  for (const path of paths) {
    for (let i = 1; i < path.length; i += 1) {
      const a = nodeKey(path[i - 1]);
      const b = nodeKey(path[i]);
      if (a === b) continue;
      vertex(a).add(b);
      vertex(b).add(a);
    }
  }
  return adj;
}

/** A node (other than a closed loop's start===end) appearing twice means there's
 *  an edge to dedupe or a junction to resolve - such a path must go through the
 *  graph rather than be kept verbatim. */
function hasRepeat(path: Trace): boolean {
  const seen = new Set<string>();
  for (let i = 0; i < path.length; i += 1) {
    const k = nodeKey(path[i]);
    if (i === path.length - 1 && k === nodeKey(path[0])) continue; // loop closer
    if (seen.has(k)) return true;
    seen.add(k);
  }
  return false;
}

/** A mutable, array-backed copy of an adjacency graph (so edges can be consumed). */
function toMutable(adj: Graph): MutableGraph {
  const g: MutableGraph = new Map();
  for (const [k, nbrs] of adj) g.set(k, [...nbrs]);
  return g;
}

function edgesLeft(g: MutableGraph): number {
  let e = 0;
  for (const nbrs of g.values()) e += nbrs.length;
  return e / 2;
}

/** Walk one maximal trail from `startKey`, consuming the edges it uses from `g`
 *  (Hierholzer). Returns the ordered node-key list. */
function hierholzer(g: MutableGraph, startKey: string): string[] {
  const stack = [startKey];
  const out: string[] = [];
  while (stack.length) {
    const u = stack[stack.length - 1];
    const nbrs = g.get(u);
    if (nbrs && nbrs.length) {
      const v = nbrs[0];
      nbrs.splice(nbrs.indexOf(v), 1);
      const vNbrs = g.get(v);
      if (vNbrs) vNbrs.splice(vNbrs.indexOf(u), 1);
      stack.push(v);
    } else {
      out.push(stack.pop() as string); // the while-guard ensures the stack is non-empty
    }
  }
  return out.reverse();
}

/** A single Euler trail covering every edge, or null if no one trail can (the
 *  graph is disconnected or has 3+ odd-degree vertices). */
function eulerTrail(adj: Graph, startKey: string): Trace | null {
  const g = toMutable(adj);
  const trail = hierholzer(g, startKey);
  if (edgesLeft(g) > 0) return null;
  return trail.map(fromKey);
}

/**
 * Decompose a graph into ordered paths that together cover every edge once - one
 * per connected piece, and a minimal set of trails where a piece can't be drawn in
 * one stroke (3+ junctions). Each path's consecutive nodes are real edges, so no
 * spurious links are introduced. Isolated nodes (no edges) drop out.
 */
function trailsCovering(adj: Graph): Trace[] {
  const g = toMutable(adj);
  const pickStart = (): string | null => {
    let any: string | null = null;
    for (const [k, nbrs] of g) {
      if (nbrs.length === 0) continue;
      if (nbrs.length % 2 === 1) return k; // a free end - start of an open shape
      if (any === null) any = k;
    }
    return any;
  };

  const trails: Trace[] = [];
  for (let start = pickStart(); start !== null; start = pickStart()) {
    const trail = hierholzer(g, start);
    if (trail.length >= 2) trails.push(trail.map(fromKey));
  }
  return trails;
}

/**
 * Merge a connected set of node paths into one ordered path that walks every edge
 * exactly once. The paths are expected to be connected (callers group touching
 * shapes together). A closed shape comes back first === last; an open shape starts
 * at a free end. Falls back to a plain flatten for graphs no single trail can cover
 * (3+ junctions) - those degrade to an unrecognized shape, the safe outcome.
 */
export function mergePath(paths: Trace[]): Trace {
  const clean = paths.filter((p) => Array.isArray(p) && p.length >= 2);
  if (clean.length === 0) return [];
  if (clean.length === 1 && !hasRepeat(clean[0])) return clean[0]; // nothing to merge or dedupe

  const adj = buildGraph(clean);
  // Start at a free end (odd-degree vertex) for an open shape; for a closed shape
  // (all even) keep the first drawn node so the loop returns to where it began.
  let start = nodeKey(clean[0][0]);
  for (const [k, nbrs] of adj) {
    if (nbrs.size % 2 === 1) {
      start = k;
      break;
    }
  }

  const trail = eulerTrail(adj, start);
  if (trail) return trail;

  const flat: Trace = [];
  for (const p of clean) {
    for (const node of p) {
      const last = flat[flat.length - 1];
      if (!last || last.c !== node.c || last.r !== node.r) flat.push(node);
    }
  }
  return flat;
}

/**
 * Fold a freshly drawn stroke into the accumulated shapes. Shapes the stroke
 * touches merge with it into one; the rest pass through untouched. Across the
 * merged shape every node is lit once and every edge drawn once.
 *
 * @param strokes  accumulated shapes
 * @param stroke   the new drag's node path
 */
export function addStroke(strokes: Trace[], stroke: Trace): Trace[] {
  if (!Array.isArray(stroke) || stroke.length < 2) return strokes;
  const touching = strokes.filter((s) => pathsTouch(s, stroke));
  if (touching.length === 0) return [...strokes, stroke];
  const rest = strokes.filter((s) => !pathsTouch(s, stroke));
  return [...rest, mergePath([...touching, stroke])];
}

/**
 * Cut the edge between nodes a and b out of the given shapes, returning the shapes
 * that remain. Both nodes survive; only the link between them is removed, so a
 * shape can split into the connected pieces left behind (an isolated node, having
 * no edges, simply disappears). Pieces come back as ordered paths.
 */
export function removeEdge(paths: Trace[], a: GridNode, b: GridNode): Trace[] {
  const adj = buildGraph(paths);
  const ka = nodeKey(a);
  const kb = nodeKey(b);
  adj.get(ka)?.delete(kb);
  adj.get(kb)?.delete(ka);
  return trailsCovering(adj);
}

/**
 * Remove `nodes` (and every edge touching them) from the given shapes, returning
 * the pieces left connected. Unlike dropping a node from a path - which silently
 * bridges its two neighbours into a fresh edge, so a mid-line node could be erased
 * without breaking the shape - this severs the shape at each hole: erasing the
 * middle of a line splits it into the two runs either side. A piece left with no
 * edges (a lone node) disappears, matching removeEdge's orphan handling.
 */
export function removeNodes(paths: Trace[], nodes: GridNode[]): Trace[] {
  const adj = buildGraph(paths);
  for (const node of nodes) {
    const key = nodeKey(node);
    const nbrs = adj.get(key);
    if (!nbrs) continue;
    for (const nbr of nbrs) adj.get(nbr)?.delete(key);
    adj.delete(key);
  }
  return trailsCovering(adj);
}
