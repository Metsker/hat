# Eyebrush

Eyebrush is a 2D top-down, knowledge-gated metroidvania (PixiJS v8 + Svelte) inspired by Witch Hat Atelier. The player progresses by *learning* magic glyphs and drawing them on the floor - with a brush leashed near the character - to cast spells that open the map (levitate over pits, freeze water, burn obstacles, light dark rooms). The upgrades are knowledge, not items: sigils (elements) are the primary discoverable upgrades, a base set of signs is known from the start, and certain advanced signs are *also* discovered as inscriptions. Progression is gated by what the player knows and can correctly draw. Traversal and environmental puzzles are the core; light real-time combat is secondary.

## Language

**Glyph**:
The drawn figure the player inscribes on the floor - an enclosing ring plus the marks inside it. The glyph is the *input*; the spell is its *effect*.
_Avoid_: seal, rune, drawing, pattern

**Spell**:
The magical effect a completed glyph produces. A glyph is recognised and, if it matches a known glyph, casts its spell.
_Avoid_: ability, power

**Sigil**:
The single central mark of a glyph - the element that determines the spell's nature (e.g. fire, wind, light). One per glyph, in the centre.
_Avoid_: element, symbol, rune

**Sign**:
A modifier mark arranged *around* the central sigil; it shapes how the spell manifests. A sign is read both by its shape (which modifier it is) and by its angular position around the sigil (which sets the spell's direction). A glyph may have several signs.
_Avoid_: sigil (the surrounding marks are Signs, not sigils), keystone, modifier, tag

**Ring**:
The enclosing loop the player draws with the brush around a glyph's inner marks. Closing the ring around the marks is the commit action: it triggers evaluation of the *enclosed marks only* - the ring itself is not matched. The ring's size scales the resulting spell's power *and* reach (how far its effect extends from the ring along the Direction sign).
_Avoid_: circle, loop, enclosure

**Mark**:
A single drawn element of a glyph's interior - a sigil or a sign. Marks are ink, laid by the brush; they persist on the floor until enclosed (cast) or erased. A mark's meaning comes from its shape and position. The recognizer matches the marks enclosed by a ring against the known glyphs, and a recognized mark **glows** as live feedback.
_Avoid_: stroke, line, shape

**Brush**:
The drawing cursor, leashed within a short range around the character (it hard-clamps at the leash edge). Holding LMB inks; holding RMB erases. The character moves independently and may move while drawing, repositioning the brush's reach - so larger glyphs are drawn by relocating.
_Avoid_: cursor, pen, stylus, pointer

**Ink**:
The drawing resource, drawn from a limited capacity. Ink is not permanently consumed - it is bound in the wet marks on the floor and refunded when a glyph is cast or erased. Capacity therefore caps the largest glyph drawable at once and how much can be pre-staged, not how often the player casts. Capacity can be raised by upgrades found later, making ink its own progression gate (a wide gap may need more ink than you currently hold).
_Avoid_: mana, energy, magic

**Spellbook**:
The player's collection of learned glyphs. It can be opened to look a glyph up, but stays closed during casting - there is no live trace on the floor. Adding a glyph to the spellbook is the game's metroidvania "upgrade" moment.
_Avoid_: grimoire, codex, journal

**Gate**:
Something that blocks progress until the right spell is cast at it (a pit needing levitation, water needing freezing). The lock is *knowledge*: a gate opens once the player has learned and can correctly draw the required glyph.
_Avoid_: barrier, lock, obstacle

**Inscription**:
A glyph drawn into the environment - a wall mural, a carving, a scroll - that the player copies into the spellbook to learn it. The in-world source of knowledge.
_Avoid_: mural, scroll, tablet, rune

**Drawable surface**:
Floor the brush can ink. Most surfaces are drawable; water, pits, and the like are not - so a glyph must be drawn on solid ground *near* such a target, and its effect reaches onto it (ice extends from the shore across the water; a platform projects over a pit). Non-drawable terrain is both the obstacle and the reason placement matters.
_Avoid_: terrain, ground, canvas, tile

## Casting model

The player casts by **recall from memory**: no live template is traced on the floor while drawing. The player may consult the spellbook *between* attempts, then close it and draw the glyph; the game classifies the drawn glyph into a known one or rejects it. Player knowledge - not character stats - is the gate.

## Waves mode language

The **waves** gamemode is a maze tower-defense ([ADR-0005](./docs/adr/0005-waves-maze-defense.md)) layered on the same drawing core. It reuses the glyph/spell/ink vocabulary above but adds its own combat terms. Note the **Gate** collision: in the metroidvania core a Gate is a knowledge lock; in waves it is an enemy spawn portal. The two never appear in the same mode.

**Rift**:
The single fixed point the player defends. Enemies path toward it; each one that reaches it drains its **integrity** by one, and the run ends when integrity hits zero. Renders as a large light that dims as integrity falls and goes dark on defeat.
_Avoid_: core, base, crystal, nexus, objective

**Gate** (waves):
An enemy **spawn portal** - a tile that emits the wave's enemies, scattered across the map and capped in number per wave. Distinct from the metroidvania Gate (a knowledge lock); in waves "gate" always means a spawn portal.
_Avoid_: portal (in prose), spawner, door, rift

**Leak**:
An enemy reaching the rift - the unit of damage against the player. You do not lose hit points; you lose **rift integrity** one leak at a time.
_Avoid_: breach, escape, hit

**Trap**:
A **sealed glyph that stays armed** where it was drawn, firing on a cadence at enemies in its local range until erased. The persistent, placed form of a cast - its ink stays bound for as long as it is active (see [ADR-0005](./docs/adr/0005-waves-maze-defense.md), amending the ink rule for this mode).
_Avoid_: turret, tower, rune, glyph (a Trap is a *cast, placed* glyph)

**Barricade**:
An **un-sealed stroke** that marks the tiles under it non-walkable, rerouting the enemy flow field so the player carves the kill-corridor. The wall-building half of the drawing verb. May never fully seal the rift off - at least one path from a live gate must remain.
_Avoid_: wall (in prose where it could mean tilemap walls), fence, block

**Wave**:
One escalating batch of enemies. The player **summons** the next wave by casting (no timer); the wave is **cleared** when all its enemies are dead, dropping capacity orbs at the gates. Between waves is a free **build phase** for laying traps and barricades.
_Avoid_: round, level, stage
