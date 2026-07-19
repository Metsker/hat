import { GLYPH_WARNINGS } from "../parser/glyphWarnings.js";
import { clamp } from "../utils/geometry.js";
import {
  aggregateManifestations,
  aggregateSemanticDeltas,
  combineSignDirection,
  signAimVectors,
  signInfluence
} from "./semanticRules.js";
import { directionFromSurfaceVector } from "./spellDirection.js";
import { calculateSpellQuality, calculateSpellStability } from "./spellQuality.js";
import type { Config } from "../config.js";
import type {
  Element,
  GlyphAST,
  Manifestation,
  SigilSemantic,
  SpellIR
} from "../types.js";

const SUPPORTED_ELEMENTS = new Set<Element>(["fire", "water", "wind", "earth", "light"]);

const SPELL_PARAMETER_TUNING = {
  focusBase: 0.46,
  focusQuality: 0.2,
  spreadBase: 0.32,
  spreadInverseFocus: 0.28,
  forceBase: 0.34,
  forceSignPower: 0.34,
  forceQuality: 0.18,
  rangeBase: 0.42,
  rangeSignPower: 0.18,
  durationMinSeconds: 0.65,
  durationMaxSeconds: 8.5,
  durationSecondsScale: 6.4,
  durationQualityWeight: 0.35,
  durationNeatnessWeight: 0.65,
  durationCurve: 1.45
};

const PHYSICS_TUNING = {
  levitationGravityScale: 0.42
};

function invalidSpell(status: string, glyphAST: Partial<GlyphAST>, warnings: string[] = []): SpellIR {
  const ringComplete = Boolean(glyphAST.ring?.complete);
  const combinedWarnings = [...new Set([...(glyphAST.warnings ?? []), ...warnings])];
  return {
    type: "SpellIR",
    active: false,
    prepared: false,
    valid: false,
    status,
    activatedAt: null,
    element: null,
    elementConfidence: 0,
    primarySizeNorm: 0,
    effectScale: 1,
    primaryManifestation: "none",
    manifestations: {},
    direction: { x: 0, y: 0, z: 1, xTiltDeg: 0, yTiltDeg: 0, tiltFromZDeg: 0 },
    directions: [],
    directionCoherence: 0,
    castIntervalScale: 1,
    mods: {},
    gravity: 1,
    force: 0,
    spread: 0,
    focus: 0,
    range: 0,
    duration: 0,
    stability: 0,
    quality: 0,
    neatness: glyphAST.globalMetrics?.neatness ?? 0,
    warnings: combinedWarnings,
    signature: `invalid:${status}:${ringComplete}:${glyphAST.ring?.completeness ?? 0}`
  };
}

function calculateSpellGravity(manifestationInfluence: Record<string, number>): number {
  return clamp(1 - (manifestationInfluence.levitation ?? 0) * PHYSICS_TUNING.levitationGravityScale);
}

function manifestationSignature(manifestations: Record<string, Manifestation>): string {
  return Object.entries(manifestations)
    .map(([id, manifestation]) => {
      const point = manifestation.point
        ? `.p${Math.round(manifestation.point.x * 100)}.${Math.round(manifestation.point.y * 100)}`
        : "";
      const radius = manifestation.radius === undefined ? "" : `.r${Math.round(manifestation.radius * 100)}`;
      return `${id}.${Math.round((manifestation.strength ?? 0) * 100)}${point}${radius}`;
    })
    .sort()
    .join(",");
}

interface DurationInputs {
  primarySemantic: SigilSemantic;
  deltas: { lifetimeBias: number };
  quality: number;
  neatness: number;
}

function calculateSpellDuration({ primarySemantic, deltas, quality, neatness }: DurationInputs): number {
  const durationScore = clamp(
    quality * SPELL_PARAMETER_TUNING.durationQualityWeight +
      neatness * SPELL_PARAMETER_TUNING.durationNeatnessWeight +
      (primarySemantic.lifetimeBias ?? 0) +
      deltas.lifetimeBias
  );

  return clamp(
    SPELL_PARAMETER_TUNING.durationMinSeconds +
      Math.pow(durationScore, SPELL_PARAMETER_TUNING.durationCurve) * SPELL_PARAMETER_TUNING.durationSecondsScale,
    SPELL_PARAMETER_TUNING.durationMinSeconds,
    SPELL_PARAMETER_TUNING.durationMaxSeconds
  );
}

interface CompileInput {
  glyphAST: GlyphAST | null | undefined;
  config: Config;
}

