// Editor-side glyph math. It reuses the game's own recognition core
// (shapeNormalizer) so the editor's notion of "same shape" / "lowest terms" is
// byte-for-byte what the running game does - no second implementation to drift.

import { corners, normalizedEdgeSet } from '../lib/draw/parser/shapeNormalizer.js';
import { matchShape } from '../lib/draw/parser/patternRecognizer.js';
import type { GridNode } from '../lib/draw/index.js';

/** The two glyph categories the editor authors. */
export type GlyphKind = 'sigil' | 'sign';

/** The editor's working path: ordered grid nodes plus a closed-loop flag. */
export interface GlyphPath {
  nodes: GridNode[];
  closed: boolean;
}

/** The minimal shape glyph math needs: an id and a (possibly empty) node pattern. */
export interface GlyphLike {
  id: string;
  nodePattern?: number[][];
}

/** A neighbour glyph's edge distance from the edited one. */
export interface GlyphDistance {
  id: string;
  dist: number;
}

/** A recognizer collision: the conflicting glyph's id and why it conflicts. */
export interface GlyphIssue {
  id: string;
  reason: string;
}

/** The analysis the editor renders: nearest neighbour, all distances, conflicts. */
export interface GlyphAnalysis {
  nearest: GlyphDistance | null;
  distances: GlyphDistance[];
  issues: GlyphIssue[];
}

function gcd(a: number, b: number): number {
  a = Math.abs(a);
  b = Math.abs(b);
  while (b) {
    [a, b] = [b, a % b];
  }
  return a;
}

/**
 * Editor working path -> the canonical `nodePattern` the dictionary stores.
 * Mirrors how the README says to author a glyph: collapse collinear runs to
 * corners, translate to the origin, and divide by the coordinate GCD so it is
 * in lowest terms. Translation + uniform scale never rotate, so a direction
 * sign's intrinsic aim is preserved.
 *
 * @param nodes   ordered placed nodes (no repeated close)
 * @param closed  true if the loop re-joins its start
 * @returns `[[c,r], ...]`, or [] when there is no shape yet
 */
export function canonicalPattern(nodes: GridNode[], closed: boolean): number[][] {
  if (!Array.isArray(nodes) || nodes.length < 2) {
    return [];
  }
  const path = nodes.map((n) => ({ c: n.c, r: n.r }));
  if (closed) {
    const first = path[0];
    const last = path[path.length - 1];
    if (first.c !== last.c || first.r !== last.r) {
      path.push({ c: first.c, r: first.r });
    }
  }

  const verts = corners(path);
  if (verts.length < 2) {
    return [];
  }

  let minC = Infinity;
  let minR = Infinity;
  for (const v of verts) {
    if (v.c < minC) minC = v.c;
    if (v.r < minR) minR = v.r;
  }
  const shifted = verts.map((v) => ({ c: v.c - minC, r: v.r - minR }));

  let g = 0;
  for (const v of shifted) {
    g = gcd(g, v.c);
    g = gcd(g, v.r);
  }
  g = g || 1;

  return shifted.map((v) => [v.c / g, v.r / g]);
}

/** Stored `nodePattern` -> editor working path ({nodes, closed}). */
export function patternToPath(nodePattern: number[][] | undefined): GlyphPath {
  const nodes: GridNode[] = (nodePattern ?? []).map(([c, r]) => ({ c, r }));
  let closed = false;
  if (nodes.length > 1) {
    const a = nodes[0];
    const b = nodes[nodes.length - 1];
    if (a.c === b.c && a.r === b.r) {
      closed = true;
      nodes.pop();
    }
  }
  return { nodes, closed };
}

/** Canonical, scale/translation-invariant edge set of a stored `nodePattern`. */
export function edgeSetOf(nodePattern: number[][] | undefined): string[] {
  return normalizedEdgeSet((nodePattern ?? []).map(([c, r]) => ({ c, r })));
}

/** Symmetric-difference size of two edge sets - the recognizer's "distance". */
export function edgeDistance(setA: string[], setB: string[]): number {
  const a = new Set(setA);
  const b = new Set(setB);
  let d = 0;
  for (const e of a) if (!b.has(e)) d += 1;
  for (const e of b) if (!a.has(e)) d += 1;
  return d;
}

