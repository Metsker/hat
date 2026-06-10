export const GLYPH_WARNINGS = Object.freeze({
  unsupportedMultipleRings: "unsupported_multiple_rings",
  unsupportedMultipleSigils: "unsupported_multiple_sigils",
  missingPrimarySigil: "missing_primary_sigil",
  primarySigilConfidenceLow: "primary_sigil_confidence_low",
  primaryElementMissing: "primary_element_missing",
  primaryElementUnsupported: "primary_element_unsupported",
  centerUnknownContamination: "center_unknown_contamination",
  symbolNearLayerBoundary: "symbol_near_layer_boundary"
} as const);

/** One of the canonical warning string values emitted into a GlyphAST/SpellIR. */
export type GlyphWarning = (typeof GLYPH_WARNINGS)[keyof typeof GLYPH_WARNINGS];
