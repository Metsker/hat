# Eyebrush - Prototype Design

Concrete design for the first prototype. Terminology is defined in [CONTEXT.md](./CONTEXT.md); architectural decisions and their rationale live in [docs/adr/](./docs/adr/), and the stack and module layout live in [docs/architecture.md](./docs/architecture.md). This doc holds the spec and content that the glossary deliberately omits.

Inspired by *Witch Hat Atelier*. Built with **PixiJS v8** (the game world and drawing) + **Svelte** (UI) + **Vite**, with the drawing/recognition core ported from [wha-spell-simulator](https://github.com/ytnrvdf/wha-spell-simulator) (see [ADR-0004](./docs/adr/0004-stack-pixijs-svelte.md)).

## 1. Pillar

A **knowledge-gated metroidvania**. The map opens up as the player *learns* magic glyphs and *draws them correctly* to cast spells - levitate over pits, freeze water, burn obstacles. The "upgrades" are knowledge and ink capacity, not items. Traversal and environmental puzzles are the core; light real-time combat is seasoning.

## 2. Controls & the brush

- **Move:** keyboard (WASD), top-down with a follow-camera.
- **Brush:** a drawing cursor leashed within a short radius of the character; it **hard-clamps** at the leash edge. Larger glyphs are drawn by walking to reposition the reach.
- **LMB (hold):** draw ink at the brush.
- **RMB (hold):** erase ink at the brush.
- The character can move while drawing.
- Ink lands only on **drawable surfaces** (most floors). Water, pits, and similar are not drawable. Drawability is a per-tile property of the tileset (see §14).

## 3. Glyph anatomy

A glyph is **central sigil + surrounding signs + enclosing ring**, drawn as persistent floor ink.

- **Sigil** (centre): the element - which spell.
- **Sign** (around): a modifier. Read by *shape* (which modifier) and *angular position* around the sigil (= the spell's direction). Position-only fidelity in the prototype; canon's tilt/mirror meanings are out of scope.
- **Ring**: the enclosing loop. Closing it around the marks casts. The ring is not matched. **Ring size = power + reach.**

## 4. Recognition pipeline

See [ADR-0001](./docs/adr/0001-glyph-recognition.md).

1. As marks are drawn, classify each with the ported point-cloud stroke-template recognizer (rotation-invariant; see [ADR-0001](./docs/adr/0001-glyph-recognition.md)); recognized sigils/signs **glow** (live feedback, not a template).
2. On ring closure (see casting): **segment** enclosed marks - centremost = sigil, rest = signs.
3. Classify the sigil against the sigil library; classify each sign against the sign library.
4. Measure each sign's angular position around the sigil = direction.
5. Combine sigil + signs + direction + ring size into the resolved spell.

## 5. Casting & misfire

See [ADR-0003](./docs/adr/0003-enclose-to-cast.md).

- **Enclose-to-cast:** a closed loop around >= 1 mark, over a minimum area, fires. No cast button.
- **Recall from memory:** no live trace on the floor. The player may open the **spellbook** to look a glyph up *between* attempts, then close it and draw.
- **Misfire** (marks don't resolve to a known glyph): fizzle - the ring clears and refunds its ink, the inner marks stay for tweaking.

## 6. Effect & targeting

- A spell acts **at the ring** on solid ground and **reaches onto** adjacent non-drawable terrain: ice grows from the shore across water; a platform projects over a pit.
- **Projectile/flow spells** (fireball, gust) launch **from the ring along the Direction sign's angle**.
- **No Direction sign** -> default to a centred/radial effect at the ring (e.g. a light burst, freeze radiating around the ring). A projectile with no direction uses the brush/aim or does not fire. *(Assumed default - revisit.)*
- **Reach distance** scales with **ring size** (= power + reach).

## 7. Ink economy

See [ADR-0002](./docs/adr/0002-ink-conserved-buffer.md).

- Ink is a **limited-capacity, conserved buffer**, bound in wet marks, **refunded on cast or erase**.
- Caps **max glyph size** and **how much can be pre-staged**, not cast frequency.
- **Capacity is upgradable** - an ink-gated progression axis (wide gaps may need more ink than currently held).

## 8. Progression & learning

- Learn glyphs by finding **inscriptions** in the world (murals, carvings, scrolls) -> copied into the **spellbook**.
- **Sigils** are the primary discoverable upgrades. A **base set of signs** is known from the start. **Some advanced signs** are also discovered.
- Gate types layer: a gate may require a new sigil, a new sign, or more ink capacity.

## 9. Vocabulary (ported from wha-spell-simulator)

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

## 10. Combat

- **Prototype:** enemies are simple targets - they deal and take damage and ignore your ink. Drawing is your weapon-delivery system (offensive glyphs, mainly Fire/Wind).
- **Future direction:** *enemies threaten the drawing* - they smudge/disrupt wet marks or interrupt a glyph in progress, turning combat into "defend your drawing." Tense and unique; deferred to keep the first prototype small.

## 11. Assumed defaults (confirm / revisit)

- Movement = WASD, top-down follow-camera.
- **No separate "neatness" quality** dimension - recognition is accept-above-threshold; ring size already drives potency. Canon's neatness = duration is deferred.
- No-Direction-sign behaviour as in section 6.

## 12. Roadmap / parked ideas

- **Light** sigil (reveal hidden paths, illuminate dark rooms, blind enemies).
- **Orientation fidelity**: read sign **tilt** (= spin/rotation, less reach) and **mirror** (= inverted effect) - needs an orientation-sensitive recognition pass.
- **Enemies threaten the drawing** (section 10).
- **Neatness = duration** (canon quality rule).
- **Linking** (canon): connect two glyphs with a line to combine/amplify effects.
- **Pre-arming** (canon): leave a gap in a ring, close it later to trigger on demand.

## 13. Suggested first milestone

A single room that proves the core loop end-to-end: draw on a drawable floor, see marks **glow** as recognized, **enclose-to-cast** a Fire glyph at a vine wall to burn it, then a Water + Freeze glyph aimed across a strip of water to make an ice bridge and cross - all bounded by an **ink** meter that refunds on cast/erase. Build it with the real assets (§14): the Dungeon tileset for floors/walls/water (per-tile drawability), the character sprite as the witch, and FX clips for the glow, cast discharge, burn, and ice. No enemies required for the first pass.

## 14. Assets

Three imported pixel-art packs under `assets/` provide the prototype's visuals (top-down dungeon style; generic, not WHA-styled - functional placeholders, fine for a prototype).

**2D Pixel Dungeon Asset Pack** (183 png)
- `character and tileset/Dungeon_Tileset.png` - level tiles: floors, walls, water, pits. Load with `Assets` and render the level as a grid of tile `Sprite`s (or `@pixi/tilemap`). **Drawability is a per-tile property** held in a parallel grid (e.g. a `Uint8Array` keyed by tile index): most floor tiles drawable, water/pit tiles not; the brush queries that grid at its position to allow or deny inking.
- `character and tileset/Dungeon_Character.png` (+ `_2`) - the witch (player), driven by an `AnimatedSprite`.
- `interface/` - directional `arrow_1..4` (candidate art for the **Direction sign** and/or its UI tell) and square button frames (spellbook / HUD).
- `items and trap_animation/` - environmental hazards and pickups (e.g. an ink-capacity upgrade).
- `Character_animation/` - extra monster idle animations.

**Enemy_Animations_Set** (16 png) - skeleton1, skeleton2, vampire, each with idle / movement / attack / take_damage / death. Feeds the secondary combat targets (§10). Source: `enemies.aseprite`.

**Effect and FX** (180 png) - VFX frame sequences in `Part 1` .. `Part 15` (numbered frames, ~4-frame runs), each driving an `AnimatedSprite`. For spell and feedback effects: the recognized-mark glow, the ring-closure cast discharge, and fire / freeze / gust impacts and ice formation. Specific clips to be identified by eye when wiring each effect. These asset-driven effects placed in the world **replace** the simulator's abstract interpretive canvas animations: Eyebrush's renderer reads `SpellIR` and plays the matching clips.

## 15. Waves mode: maze defense

A combat-forward **gamemode** distinct from the metroidvania core (§1), built on the same drawing/recognition pipeline. Decision and rationale: [ADR-0005](./docs/adr/0005-waves-maze-defense.md); vocabulary (rift / gate / leak / trap / barricade / wave): [CONTEXT.md](./CONTEXT.md). The model is *Orcs Must Die*: pre-funnel a horde through a kill-corridor and grind it down before it breaches the thing you defend.

**The loop.** Enemies pour from scattered **gates** (spawn portals, up to six, more per wave) and path to a single fixed **rift**. Each enemy that reaches the rift is a **leak** that drains rift **integrity** by one; the run ends at zero integrity. Between waves is a free **build phase**: lay traps and barricades with no time pressure. **Casting summons** the next wave (no timer - the existing `Brush.onCast` seam); the wave is **cleared** when every enemy is dead, which drops capacity orbs at the gate positions. Then build more and summon again.

**Rift.** A fixed walkable tile with an integrity counter (HUD-visible). It is the flow-field target (replacing the witch at `world.worldX/worldY`). It renders as a large `LayeredLight` that dims with integrity and goes dark on defeat - the loss is the rift going out.

**Witch.** A fragile active fighter, *not* the lose condition. On death she is benched and **respawns** after a delay (drawing disabled while down), so a death costs defense time, not the run.

**Traps (sealed glyphs, persistent).** A sealed cluster does not fade after firing; it becomes an armed **trap** anchored at its world position, re-firing on a cadence at enemies in local range until erased. Its ink stays **bound** while active (the waves exception to the ink rule, [ADR-0002](./docs/adr/0002-ink-conserved-buffer.md) amendment); erasing reclaims it. The element/sign vocabulary (§9) drives the trap's behavior; combos come from **placement adjacency** (slow then burn, knockback into a hazard), not wiring.

**Barricades (un-sealed strokes, persistent).** An un-sealed stroke marks the tiles under it non-walkable; the flow field recomputes around it so the player **carves the maze**. Barricades bind ink like traps and are erasable. Constraint: never fully seal the rift off - reject any barricade that removes the last path from a live gate to the rift.

**Economy.** Capacity (`START_MANA` 30, `+UPGRADE_MANA` 10 per wave-clear orb) caps the size of the **standing network** - trap ink plus barricade ink held at once - and grows wave over wave. An optional small per-kill mana trickle (to fund mid-wave reactions) is a tuning knob, not a commitment.

**Build order (tracer-bullet slices).**

1. **Win/lose frame** - rift entity + integrity counter, retarget the flow field from the witch to the rift, despawn-and-decrement on leak, witch respawn replacing the `player.dead` lose check, HUD readout. Playable on its own with traps still transient.
2. **Standing traps** - the `Brush.ts` change: sealed group becomes a persistent, re-firing trap instead of a fading barrage; ink stays bound (stop refunding on cast); erase reclaims; an active-trap registry on the `castHandler` seam.
3. **Barricades / maze** - un-sealed stroke blocks tiles, flow field reroutes, reject path-sealing walls; settle the wall-vs-spell draw UX here.
4. **Feel & economy** - per-kill trickle, trap combos, rift-light dimming, enemy telegraphs, balance pass.

**Tunable constants (decided in-slice, not blockers):** rift integrity count, respawn delay, trap range and cadence, barricade ink cost, gate-to-rift placement rules.

**Deferred: wiring (Linking).** Connecting traps to chain or amplify them is the canon **Linking** idea (§12) - added only once leak + standing traps + barricades prove fun, so it is a strategy layer on a working loop, not the core mechanic.
