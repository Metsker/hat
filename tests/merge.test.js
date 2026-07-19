import assert from "node:assert/strict";
import test from "node:test";

import {
  addStroke,
  canAppendDrawingNode,
  canAppendToCommittedTraces,
  canAppendTraceNode,
  isOpenTraceEndpoint,
  mergePath,
  pathsTouch,
  removeEdge,
  removeNodes,
  traceClosesAnyOpenTrace,
  traceClosesOpenTrace,
  uniqueTraceEdges,
  uniqueTraceNodes,
  traceIsClosed
} from "../src/lib/draw/grid/merge.js";
import { normalizedEdgeSet } from "../src/lib/draw/parser/shapeNormalizer.js";

const n = (c, r) => ({ c, r });
const edges = (path) => normalizedEdgeSet(path);
const sameNode = (a, b) => a.c === b.c && a.r === b.r;
const isClosed = (path) => path.length > 2 && sameNode(path[0], path[path.length - 1]);

test("a clean single stroke is passed through unchanged", () => {
  const open = [n(0, 0), n(1, 0), n(1, 1)];
  assert.equal(mergePath([open]), open); // same reference, no rework
});

test("a closed loop keeps first === last", () => {
  const square = [n(0, 0), n(1, 0), n(1, 1), n(0, 1), n(0, 0)];
  const merged = mergePath([square]);
  assert.ok(isClosed(merged));
  assert.deepEqual(edges(merged), edges(square));
});

test("two strokes joined at a shared endpoint merge into one continuous path", () => {
  // An L drawn as two drags that meet at the corner (1,0).
  const a = [n(0, 0), n(1, 0)];
  const b = [n(1, 0), n(1, 1)];
  const merged = mergePath([a, b]);
  assert.deepEqual(edges(merged), edges([n(0, 0), n(1, 0), n(1, 1)]));
});

test("a square drawn as four edge-strokes merges into one closed loop", () => {
  const sides = [
    [n(0, 0), n(1, 0)],
    [n(1, 0), n(1, 1)],
    [n(1, 1), n(0, 1)],
    [n(0, 1), n(0, 0)]
  ];
  let strokes = [];
  for (const side of sides) strokes = addStroke(strokes, side);
  assert.equal(strokes.length, 1); // all four merged into a single shape
  const shape = strokes[0];
  assert.ok(isClosed(shape));
  assert.deepEqual(edges(shape), edges([n(0, 0), n(1, 0), n(1, 1), n(0, 1), n(0, 0)]));
});

test("re-tracing an edge is ignored (drawn over only once)", () => {
  // Out to (2,0) and partway back: the back-track must not add a second edge.
  const there = [n(0, 0), n(1, 0), n(2, 0)];
  const andBack = [n(2, 0), n(1, 0)];
  const merged = mergePath([there, andBack]);
  assert.deepEqual(edges(merged), edges([n(0, 0), n(2, 0)]));
});

test("display geometry ignores already painted nodes and edges", () => {
  const scribble = [n(0, 0), n(1, 0), n(0, 0), n(1, 0), n(2, 0), n(1, 0)];
  assert.deepEqual(uniqueTraceNodes([scribble]).map(key), ["0,0", "1,0", "2,0"]);
  assert.deepEqual(
    uniqueTraceEdges([scribble]).map(({ a, b }) => `${key(a)}|${key(b)}`),
    ["0,0|1,0", "1,0|2,0"]
  );
});

test("active traces reject already painted nodes before they enter the stroke", () => {
  const open = [n(0, 0), n(1, 0), n(1, 1)];
  assert.equal(canAppendTraceNode(open, n(1, 0)), false);
  assert.equal(canAppendTraceNode(open, n(0, 0)), true); // closing the loop is the one legal revisit
  const closed = [...open, n(0, 0)];
  assert.equal(traceIsClosed(closed), true);
  assert.equal(canAppendTraceNode(closed, n(0, 1)), false);
});

test("committed open endpoints stay available for extension", () => {
  const open = [n(0, 0), n(1, 0), n(1, 1)];
  const closed = [n(3, 0), n(4, 0), n(4, 1), n(3, 0)];
  assert.equal(isOpenTraceEndpoint(open, n(0, 0)), true);
  assert.equal(isOpenTraceEndpoint(open, n(1, 1)), true);
  assert.equal(isOpenTraceEndpoint(open, n(1, 0)), false);
  assert.equal(isOpenTraceEndpoint(closed, n(3, 0)), false);
  assert.equal(canAppendToCommittedTraces([open], n(1, 1)), true);
  assert.equal(canAppendToCommittedTraces([open], n(1, 0)), false);
  assert.equal(canAppendToCommittedTraces([closed], n(3, 0)), false);
  assert.equal(canAppendToCommittedTraces([open, closed], n(5, 5)), true);
  assert.equal(traceClosesOpenTrace(open, [n(0, 0), n(1, 1)]), true);
  assert.equal(traceClosesOpenTrace(open, [n(0, 0), n(2, 2)]), false);
  assert.equal(traceClosesAnyOpenTrace([open, closed], [n(0, 0), n(1, 1)]), true);
  assert.equal(canAppendDrawingNode([open], [], n(0, 0)), true);
  assert.equal(canAppendDrawingNode([open], [n(0, 0), n(2, 0)], n(1, 1)), true);
  assert.equal(canAppendDrawingNode([], [n(0, 0), n(2, 0), n(2, 1)], n(0, 0)), true);
  assert.equal(canAppendDrawingNode([open], [n(0, 0), n(2, 0), n(2, 1)], n(0, 0)), false);
  assert.equal(canAppendDrawingNode([open], [n(2, 2), n(1, 1)], n(3, 3)), false);
  assert.equal(canAppendDrawingNode([open], [n(1, 1), n(2, 2)], n(3, 3)), true);
});

