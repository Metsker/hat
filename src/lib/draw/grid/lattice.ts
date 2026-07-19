// Infinite node-graph casting grid. Pressing the pointer anchors the grid - the
// press point becomes node (0,0) - and an unbounded lattice of nodes extends from
// it at a fixed pixel spacing. The player drags across nodes; the path snaps to
// them, and the *shape* it traces (normalized for scale, see shapeNormalizer.js)
// is what names the spell. How big they draw it sets the power.
//
// Node coordinates are integer grid offsets {c, r} from the anchor (c = column,
// r = row, both signed). Engine-agnostic: no PixiJS, no DOM; runs under `node --test`.

import type { Config } from "../config.js";
import type { GridBounds, GridNode, Point, SnappedNode } from "../types.js";

/** Pixel position of grid node (c, r) for a given anchor and spacing. */
export function nodePosition(c: number, r: number, anchor: Point, spacing: number): Point {
  return { x: anchor.x + c * spacing, y: anchor.y + r * spacing };
}

/** Nearest grid node to a pixel point, plus its pixel position. */
export function snapToGrid(point: Point, anchor: Point, spacing: number): SnappedNode {
  const c = Math.round((point.x - anchor.x) / spacing);
  const r = Math.round((point.y - anchor.y) / spacing);
  return { c, r, position: nodePosition(c, r, anchor, spacing) };
}

/**
 * Grid nodes strictly between `a` and `b`, in order, when the step is axis-aligned
 * or a pure 45° diagonal - the only directions where every cell on the segment lands
 * on a real node. Returns an empty list for any other angle, or when the nodes are
 * adjacent or identical (nothing to fill in). Lets a fast drag that skips across a
 * straight or diagonal run connect every node it crossed instead of one long edge.
 */
export function nodesBetween(a: GridNode, b: GridNode): GridNode[] {
  const dc = b.c - a.c;
  const dr = b.r - a.r;
  const straight = dc === 0 || dr === 0;
  const diagonal = Math.abs(dc) === Math.abs(dr);
  if (!straight && !diagonal) return [];
  const steps = Math.max(Math.abs(dc), Math.abs(dr));
  if (steps <= 1) return [];
  const sc = Math.sign(dc);
  const sr = Math.sign(dr);
  const between: GridNode[] = [];
  for (let i = 1; i < steps; i += 1) {
    between.push({ c: a.c + sc * i, r: a.r + sr * i });
  }
  return between;
}

/**
 * Snap raw pointer samples to the persistent grid, returning the ordered list of
 * distinct nodes visited ({c, r}). A sample - including the initial press - only
 * lands on a node when it falls within `snapRadiusPx` of it, so the path between
 * nodes is ignored: exactly the dots the pointer actually touched. Keep
 * `snapRadiusPx` below half the spacing so a single sample can't be claimed by
 * two nodes.
 */
export function snapTrace(points: Point[], anchor: Point, config: Config): GridNode[] {
  const spacing = config.grid.spacingPx;
  const snapRadius = config.grid.snapRadiusPx;
  const visited: GridNode[] = [];

  for (const point of points) {
    const { c, r, position } = snapToGrid(point, anchor, spacing);
    if (Math.hypot(point.x - position.x, point.y - position.y) > snapRadius) {
      continue;
    }
    const last = visited[visited.length - 1];
    if (last && last.c === c && last.r === r) {
      continue;
    }
    visited.push({ c, r });
  }

  return visited;
}

/** Integer-coordinate bounding box of a node list, with span in grid units. */
export function gridBounds(nodes: GridNode[]): GridBounds {
  let minC = Infinity;
  let minR = Infinity;
  let maxC = -Infinity;
  let maxR = -Infinity;
  for (const node of nodes) {
    if (node.c < minC) minC = node.c;
    if (node.r < minR) minR = node.r;
    if (node.c > maxC) maxC = node.c;
    if (node.r > maxR) maxR = node.r;
  }
  return { minC, minR, maxC, maxR, spanC: maxC - minC, spanR: maxR - minR };
}
