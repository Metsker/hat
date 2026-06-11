import type { Point } from '../draw/index.js';
import type { CastUnit, SpellOrigin } from './types.js';

export const ORIGIN_WRAP_MOD = 'originWrap';
export const ORIGIN_PLAYER_MOD = 'originPlayer';

interface OriginContext {
  player: Point;
}

export function spellOriginsForMods(mods: Record<string, number> | null | undefined): SpellOrigin[] {
  const origins: SpellOrigin[] = ['sigil'];
  if ((mods?.[ORIGIN_WRAP_MOD] ?? 0) > 0) origins.push('wrap');
  if ((mods?.[ORIGIN_PLAYER_MOD] ?? 0) > 0) origins.push('player');
  return origins;
}

function pointForOrigin(unit: CastUnit, origin: SpellOrigin, { player }: OriginContext): Point {
  if (origin === 'wrap') return unit.at;
  if (origin === 'player') return player;
  return unit.origin;
}

export function castUnitsForOrigins(unit: CastUnit, context: OriginContext): CastUnit[] {
  return spellOriginsForMods(unit.ir?.mods).map((origin) => {
    if (origin === 'sigil') return unit;
    const point = pointForOrigin(unit, origin, context);
    return {
      ...unit,
      originKind: origin,
      origin: { x: point.x, y: point.y },
      inside: { x: point.x, y: point.y }
    };
  });
}
