export const CONFIG = {
  grid: {
    // Canvas pixels between adjacent nodes of the persistent casting grid, used
    // only when there is no tilemap (screen-centred fallback). In game, the Brush
    // locks node spacing to the tilemap (one node every NODE_TILE_STRIDE tiles) so
    // the lattice aligns to the floor. Spacing is constant, so a shape drawn across
    // more cells is literally bigger on screen.
    spacingPx: 112,

    // Canvas pixels; a pointer sample within this of a node snaps onto it.
    // Keep below half the spacing so a sample can't be claimed by two nodes.
    snapRadiusPx: 22,

    // Grid-unit span that maps to full spell power. A shape spanning this many
    // cells (or more) casts at the strongest effectScale; smaller draws scale
    // down. This is the "bigger draw = stronger spell" knob.
    referenceUnits: 5
  },
  compiler: {
    // 0..1 minimum primary sigil confidence before a spell is valid. Recognition
    // is now exact: a matched shape scores 1 (or 0.85 for a single-edge slip) and
    // a non-match scores nothing, so this floor only filters the slip case - it
    // never rejects a clean glyph.
    minimumPrimarySigilConfidence: 0.65,

    // Count; unrecognized inner shapes above this increase instability.
    maxUnknownsBeforeInstability: 4
  },
  renderer: {
    // Drawn-size -> spell power. effectScale = baseScale + sizeNorm *
    // sigilSizeInfluence, clamped to [minScale, maxScale]. sizeNorm comes from
    // the sigil's grid-unit span (config.grid.referenceUnits).
    effectSize: {
      // 0..1+ multiplier; baseline effect size even for the smallest sigil.
      baseScale: 1.1,

      // Multiplier added from the primary sigil's sizeNorm; bigger sigil, bigger
      // effect. This is the dominant power knob now that the wrap is purely
      // visual - the spell's radius and damage both scale off effectScale, so a
      // wide range here makes "draw it bigger to hit harder" clearly readable.
      sigilSizeInfluence: 2.6,

      // 0..1+ multiplier; lower visual effect scale clamp.
      minScale: 0.85,

      // 0..1+ multiplier; upper visual effect scale clamp.
      maxScale: 3.0
    }
  }
};

/** The shape of the tuning config injected into the parser and compiler. */
export type Config = typeof CONFIG;
