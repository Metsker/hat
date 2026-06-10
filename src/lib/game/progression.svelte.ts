import { DEBUG } from '../debug.js';

// Glyphs the player knows at the start. Sigils are the primary discoverable
// upgrades (design.md §8), so we begin with just Fire; the rest are learned from
// inscriptions in the world via progression.discover(id). The debug flag
// (src/lib/debug.js) overrides this to reveal everything.
const BASE_DISCOVERED = ['fire'];

/**
 * Reactive spellbook progression - which glyphs the player has learned.
 * A singleton Svelte 5 rune store, shared across components and exposed on
 * window.__EYEBRUSH__.progression for console/Playwright debugging.
 */
function createProgression() {
  let discovered = $state(new Set(BASE_DISCOVERED));
  let revealAll = $state(DEBUG.discoverAllGlyphs);

  return {
    get revealAll() {
      return revealAll;
    },
    set revealAll(value: boolean) {
      revealAll = value;
    },
    get discoveredCount() {
      return discovered.size;
    },
    /** Is this glyph visible in the spellbook? (debug reveal short-circuits.) */
    isDiscovered(id: string) {
      return revealAll || discovered.has(id);
    },
    /** Learn a glyph - the metroidvania "upgrade" moment (called by inscriptions). */
    discover(id: string) {
      if (!discovered.has(id)) {
        discovered = new Set(discovered).add(id);
      }
    },
    forget(id: string) {
      if (discovered.has(id)) {
        const next = new Set(discovered);
        next.delete(id);
        discovered = next;
      }
    },
    reset() {
      discovered = new Set(BASE_DISCOVERED);
    },
  };
}

export const progression = createProgression();