test("non-touching strokes stay separate shapes", () => {
  const a = [n(0, 0), n(1, 0), n(1, 1)];
  const b = [n(5, 5), n(6, 5), n(6, 6)];
  let strokes = addStroke([], a);
  strokes = addStroke(strokes, b);
  assert.equal(strokes.length, 2);
});

test("a stroke bridging two separate shapes pulls all three into one", () => {
  const left = [n(0, 0), n(1, 0)];
  const right = [n(4, 0), n(5, 0)];
  let strokes = addStroke(addStroke([], left), right);
  assert.equal(strokes.length, 2);
  const bridge = [n(1, 0), n(2, 0), n(3, 0), n(4, 0)];
  strokes = addStroke(strokes, bridge);
  assert.equal(strokes.length, 1);
  assert.deepEqual(edges(strokes[0]), edges([n(0, 0), n(5, 0)]));
});

test("pathsTouch detects a shared node", () => {
  assert.equal(pathsTouch([n(0, 0), n(1, 0)], [n(1, 0), n(2, 0)]), true);
  assert.equal(pathsTouch([n(0, 0), n(1, 0)], [n(3, 0), n(4, 0)]), false);
});

const key = (n) => `${n.c},${n.r}`;
const nodesOf = (paths) => new Set(paths.flat().map(key));
const edgeSetOf = (paths) => {
  const s = new Set();
  for (const p of paths) {
    for (let i = 1; i < p.length; i += 1) {
      const a = key(p[i - 1]);
      const b = key(p[i]);
      s.add(a < b ? `${a}|${b}` : `${b}|${a}`);
    }
  }
  return s;
};

test("cutting a middle edge splits a line into two shapes, keeping all nodes", () => {
  const line = [[n(0, 0), n(1, 0), n(2, 0), n(3, 0)]];
  const pieces = removeEdge(line, n(1, 0), n(2, 0));
  assert.equal(pieces.length, 2);
  assert.deepEqual(nodesOf(pieces), new Set(["0,0", "1,0", "2,0", "3,0"])); // nodes survive
  assert.deepEqual(edgeSetOf(pieces), new Set(["0,0|1,0", "2,0|3,0"])); // the 1,0-2,0 edge is gone
});

test("cutting one edge of a closed loop opens it into a single path", () => {
  const square = [[n(0, 0), n(1, 0), n(1, 1), n(0, 1), n(0, 0)]];
  const pieces = removeEdge(square, n(1, 0), n(1, 1));
  assert.equal(pieces.length, 1); // a cycle minus one edge is still connected
  assert.deepEqual(nodesOf(pieces), new Set(["0,0", "1,0", "1,1", "0,1"]));
  assert.deepEqual(edgeSetOf(pieces), new Set(["0,0|1,0", "0,1|1,1", "0,0|0,1"]));
  assert.equal(canAppendToCommittedTraces(pieces, n(1, 0)), true);
  assert.equal(canAppendToCommittedTraces(pieces, n(1, 1)), true);
  assert.equal(traceClosesAnyOpenTrace(pieces, [n(1, 0), n(1, 1)]), true);
});

test("cutting an end edge drops the orphaned node", () => {
  const line = [[n(0, 0), n(1, 0), n(2, 0)]];
  const pieces = removeEdge(line, n(0, 0), n(1, 0));
  assert.equal(pieces.length, 1);
  assert.deepEqual(nodesOf(pieces), new Set(["1,0", "2,0"])); // lone (0,0) is gone
});

test("erasing a mid-line node breaks the shape into two, not bridging across", () => {
  const line = [[n(0, 0), n(1, 0), n(2, 0), n(3, 0), n(4, 0)]];
  const pieces = removeNodes(line, [n(2, 0)]);
  assert.equal(pieces.length, 2);
  assert.deepEqual(nodesOf(pieces), new Set(["0,0", "1,0", "3,0", "4,0"])); // erased node gone
  // crucially, NO new 1,0-3,0 edge was forged across the hole
  assert.deepEqual(edgeSetOf(pieces), new Set(["0,0|1,0", "3,0|4,0"]));
});

test("erasing an endpoint node just shortens the line", () => {
  const line = [[n(0, 0), n(1, 0), n(2, 0)]];
  const pieces = removeNodes(line, [n(0, 0)]);
  assert.equal(pieces.length, 1);
  assert.deepEqual(nodesOf(pieces), new Set(["1,0", "2,0"]));
});

test("erasing a junction node splits its surviving arms apart", () => {
  // a plus/cross centred on (0,0), each of four arms two edges long
  const cross = [
    [n(-2, 0), n(-1, 0), n(0, 0), n(1, 0), n(2, 0)],
    [n(0, -2), n(0, -1), n(0, 0), n(0, 1), n(0, 2)]
  ];
  const pieces = removeNodes(cross, [n(0, 0)]);
  assert.equal(pieces.length, 4); // four disconnected arms, each still a 2-node edge
  assert.deepEqual(
    edgeSetOf(pieces),
    new Set(["-1,0|-2,0", "1,0|2,0", "0,-1|0,-2", "0,1|0,2"])
  );
});

test("erasing every node of a stroke leaves nothing", () => {
  const line = [[n(0, 0), n(1, 0)]];
  assert.deepEqual(removeNodes(line, [n(0, 0), n(1, 0)]), []);
});
