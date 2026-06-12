/**
 * The catalogue of playable gamemodes - one shared list of identity/metadata,
 * with NO runtime imports, so both the dev dashboard (pure DOM) and the game
 * (App.svelte) can import it without pulling in PixiJS.
 *
 * A mode runs the same core systems (World, Enemies, SpellSystem, Brush); what
 * differs is how the horde is driven. The behavioral wiring keyed by `id` lives
 * in modeSetup.js (game-only). To add a mode: append an entry here, then add a
 * matching case in modeSetup.js. The dashboard picks this list up automatically.
 *
 * The game is launched at /index.html?mode=<id>; an absent/unknown mode falls
 * back to the default, and the legacy ?playground flag still resolves too.
 *
 * The `Gamemode` import is type-only (erased at build), so it keeps the
 * "no runtime imports" promise: the dashboard pulls in nothing at runtime.
 */
import type { Gamemode } from './types.js';

export const GAMEMODES: Gamemode[] = [
  {
    id: 'survivors',
    title: 'Survivors',
    accent: '#e0563b',
    glyph: '✦',
    desc: 'Endless arena - the horde never stops and steadily ramps up. Draw glyphs to cast and outlast it as long as you can.'
  },
  {
    id: 'waves',
    title: 'Waves',
    accent: '#5a8fd0',
    glyph: '↟',
    desc: 'Wave defense - enemies pour from portals in escalating waves. No timer: cast a spell to summon each wave when you are ready, then clear it before calling the next.'
  },
  {
    id: 'dungeon',
    title: 'Dungeon',
    accent: '#7ee0a2',
    glyph: '[]',
    desc: 'Room crawler - explore a procedural chain of gate fights, core-defense chambers, and floor inscriptions that teach new signs.'
  },
  {
    id: 'playground',
    title: 'Playground',
    accent: '#d9a441',
    glyph: '◎',
    desc: 'Spell-testing scene - the horde is silenced and one immortal dummy stands a few tiles north of the spawn, in plain view.'
  }
];

export const DEFAULT_MODE = 'survivors';

/** Resolve the gamemode id from a URL query string (`location.search`). */
export function resolveModeId(search: string): string {
  const params = new URLSearchParams(search);
  const requested = params.get('mode');
  if (requested && GAMEMODES.some((m) => m.id === requested)) return requested;
  if (params.has('playground')) return 'playground'; // legacy ?playground link
  return DEFAULT_MODE;
}
