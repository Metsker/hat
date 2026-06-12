import { addStroke } from '../draw/grid/merge.js';
import type { GridNode, Trace } from '../draw/index.js';

function uniqueNodeCount(stroke: Trace): number {
  const seen = new Set<string>();
  for (const n of stroke) seen.add(`${n.c},${n.r}`);
  return seen.size;
}

/** Nodes in the active connected shape, after folding the live drag into it. */
export function activeShapeNodeCount(strokes: Trace[], visited: Trace): number {
  if (!visited.length) return 0;
  const merged = addStroke(strokes, visited);
  return merged.reduce((max, stroke) => Math.max(max, uniqueNodeCount(stroke)), 0);
}

/** Would adding `node` make any connected shape exceed the per-shape mana cap? */
export function wouldExceedShapeMana(strokes: Trace[], visited: Trace, node: GridNode, maxMana: number): boolean {
  const merged = addStroke(strokes, [...visited, node]);
  return merged.some((stroke) => uniqueNodeCount(stroke) > maxMana);
}
