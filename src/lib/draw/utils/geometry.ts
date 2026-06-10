// Shared scalar/vector helpers for the drawing core. Only what the node-graph
// pipeline actually consumes lives here - the freehand-era point-cloud analysis
// (bounds, centroids, axis fitting, endpoint closedness) went away with the
// freehand recognizer.

import type { Point } from "../types.js";

const FULL_CIRCLE_DEG = 360;
const HALF_CIRCLE_DEG = 180;

export function clamp(value: number, min = 0, max = 1): number {
  return Math.max(min, Math.min(max, value));
}

export function clampSigned(value: number, limit: number): number {
  return clamp(value, -limit, limit);
}

export function roundedDegrees(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export function degreesToRadians(degrees: number): number {
  return (degrees * Math.PI) / HALF_CIRCLE_DEG;
}

export function radiansToDegrees(radians: number): number {
  return (radians * HALF_CIRCLE_DEG) / Math.PI;
}

export function normalizeAngleDeg(value: number): number {
  return ((value % FULL_CIRCLE_DEG) + FULL_CIRCLE_DEG) % FULL_CIRCLE_DEG;
}

export function vectorFromAngleDeg(angleDeg: number): Point {
  const radians = degreesToRadians(angleDeg);
  return {
    x: Math.cos(radians),
    y: -Math.sin(radians)
  };
}

export function mean(values: number[]): number {
  if (!values.length) {
    return 0;
  }
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}