const hasShape = (g: GlyphLike): g is GlyphLike & { nodePattern: number[][] } =>
  Array.isArray(g?.nodePattern) && g.nodePattern.length >= 2;

/**
 * Will the recognizer keep this glyph distinct from every other one? Rather than
 * a blanket "must differ by 2 edges" rule, this mirrors the live matcher exactly
 * (patternRecognizer.matchShape + the sigils-matched-first order in
 * patternClassifier), so it reports only collisions that would actually misfire:
 *
 *  - Same category: the matcher needs a >= 2-edge gap to keep its single-edge
 *    slip tolerance usable, so a neighbour 0 or 1 edges away is a conflict.
 *  - Cross category: sigils are matched before signs, so a *sign* must never
 *    resolve to a sigil. A sign that is a strict subset of a sigil (e.g. the
 *    `aim-se` bracket inside the `fire` triangle) is fine - the matcher forgives
 *    a stray extra edge but never a missing one - so it is not flagged.
 *
 * @param nodePattern  the edited glyph's pattern
 * @param kind         which category the edited glyph belongs to
 * @param sigils       full sigils list (incl. the edited glyph if it is one)
 * @param signs        full signs list  (incl. the edited glyph if it is one)
 * @param selfId       the edited glyph's id, excluded from the comparison
 */
export function analyzeGlyph(
  nodePattern: number[][] | undefined,
  kind: GlyphKind,
  sigils: GlyphLike[],
  signs: GlyphLike[],
  selfId: string,
): GlyphAnalysis {
  const set = edgeSetOf(nodePattern);

  const distances: GlyphDistance[] = [...(sigils ?? []), ...(signs ?? [])]
    .filter((g) => g.id !== selfId && hasShape(g))
    .map((g) => ({ id: g.id, dist: edgeDistance(set, edgeSetOf(g.nodePattern)) }))
    .sort((a, b) => a.dist - b.dist);

  const issues: GlyphIssue[] = [];
  if (Array.isArray(nodePattern) && nodePattern.length >= 2) {
    const trace: GridNode[] = nodePattern.map(([c, r]) => ({ c, r }));

    // Same-category neighbours must be >= 2 edges away.
    const sameCat: GlyphLike[] = (kind === 'sigil' ? sigils : signs) ?? [];
    for (const o of sameCat) {
      if (o.id === selfId || !hasShape(o)) continue;
      const d = edgeDistance(set, edgeSetOf(o.nodePattern));
      if (d < 2) {
        issues.push({ id: o.id, reason: d === 0 ? 'identical shape' : 'only 1 edge apart' });
      }
    }

    if (kind === 'sign') {
      // A sign is checked against the sigils dict first; it must not match one.
      const asSigil = matchShape(trace, sigils ?? []);
      if (asSigil) {
        issues.push({ id: asSigil.entry.id, reason: 'reads as this sigil (sigils match first)' });
      }
    } else {
      // A new/edited sigil must not start swallowing an existing sign.
      for (const o of signs ?? []) {
        if (!hasShape(o)) continue;
        const m = matchShape(o.nodePattern.map(([c, r]) => ({ c, r })), sigils ?? []);
        if (m && m.entry.id === selfId) {
          issues.push({ id: o.id, reason: 'this sigil would capture that sign' });
        }
      }
    }
  }

  const seen = new Set<string>();
  const unique = issues.filter((it) => {
    const k = `${it.id}|${it.reason}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });

  return { nearest: distances[0] ?? null, distances, issues: unique };
}

/** A parsed semantic value: number, boolean, or string (empty stays ""). */
export type SemanticValue = number | boolean | string;

/**
 * Parse a free-text semantic value into the type the dictionary expects: a
 * number when it reads as one, a boolean for true/false, otherwise the raw
 * string (manifestation, directionMode, ...). Empty stays "".
 */
export function parseValue(input: unknown): SemanticValue {
  const s = String(input).trim();
  if (s === '') return '';
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (/^-?(\d+\.?\d*|\.\d+)$/.test(s)) {
    const n = Number(s);
    if (!Number.isNaN(n)) return n;
  }
  return s;
}
