import type { Element } from '../draw/index.js';

export const CELESTIAL_ELEMENTS = ['sun', 'moon', 'void'] as const satisfies readonly Element[];

export const ELEMENT_COLORS: Record<Element, number> = {
  sun: 0xffd24a,
  moon: 0x83b7ff,
  void: 0xa970ff
};

export const ELEMENT_LABELS: Record<Element, string> = {
  sun: 'Sun',
  moon: 'Moon',
  void: 'Void'
};

const BEATS: Record<Element, Element> = {
  sun: 'void',
  void: 'moon',
  moon: 'sun'
};

export function elementBeats(attacker: Element, defender: Element): boolean {
  return BEATS[attacker] === defender;
}

export function elementDamageMultiplier(attacker: Element | null | undefined, defender: Element | null | undefined): number {
  if (!attacker || !defender) return 1;
  if (elementBeats(attacker, defender)) return 1.5;
  if (elementBeats(defender, attacker)) return 0.5;
  return 1;
}

export function randomElement(): Element {
  return CELESTIAL_ELEMENTS[Math.floor(Math.random() * CELESTIAL_ELEMENTS.length)] ?? 'sun';
}
