// Game debug flags. These are developer conveniences, not gameplay - flip them
// while building. They are not read by the engine-agnostic drawing core.
export interface DebugFlags {
  /**
   * When true, the spellbook starts with every glyph (sigil + sign) discovered
   * instead of only the base set learned through play. Enabled for development;
   * set to false to exercise the real knowledge-gated progression.
   */
  discoverAllGlyphs: boolean;
}

export const DEBUG: DebugFlags = {
  discoverAllGlyphs: true,
};
