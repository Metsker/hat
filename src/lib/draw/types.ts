// Core domain types for the engine-agnostic drawing/spell pipeline. These pin the
// shapes that flow through it:
//
//   strokes -> classifyPattern() -> GlyphAST -> compileSpell() -> SpellIR
//
// The tests under tests/ are the precise source of truth for these shapes; the
// interfaces here mirror what spellBuilder.test.js / patternClassifier.test.js
// construct and assert. Pure data - nothing here imports PixiJS or Svelte.

// --- Grid / geometry primitives -------------------------------------------

/** An integer grid node: signed column/row offset from the lattice anchor. */
export interface GridNode {
  c: number;
  r: number;
}

/** A pixel point on the canvas. */
export interface Point {
  x: number;
  y: number;
}

/** An ordered path of visited grid nodes (one stroke / shape). */
export type Trace = GridNode[];

/** Integer bounding box of a node list, with its span in grid units. */
export interface GridBounds {
  minC: number;
  minR: number;
  maxC: number;
  maxR: number;
  spanC: number;
  spanR: number;
}

/** A grid node plus the pixel position it snaps to. */
export interface SnappedNode extends GridNode {
  position: Point;
}

// --- Dictionary shapes ------------------------------------------------------

/** The five drawable elements; the closed set a sigil may name. */
export type Element = 'fire' | 'water' | 'wind' | 'earth' | 'light';

/** How a sign's drawn orientation becomes the spell's aim. */
export type DirectionMode = 'none' | 'orientation' | 'inward' | 'position';

/** Flat stat deltas a sigil or sign contributes to the compiled spell. */
export interface SemanticDeltas {
  force?: number;
  focus?: number;
  spread?: number;
  range?: number;
  lifetimeBias?: number;
}

/** The `semantic` block of a sigil dictionary entry. */
export type SigilSemantic = SemanticDeltas;

/**
 * The `semantic` block of a sign dictionary entry. Beyond the shared stat
 * deltas a sign also carries a manifestation id, a direction mode (+ angle for
 * position mode), a flat cast-interval shift, and an open `mods` channel of
 * numeric behavior knobs aggregated into the IR.
 */
export interface SignSemantic extends SemanticDeltas {
  manifestation?: string;
  directionMode?: DirectionMode;
  directionAngleDeg?: number;
  /**
   * Flat per-sign shift of the barrage's cast-interval scale (hasten -0.5, slow
   * +0.5). Signs ADD these deltas to a base of 1 - they do not compound - so
   * stacking is linear (two hasten = base - 1.0), never exponential.
   */
  castIntervalDelta?: number;
  mods?: Record<string, number>;
}

/** A sigil dictionary entry (dictionary/sigils.json). */
export interface SigilEntry {
  id: string;
  displayName: string;
  element: Element;
  /** Minimal corner polygon in grid coordinates: [[c, r], ...]. */
  nodePattern: number[][];
  semantic: SigilSemantic;
}

/** A sign dictionary entry (dictionary/signs.json). */
export interface SignEntry {
  id: string;
  displayName: string;
  /** Minimal corner polygon in grid coordinates: [[c, r], ...]. */
  nodePattern: number[][];
  semantic: SignSemantic;
}

/** Anything matchable by shape: it just needs a `nodePattern`. */
export interface DictionaryEntry {
  nodePattern?: number[][];
}

/** The loaded vocabulary the classifier reads. */
export interface Dictionary {
  sigils?: SigilEntry[];
  signs?: SignEntry[];
}

/** Result of matching a trace against a dictionary, or null when unrecognized. */
export interface ShapeMatch<E = DictionaryEntry> {
  entry: E;
  /** 1 for an exact match, 0.85 for a single-edge slip. */
  confidence: number;
  distance: number;
}

// --- GlyphAST (parser output, compiler input) ------------------------------

/** The wrap loop, read by the compiler as the spell's "ring". */
export interface GlyphRing {
  found: boolean;
  complete: boolean;
  completeness?: number;
  neatness?: number;
  center?: Point;
  radius?: number;
  unsupportedMultipleRings?: UnsupportedRing[];
  unsupportedNestedRings?: UnsupportedRing[];
}

