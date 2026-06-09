// Shared scalar/vector helpers for the drawing core. Only what the node-graph
// pipeline actually consumes lives here - the freehand-era point-cloud analysis
// (bounds, centroids, axis fitting, endpoint closedness) went away with the
// freehand recognizer.

const FULL_CIRCLE_DEG = 360;
const HALF_CIRCLE_DEG = 180;

export function clamp(value, min = 0, max = 1) {
  return Math.max(min, Math.min(max, value));
}

export function clampSigned(value, limit) {
  return clamp(value, -limit, limit);
}

export function roundedDegrees(value) {
  return Math.round(value * 1000) / 1000;
}

export function degreesToRadians(degrees) {
  return (degrees * Math.PI) / HALF_CIRCLE_DEG;
}

export function radiansToDegrees(radians) {
  return (radians * HALF_CIRCLE_DEG) / Math.PI;
}

export function normalizeAngleDeg(value) {
  return ((value % FULL_CIRCLE_DEG) + FULL_CIRCLE_DEG) % FULL_CIRCLE_DEG;
}

export function vectorFromAngleDeg(angleDeg) {
  const radians = degreesToRadians(angleDeg);
  return {
    x: Math.cos(radians),
    y: -Math.sin(radians)
  };
}

export function mean(values) {
  if (!values.length) {
    return 0;
  }
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}
