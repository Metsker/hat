// Sign semantics -> spell-parameter aggregation. Signs are matched exactly by
// the node-graph recognizer, so a sign's whole meaning rides on its dictionary
// `semantic` block: a manifestation id, an optional fixed direction, and flat
// stat deltas. (The freehand-era shape-feature deltas - axis dominance, stroke
// imbalance, convergence profiles - are gone; a drawn sign no longer carries
// per-stroke geometry.)

import { clamp, vectorFromAngleDeg } from "../utils/geometry.js";
import type { GlyphSign, Manifestation, Point, SurfaceDirection } from "../types.js";

const DELTA_TARGETS = ["force", "focus", "spread", "range", "lifetimeBias"] as const;

type DeltaTarget = (typeof DELTA_TARGETS)[number];
type SemanticDeltaTotals = Record<DeltaTarget, number>;

/** Aggregated manifestations plus the raw influence behind each (for gravity). */
interface ManifestationAggregate {
  primaryManifestation: string;
  manifestations: Record<string, Manifestation>;
  manifestationInfluence: Record<string, number>;
}

const INWARD_DIRECTION_OFFSET_DEG = 180;

const SIGN_INFLUENCE_TUNING = {
  sizeBase: 0.68,
  sizeScale: 2.4,
  sizeMin: 0.45,
  sizeMax: 1.25,
  lengthBase: 0.72,
  lengthScale: 1.8,
  lengthMin: 0.45,
  lengthMax: 1.22,
  layerOuter: 1,
  layerMiddle: 0.88,
  layerOther: 0.62,
  distanceBase: 0.76,
  distanceScale: 0.34,
  distanceMin: 0.58,
  distanceMax: 1.14,
  minimumDirectionMagnitude: 0.001
};

function manifestationId(sign: GlyphSign): string {
  return sign.semantic?.manifestation ?? sign.id;
}

function signDirection(sign: GlyphSign): Point {
  switch (sign.semantic?.directionMode) {
    case "none":
      // Pure modifier: contributes no direction (node-graph signs).
      return { x: 0, y: 0 };
    case "orientation":
      // Orientation signs always carry an orientation; the `?? NaN` only keeps the
      // type honest for the (unreachable) case where neither field is set, matching
      // the prior JS, which passed `undefined` straight through to produce NaN.
      return vectorFromAngleDeg(sign.directedOrientationDeg ?? sign.orientationDeg ?? NaN);
    case "inward":
      return vectorFromAngleDeg(sign.angleDeg + INWARD_DIRECTION_OFFSET_DEG);
    case "position":
    default:
      return vectorFromAngleDeg(sign.angleDeg);
  }
}

export function signInfluence(sign: GlyphSign): number {
  const sizeWeight = clamp(
    SIGN_INFLUENCE_TUNING.sizeBase + sign.sizeNorm * SIGN_INFLUENCE_TUNING.sizeScale,
    SIGN_INFLUENCE_TUNING.sizeMin,
    SIGN_INFLUENCE_TUNING.sizeMax
  );
  const lengthWeight = clamp(
    SIGN_INFLUENCE_TUNING.lengthBase + sign.lengthNorm * SIGN_INFLUENCE_TUNING.lengthScale,
    SIGN_INFLUENCE_TUNING.lengthMin,
    SIGN_INFLUENCE_TUNING.lengthMax
  );
  const layerWeight =
    sign.layer === "outer"
      ? SIGN_INFLUENCE_TUNING.layerOuter
      : sign.layer === "middle"
        ? SIGN_INFLUENCE_TUNING.layerMiddle
        : SIGN_INFLUENCE_TUNING.layerOther;
  const distanceWeight = clamp(
    SIGN_INFLUENCE_TUNING.distanceBase + sign.radiusNorm * SIGN_INFLUENCE_TUNING.distanceScale,
    SIGN_INFLUENCE_TUNING.distanceMin,
    SIGN_INFLUENCE_TUNING.distanceMax
  );
  return clamp(
    sign.confidence *
      sign.neatness *
      sizeWeight *
      lengthWeight *
      layerWeight *
      distanceWeight
  );
}

export function aggregateManifestations(signs: GlyphSign[]): ManifestationAggregate {
  if (!signs.length) {
    return {
      primaryManifestation: "aura",
      manifestations: {
        aura: {
          strength: 1
        }
      },
      manifestationInfluence: {
        aura: 0
      }
    };
  }

  const groups = new Map<string, { id: string; totalInfluence: number }>();
  signs.forEach((sign) => {
    const id = manifestationId(sign);
    const influence = signInfluence(sign);
    const group = groups.get(id) ?? { id, totalInfluence: 0 };
    group.totalInfluence += influence;
    groups.set(id, group);
  });

  const sortedGroups = [...groups.values()].sort((a, b) => b.totalInfluence - a.totalInfluence);
  const manifestations = Object.fromEntries(
    sortedGroups.map((group) => [group.id, { strength: clamp(group.totalInfluence) }])
  );

  return {
    primaryManifestation: sortedGroups[0]?.id ?? "aura",
    manifestations,
    manifestationInfluence: Object.fromEntries(sortedGroups.map((group) => [group.id, group.totalInfluence]))
  };
}

export function combineSignDirection(signs: GlyphSign[]): SurfaceDirection {
  const vector = signs.reduce(
    (sum, sign) => {
      const influence = signInfluence(sign);
      const direction = signDirection(sign);
      return {
        x: sum.x + direction.x * influence,
        y: sum.y + direction.y * influence,
        weight: sum.weight + influence
      };
    },
    { x: 0, y: 0, weight: 0 }
  );

  const magnitude = Math.hypot(vector.x, vector.y);
  if (magnitude < SIGN_INFLUENCE_TUNING.minimumDirectionMagnitude) {
    return { x: 0, y: 0, strength: 0 };
  }

  const strength = clamp(magnitude / Math.max(SIGN_INFLUENCE_TUNING.minimumDirectionMagnitude, vector.weight));
  return {
    x: vector.x / magnitude,
    y: vector.y / magnitude,
    strength
  };
}

/**
 * The distinct per-sign aim directions (normalized), so the game can CYCLE shots
 * between several direction signs instead of summing them into one
 * ({@link combineSignDirection}). Signs that carry no direction (directionMode
 * "none") are dropped; near-duplicate aims (within ~10 deg) are merged so two
 * signs pointing the same way don't double up. Order follows the signs.
 */
export function signAimVectors(signs: GlyphSign[]): Point[] {
  const out: Point[] = [];
  for (const sign of signs) {
    const d = signDirection(sign);
    const magnitude = Math.hypot(d.x, d.y);
    if (magnitude < SIGN_INFLUENCE_TUNING.minimumDirectionMagnitude) continue;
    const v = { x: d.x / magnitude, y: d.y / magnitude };
    if (out.some((o) => o.x * v.x + o.y * v.y > 0.985)) continue; // ~10 deg -> same aim
    out.push(v);
  }
  return out;
}

export function aggregateSemanticDeltas(signs: GlyphSign[]): SemanticDeltaTotals {
  return signs.reduce<SemanticDeltaTotals>(
    (sum, sign) => {
      const influence = signInfluence(sign);
      const semantic = sign.semantic ?? {};
      return Object.fromEntries(
        DELTA_TARGETS.map((target) => [target, sum[target] + (semantic[target] ?? 0) * influence])
      ) as SemanticDeltaTotals;
    },
    { force: 0, focus: 0, spread: 0, range: 0, lifetimeBias: 0 }
  );
}