/** A second ring detected inside the wrap - unsupported, rejects the spell. */
export interface UnsupportedRing {
  center: Point;
  radius: number;
  complete: boolean;
  completeness: number;
  strokeIds: string[];
}

/** The primary sigil (the element source) once a wrap seals a clean composition. */
export interface PrimarySigil {
  id: string;
  kind?: 'sigil';
  element?: Element;
  confidence: number;
  neatness: number;
  sizeNorm: number;
  center?: Point;
  semantic: SigilSemantic;
}

/** A second confident sigil inside one wrap - trips the multiple-sigils rejection. */
export interface UnsupportedSigil {
  id: string;
  kind: 'sigil';
  element?: Element;
  confidence: number;
  strokeIds?: string[];
}

/**
 * A recognized sign as carried in the GlyphAST. The radial geometry fields
 * (layer/radiusNorm/angleDeg/orientation/...) are vestigial from the freehand
 * era; the node-graph classifier fills only a subset, but the compiler reads
 * them defensively, so every field is optional except what it always sets.
 */
export interface GlyphSign {
  id: string;
  kind?: 'sign';
  semantic: SignSemantic;
  confidence: number;
  neatness: number;
  sizeNorm: number;
  lengthNorm: number;
  layer: string;
  radiusNorm: number;
  angleDeg: number;
  orientationDeg?: number;
  directedOrientationDeg?: number;
  radialFacing?: 'inward' | 'outward';
}

/** An inner shape that matched no dictionary entry. */
export interface GlyphUnknown {
  candidateId: string;
  radiusNorm: number;
}

/** Whole-drawing quality metrics fed into spell quality/stability. */
export interface GlyphGlobalMetrics {
  neatness: number;
  radialSymmetry: number;
  instability: number;
}

/** The parsed glyph: the compiler's sole input. */
export interface GlyphAST {
  type: 'GlyphAST';
  ring: GlyphRing;
  primarySigil: PrimarySigil | null;
  unsupportedMultipleSigils?: UnsupportedSigil[];
  signs: GlyphSign[];
  unknowns: GlyphUnknown[];
  globalMetrics: GlyphGlobalMetrics;
  warnings: string[];
}

// --- SpellIR (compiler output) ---------------------------------------------

/** A single active manifestation in the compiled spell. */
export interface Manifestation {
  strength: number;
  point?: Point;
  radius?: number;
}

/** The spell's effect direction as a paper-local 3D tilt. */
export interface SpellDirection {
  x: number;
  y: number;
  z: number;
  xTiltDeg: number;
  yTiltDeg: number;
  tiltFromZDeg: number;
}

/**
 * The compiled spell. Both valid (active/prepared) and invalid spells share
 * this shape so callers read one IR contract; `valid` discriminates. Several
 * legacy keys (ringActivated, modifiers, motionMode, manifestation,
 * directionStrength) are deliberately *absent* - tests assert they never exist.
 */
export interface SpellIR {
  type: 'SpellIR';
  active: boolean;
  prepared: boolean;
  valid: boolean;
  status: string;
  activatedAt: number | null;
  element: Element | null;
  elementConfidence: number;
  primarySizeNorm: number;
  effectScale: number;
  primaryManifestation: string;
  manifestations: Record<string, Manifestation>;
  direction: SpellDirection;
  /**
   * The distinct per-sign aim vectors (normalized, surface-plane), so several
   * direction signs cycle shots between them instead of summing into one
   * `direction` (left + right alternates left/right shots). Empty = undirected.
   */
  directions: Point[];
  directionCoherence: number;
  castIntervalScale: number;
  mods: Record<string, number>;
  gravity: number;
  force: number;
  spread: number;
  focus: number;
  range: number;
  duration: number;
  stability: number;
  quality: number;
  neatness: number;
  warnings: string[];
  signature: string;
}

/** A unit-ish surface aim vector with a coherence strength, from the signs. */
export interface SurfaceDirection {
  x: number;
  y: number;
  strength: number;
}
