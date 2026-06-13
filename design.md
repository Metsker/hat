# Eyebrush - Prototype Design

Concrete design for the first prototype. Terminology is defined in [CONTEXT.md](./CONTEXT.md); architectural decisions and their rationale live in [docs/adr/](./docs/adr/), and the stack and module layout live in [docs/architecture.md](./docs/architecture.md). This doc holds the spec and content that the glossary deliberately omits.

Inspired by *Witch Hat Atelier*. Built with **PixiJS v8** (the game world and drawing) + **Svelte** (UI) + **Vite**, with the drawing/recognition core ported from [wha-spell-simulator](https://github.com/ytnrvdf/wha-spell-simulator) (see [ADR-0004](./docs/adr/0004-stack-pixijs-svelte.md)).

## 1. Pillar

A **knowledge-gated metroidvania**. The map opens up as the player *learns* magic glyphs and *draws them correctly* to cast spells - levitate over pits, freeze water, burn obstacles. The "upgrades" are knowledge and ink capacity, not items. Traversal and environmental puzzles are the core; light real-time combat is seasoning.

## 2. Space-themed tower redesign

Accepted direction for the next redesign pass:

- The elemental roster is replaced by **Sun**, **Moon**, and **Void**.
- Elements form an advantage cycle: **Sun beats Void, Void beats Moon, Moon beats Sun**.
- Every elemental spell creates exactly one finite-lifetime, destructible **tower** anchored at the sigil centre when the ring completes. Creation has a small spawn pulse for feedback, but the tower carries the spell's main damage/control.
- Active towers reserve the ink used to draw their glyph; ink refunds when the tower expires, is destroyed, or is erased with the brush. The first prototype should show tower health/lifetime and reserved ink in the UI.
- Ring size scales tower power, reach, durability, and lifetime.
- Direction/Aim signs fix a tower's emission direction. Without Direction:
  - **Sun** creates a radial sunlight aura that deals area damage and briefly blinds/roots enemies in pulses.
  - **Moon** creates a lingering water-like pool that slows enemies and deals small ticking damage.
  - **Void** creates a blackhole pull whose damage ramps with proximity and becomes high ticking damage inside a small core.
- With Direction, Sun emits a fixed beam lane, Moon fires down a fixed projectile lane, and Void's blackhole drifts along the aimed direction while continuing to pull.
- The current full sign roster remains supported across all three elements. No sign combination is invalid; signs that do not literally fit get the nearest useful interpretation for that element and mode. When Direction and Homing/Seek combine, homing bends within the aimed lane/cone rather than overriding the direction.
- Spawn gates have visible elements; enemies inherit their blessing from the spawn gate that released them and remain visibly marked by that blessing. In the first prototype, spawn gates are spawners only, not damageable or closable spell targets.
- Blessings use full RPS damage: attacks are strong against the element they beat, weak against the element that beats them, and neutral against the same element. Start with 1.5x strong, 0.5x weak, 1.0x neutral.
- Enemy aggro is distance-first with elemental advantage as a bias.
- Enemies damage towers by contact, using their normal contact damage modified by blessing advantage.
- Sun and Moon towers block enemies and the player; Void towers do not block movement. If a Sun/Moon tower spawns overlapping an actor or wall, it starts non-blocking and becomes blocking once its space is clear.
- Sun, Moon, and Void need new thematic but recognizer-safe sigil shapes: Sun as an open radiant spark/star, Moon as a crescent hook, and Void as an inward spiral/sink.

## 3. Controls & the brush

- **Move:** keyboard (WASD), top-down with a follow-camera.
- **Brush:** a drawing cursor leashed within a short radius of the character; it **hard-clamps** at the leash edge. Larger glyphs are drawn by walking to reposition the reach.
- **LMB (hold):** draw ink at the brush.
- **RMB (hold):** erase ink at the brush.
- The character can move while drawing.
- Ink lands only on **drawable surfaces** (most floors). Water, pits, and similar are not drawable. Drawability is a per-tile property of the tileset (see §15).

## 4. Glyph anatomy

A glyph is **central sigil + surrounding signs + enclosing ring**, drawn as persistent floor ink.

- **Sigil** (centre): the element - which spell.
- **Sign** (around): a modifier. Read by *shape* (which modifier) and *angular position* around the sigil (= the spell's direction). Position-only fidelity in the prototype; canon's tilt/mirror meanings are out of scope.
- **Ring**: the enclosing loop. Closing it around the marks casts. The ring is not matched. **Ring size = power + reach.**

## 5. Recognition pipeline

See [ADR-0001](./docs/adr/0001-glyph-recognition.md).

1. As marks are drawn, classify each with the ported point-cloud stroke-template recognizer (rotation-invariant; see [ADR-0001](./docs/adr/0001-glyph-recognition.md)); recognized sigils/signs **glow** (live feedback, not a template).
2. On ring closure (see casting): **segment** enclosed marks - centremost = sigil, rest = signs.
3. Classify the sigil against the sigil library; classify each sign against the sign library.
4. Measure each sign's angular position around the sigil = direction.
5. Combine sigil + signs + direction + ring size into the resolved spell.

## 6. Casting & misfire

See [ADR-0003](./docs/adr/0003-enclose-to-cast.md).

- **Enclose-to-cast:** a closed loop around >= 1 mark, over a minimum area, fires. No cast button.
- **Recall from memory:** no live trace on the floor. The player may open the **spellbook** to look a glyph up *between* attempts, then close it and draw.
- **Misfire** (marks don't resolve to a known glyph): fizzle - the ring clears and refunds its ink, the inner marks stay for tweaking.

## 7. Effect & targeting

- A spell acts **at the ring** on solid ground and **reaches onto** adjacent non-drawable terrain: ice grows from the shore across water; a platform projects over a pit.
- **Projectile/flow spells** (fireball, gust) launch **from the ring along the Direction sign's angle**.
- **No Direction sign** -> default to a centred/radial effect at the ring (e.g. a light burst, freeze radiating around the ring). A projectile with no direction uses the brush/aim or does not fire. *(Assumed default - revisit.)*
- **Reach distance** scales with **ring size** (= power + reach).

## 8. Ink economy

See [ADR-0002](./docs/adr/0002-ink-conserved-buffer.md).

- Ink is a **limited-capacity, conserved buffer**, bound in wet marks, **refunded on cast or erase**.
- Caps **max glyph size** and **how much can be pre-staged**, not cast frequency.
- **Capacity is upgradable** - an ink-gated progression axis (wide gaps may need more ink than currently held).

## 9. Progression & learning

- Learn glyphs by finding **inscriptions** in the world (murals, carvings, scrolls) -> copied into the **spellbook**.
- **Sigils** are the primary discoverable upgrades. A **base set of signs** is known from the start. **Some advanced signs** are also discovered.
- Gate types layer: a gate may require a new sigil, a new sign, or more ink capacity.

## 10. Vocabulary (ported from wha-spell-simulator - superseded by space-themed roster)

**Superseded for the next redesign pass by §2.** Keep this section as historical context for the current implementation until the Sun/Moon/Void vocabulary replaces it in code.

The vocabulary, recognizer, and sigil/sign relationships are **ported wholesale** from [wha-spell-simulator](https://github.com/ytnrvdf/wha-spell-simulator) and live in `src/lib/draw/dictionary` (see [ADR-0004](./docs/adr/0004-stack-pixijs-svelte.md) and [the architecture doc](./docs/architecture.md)). This is the authoritative set; it supersedes the earlier lean Fire/Water/Wind + Direction/Lift/Freeze sketch and the now-stale `docs/glyph_vocab.png`. The element semantics, signs, and relationships are ported as-is; the sigil *shapes* were redesigned into simple, distinct primitives (see below) so they read reliably from freehand drawing.

**Sigils (5)** - the central mark; sets the element and base effect, carrying semantic deltas `{force, focus, spread, range, lifetimeBias}`:

| Sigil | Shape | Element | force | focus | spread | range | lifetimeBias |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Fire | triangle | fire | +0.12 | +0.04 | +0.08 | +0.02 | -0.03 |
| Water | teardrop | water | +0.02 | -0.04 | +0.12 | +0.04 | +0.08 |
| Wind (Directs Air) | crescent | wind | +0.08 | +0.08 | +0.02 | +0.14 | -0.02 |
| Earth | diamond | earth | +0.10 | +0.10 | -0.06 | -0.02 | +0.12 |
| Light | pentagram | light | +0.02 | +0.16 | +0.04 | +0.16 | +0.02 |

**Shapes & recognition (redesigned for freehand play).** Each sigil is a single-stroke primitive, **rotation-invariant** (read at any orientation), authored in `src/lib/draw/dictionary/sigils.json`. They are mutually distinct - no cross-confusion in testing - and an intentionally-drawn sigil scores ~0.9 while a stray line scores ~0.6. Two floors in `config.js` separate intent from noise: `minConfidence` 0.48 (recognition floor, also gates signs) and `minimumPrimarySigilConfidence` **0.65** (the sigil-cast floor). A stray line never reaches the cast floor, so it does not fire; a cleanly-drawn sigil clears it easily. A stray mark drawn *alongside* a clear sigil (a false-start line, a smudge) is also ignored - only a **second confident sigil** (also above the cast floor) blocks casting as "multiple sigils", so mistakes next to a good glyph do not invalidate it. Drawn roughly upright works best - large tilts on the angular shapes (triangle / diamond / crescent) can fail. The pentagram (Light) is open crossing-lines, so it is the most noise-tolerant shape and a dense scribble can occasionally match it; everything else is closed and rejects stray marks outright. The spellbook (debug-revealed) renders these shapes live as the in-game reference.

**Signs (3)** - modifier marks in the middle/outer layers; each contributes a *manifestation* and a *directionMode* (how its angular placement is read), plus semantic deltas:

| Sign | Manifestation | directionMode | Effect |
| --- | --- | --- | --- |
| Column | column | inward | magic manifests as a column/beam; unbalanced columns push the effect across the ring |
| Levitation | levitation | orientation | magic floats / the inscribed object moves; balanced signs cancel gravity; long lifetime |
| Convergence | convergence | inward | magic focuses to a point, compacts loose particles |

**Documented combinations** (`sample-spells.json`):

- **Fire + Column** = *Fire Shoot* (a directed jet of fire).
- **Water + Levitation** = *Water Orb* (a floating orb of water).

**How they relate (the compiler).** `compileSpell` reads the primary sigil's element + semantics and folds in every sign: manifestations aggregate (several coexist), each sign's angular position is resolved by its `directionMode` (inward / orientation / position) into a 3D surface direction, balanced signs cancel, levitation lowers gravity, ring *size* scales `effectScale`, and drawing quality + neatness set the spell's `duration`. A **complete ring** flips the spell to `active` - the cast.

**Gate re-mapping (design follow-up).** Eyebrush's traversal gates were sketched against the old vocab (pit = Wind + Lift, ice = Water + Freeze, vine wall = Fire). They will be re-mapped onto this real set: **Levitation** now plays the old "Lift" role for crossing pits; "Freeze"/"Direction" are not ported signs, so icy crossings and aiming are re-expressed via Water + Convergence and the `directionMode` placement mechanic. The element->obstacle pairings (Fire burns, Water douses) carry over.

## 11. Combat

- **Prototype:** enemies are simple targets - they deal and take damage and ignore your ink. Drawing is your weapon-delivery system (offensive glyphs, mainly Fire/Wind).
- **Future direction:** *enemies threaten the drawing* - they smudge/disrupt wet marks or interrupt a glyph in progress, turning combat into "defend your drawing." Tense and unique; deferred to keep the first prototype small.

## 12. Assumed defaults (confirm / revisit)

- Movement = WASD, top-down follow-camera.
- **No separate "neatness" quality** dimension - recognition is accept-above-threshold; ring size already drives potency. Canon's neatness = duration is deferred.
- No-Direction-sign behaviour as in section 7, superseded for Sun/Moon/Void by section 2.

## 13. Roadmap / parked ideas

- **Light** sigil (reveal hidden paths, illuminate dark rooms, blind enemies).
- **Orientation fidelity**: read sign **tilt** (= spin/rotation, less reach) and **mirror** (= inverted effect) - needs an orientation-sensitive recognition pass.
- **Enemies threaten the drawing** (section 11).
- **Neatness = duration** (canon quality rule).
- **Linking** (canon): connect two glyphs with a line to combine/amplify effects.
- **Pre-arming** (canon): leave a gap in a ring, close it later to trigger on demand.

## 14. Suggested first milestone

A combat-room tower prototype: make Sun, Moon, and Void all available; draw their glyphs, create finite-lifetime towers that reserve ink, spawn finite enemy waves from visible elemental spawn gates, inherit blessings from those gates, use distance-first/element-biased aggro, and resolve contact damage against player or towers. A room clears when all spawn-gate waves are exhausted and all spawned enemies are dead. Traversal gate remapping is deferred until the combat language feels good.

## 15. Assets

Three imported pixel-art packs under `assets/` provide the prototype's visuals (top-down dungeon style; generic, not WHA-styled - functional placeholders, fine for a prototype).

**2D Pixel Dungeon Asset Pack** (183 png)
- `character and tileset/Dungeon_Tileset.png` - level tiles: floors, walls, water, pits. Load with `Assets` and render the level as a grid of tile `Sprite`s (or `@pixi/tilemap`). **Drawability is a per-tile property** held in a parallel grid (e.g. a `Uint8Array` keyed by tile index): most floor tiles drawable, water/pit tiles not; the brush queries that grid at its position to allow or deny inking.
- `character and tileset/Dungeon_Character.png` (+ `_2`) - the witch (player), driven by an `AnimatedSprite`.
- `interface/` - directional `arrow_1..4` (candidate art for the **Direction sign** and/or its UI tell) and square button frames (spellbook / HUD).
- `items and trap_animation/` - environmental hazards and pickups (e.g. an ink-capacity upgrade).
- `Character_animation/` - extra monster idle animations.

**Enemy_Animations_Set** (16 png) - skeleton1, skeleton2, vampire, each with idle / movement / attack / take_damage / death. Feeds the secondary combat targets (§11). Source: `enemies.aseprite`.

**Effect and FX** (180 png) - VFX frame sequences in `Part 1` .. `Part 15` (numbered frames, ~4-frame runs), each driving an `AnimatedSprite`. For spell and feedback effects: the recognized-mark glow, the ring-closure cast discharge, and fire / freeze / gust impacts and ice formation. Specific clips to be identified by eye when wiring each effect. These asset-driven effects placed in the world **replace** the simulator's abstract interpretive canvas animations: Eyebrush's renderer reads `SpellIR` and plays the matching clips.
