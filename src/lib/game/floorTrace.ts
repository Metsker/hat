import type { Point, Trace } from '../draw/index.js';

/** Convert world/tilemap-local floor points into Brush grid nodes. */
export function floorTraceFromWorldPoints(points: readonly Point[], spacing: number): Trace {
  const trace: Trace = [];
  for (const point of points) {
    const node = {
      c: Math.round(point.x / spacing - 0.5),
      r: Math.round(point.y / spacing - 0.5)
    };
    const prev = trace[trace.length - 1];
    if (prev && prev.c === node.c && prev.r === node.r) continue;
    trace.push(node);
  }
  return trace;
}