export function compileSpell({ glyphAST, config }: CompileInput): SpellIR {
  if (!glyphAST?.ring?.found) {
    return invalidSpell("No ring detected", glyphAST ?? {});
  }

  if (glyphAST.ring.unsupportedMultipleRings?.length) {
    return invalidSpell("Multiple rings detected", glyphAST, [GLYPH_WARNINGS.unsupportedMultipleRings]);
  }

  // Only a *second confident* sigil counts as "multiple sigils". A weak stray
  // mark (a false-start line, a smudge) that happens to match some sigil below
  // the cast floor is noise, not a deliberate second sigil, and must not block a
  // clearly-drawn primary - so we ignore secondaries under minimumPrimarySigilConfidence.
  const competingSigils = (glyphAST.unsupportedMultipleSigils ?? []).filter(
    (sigil) => (sigil.confidence ?? 0) >= config.compiler.minimumPrimarySigilConfidence
  );
  if (competingSigils.length) {
    return invalidSpell("Multiple sigils detected", glyphAST, [GLYPH_WARNINGS.unsupportedMultipleSigils]);
  }

  const primary = glyphAST.primarySigil;
  if (!primary) {
    return invalidSpell("Invalid spell", glyphAST, [GLYPH_WARNINGS.missingPrimarySigil]);
  }

  if (primary.confidence < config.compiler.minimumPrimarySigilConfidence) {
    return invalidSpell("Invalid spell", glyphAST, [GLYPH_WARNINGS.primarySigilConfidenceLow]);
  }

  if (!primary.element) {
    return invalidSpell("Unsupported element", glyphAST, [GLYPH_WARNINGS.primaryElementMissing]);
  }

  if (!SUPPORTED_ELEMENTS.has(primary.element)) {
    return invalidSpell("Unsupported element", glyphAST, [GLYPH_WARNINGS.primaryElementUnsupported]);
  }

  const signs = glyphAST.signs ?? [];
  const quality = calculateSpellQuality(glyphAST);
  const stability = calculateSpellStability(glyphAST, config);
  const neatness = glyphAST.globalMetrics?.neatness ?? quality;
  const { primaryManifestation, manifestations, manifestationInfluence } = aggregateManifestations(signs);
  const deltas = aggregateSemanticDeltas(signs);
  const surfaceDirection = signs.length ? combineSignDirection(signs) : { x: 0, y: 0, strength: 0 };
  const directionCoherence = surfaceDirection.strength ?? 0;
  const signPower = signs.reduce((sum, sign) => sum + signInfluence(sign), 0);
  // Speed signs each shift the barrage's per-node cast interval by a FLAT step
  // (hasten -0.5, slow +0.5) added to a base of 1 - they sum, they do not
  // compound, so two hasten signs are twice the single step (not squared). Pure
  // rate modifiers - directionMode "none" keeps them out of aim and manifestation.
  const castIntervalScale = clamp(
    1 + signs.reduce((sum, sign) => sum + (sign.semantic?.castIntervalDelta ?? 0), 0),
    0.2,
    4
  );
  // Free-form behavior modifiers: numeric knobs under a sign's `semantic.mods`
  // are summed key-wise into ir.mods (split bolts, pierce, echo, seek, orbit,
  // ...). This is the extensible channel for new signs - one authored in the
  // glyph editor with a fresh mods key reaches the game's effect behaviors
  // without any compiler change. Deliberately deterministic: counts, not
  // influence-weighted floats.
  const mods: Record<string, number> = {};
  for (const sign of signs) {
    for (const [key, value] of Object.entries(sign.semantic?.mods ?? {})) {
      if (typeof value === "number") mods[key] = (mods[key] ?? 0) + value;
    }
  }
  const active = Boolean(glyphAST.ring.complete);
  const prepared = !active;
  const primarySemantic = primary.semantic ?? {};
  const effectScale = clamp(
    config.renderer.effectSize.baseScale + primary.sizeNorm * config.renderer.effectSize.sigilSizeInfluence,
    config.renderer.effectSize.minScale,
    config.renderer.effectSize.maxScale
  );

  const focus = clamp(
    SPELL_PARAMETER_TUNING.focusBase +
      (primarySemantic.focus ?? 0) +
      deltas.focus +
      quality * SPELL_PARAMETER_TUNING.focusQuality
  );
  const spread = clamp(
    SPELL_PARAMETER_TUNING.spreadBase +
      (primarySemantic.spread ?? 0) +
      deltas.spread +
      (1 - focus) * SPELL_PARAMETER_TUNING.spreadInverseFocus
  );

  const force = clamp(
    SPELL_PARAMETER_TUNING.forceBase +
      (primarySemantic.force ?? 0) +
      signPower * SPELL_PARAMETER_TUNING.forceSignPower +
      deltas.force +
      quality * SPELL_PARAMETER_TUNING.forceQuality
  );
  const range = clamp(
    SPELL_PARAMETER_TUNING.rangeBase +
      (primarySemantic.range ?? 0) +
      deltas.range +
      signPower * SPELL_PARAMETER_TUNING.rangeSignPower
  );
  const duration = calculateSpellDuration({ primarySemantic, deltas, quality, neatness });
  const direction = directionFromSurfaceVector(surfaceDirection, force);
  // The distinct per-sign aims, so the game cycles shots between multiple
  // direction signs instead of only using the summed `direction`.
  const directions = signAimVectors(signs);
  const gravity = calculateSpellGravity(manifestationInfluence);

  return {
    type: "SpellIR",
    active,
    prepared,
    valid: true,
    status: active ? "Active spell" : "Prepared spell",
    activatedAt: active ? performance.now() : null,
    element: primary.element,
    elementConfidence: primary.confidence,
    primarySizeNorm: primary.sizeNorm,
    effectScale,
    primaryManifestation,
    manifestations,
    direction,
    directions,
    directionCoherence,
    castIntervalScale,
    mods,
    gravity,
    force,
    spread,
    focus,
    range,
    duration,
    stability,
    quality,
    neatness,
    warnings: glyphAST.warnings ?? [],
    signature: `${primary.id}:${manifestationSignature(manifestations)}:${active}:${Math.round(effectScale * 100)}:${Math.round(
      force * 100
    )}:${Math.round(spread * 100)}:${Math.round(duration * 100)}:${Math.round(direction.xTiltDeg)}:${Math.round(
      direction.yTiltDeg
    )}:${Math.round(directionCoherence * 100)}:${Math.round(gravity * 100)}:${Math.round(
      quality * 100
    )}:${Math.round(stability * 100)}`
  };
}
