import assert from "node:assert/strict";
import test from "node:test";

import { castUnitsForOrigins, spellOriginsForMods } from "../src/lib/game/spellOrigins.js";

function unit(mods = {}) {
  const origin = { x: 10, y: 20 };
  return {
    directed: false,
    castId: 1,
    completesCast: false,
    completionDelayMs: 0,
    originKind: "sigil",
    origin,
    at: { x: 30, y: 40 },
    inside: origin,
    aim: { x: 0, y: 0 },
    ir: { mods },
    element: "fire",
    color: 0xff6a2c,
    radius: 26,
    distance: 720,
    speed: 1.7
  };
}

test("spell origins default to the sigil", () => {
  assert.deepEqual(spellOriginsForMods({}), ["sigil"]);
  const [castUnit] = castUnitsForOrigins(unit(), { player: { x: 50, y: 60 } });
  assert.deepEqual(castUnit.origin, { x: 10, y: 20 });
  assert.deepEqual(castUnit.inside, { x: 10, y: 20 });
});

test("wrap and player origin signs add origins without replacing the sigil", () => {
  const castUnits = castUnitsForOrigins(unit({ originWrap: 1, originPlayer: 1 }), { player: { x: 50, y: 60 } });
  assert.deepEqual(
    castUnits.map((castUnit) => [castUnit.originKind, castUnit.origin]),
    [
      ["sigil", { x: 10, y: 20 }],
      ["wrap", { x: 30, y: 40 }],
      ["player", { x: 50, y: 60 }]
    ]
  );
  assert.deepEqual(castUnits[1].inside, { x: 30, y: 40 });
  assert.deepEqual(castUnits[2].inside, { x: 50, y: 60 });
});

test("duplicate origin signs do not stack runtime origins", () => {
  assert.deepEqual(spellOriginsForMods({ originWrap: 3, originPlayer: 2 }), ["sigil", "wrap", "player"]);
  const castUnits = castUnitsForOrigins(unit({ originWrap: 3, originPlayer: 2 }), { player: { x: 50, y: 60 } });
  assert.equal(castUnits.length, 3);
});

test("non-origin mods keep the default sigil origin", () => {
  assert.deepEqual(spellOriginsForMods({ wrapBurst: 1, orbit: 1 }), ["sigil"]);
  const castUnits = castUnitsForOrigins(unit({ wrapBurst: 1, orbit: 1 }), {
    player: { x: 50, y: 60 }
  });
  assert.deepEqual(
    castUnits.map((castUnit) => [castUnit.originKind, castUnit.origin]),
    [["sigil", { x: 10, y: 20 }]]
  );
});
