# Eyebrush

Eyebrush is a 2D top-down, knowledge-gated metroidvania (PixiJS v8 + Svelte) inspired by Witch Hat Atelier. The player progresses by *learning* magic glyphs and drawing them on the floor - with a brush leashed near the character - to cast spells that open the map (levitate over pits, freeze water, burn obstacles, light dark rooms). The upgrades are knowledge, not items: sigils (elements) are the primary discoverable upgrades, a base set of signs is known from the start, and certain advanced signs are *also* discovered as inscriptions. Progression is gated by what the player knows and can correctly draw. Traversal and environmental puzzles are the core; light real-time combat is secondary.

## Language

**Glyph**:
The drawn figure the player inscribes on the floor - an enclosing ring plus the marks inside it. The glyph is the *input*; the spell is its *effect*.
_Avoid_: seal, rune, drawing, pattern

**Spell**:
The magical effect a completed glyph produces. A glyph is recognised and, if it matches a known glyph, casts its spell.
_Avoid_: ability, power

**Tower**:
A destructible magical construct created by a spell and anchored at the sigil's centre. Enemies can target and destroy towers; towers also expire naturally or can be erased with the brush, refunding their bound ink in each case. Sun and Moon towers block enemies and the player, while Void towers do not.
_Avoid_: turret, minion, focus

**Sigil**:
The single central mark of a glyph - the element-bearing mark that determines the spell's nature (Sun, Moon, or Void). One per glyph, in the centre.
_Avoid_: element, symbol, rune

**Element**:
One of the three celestial spell natures: Sun, Moon, or Void. Elements form a cycle of advantage: Sun overcomes Void, Void overcomes Moon, and Moon overcomes Sun.
_Avoid_: school, damage type

**Blessing**:
An enemy's aligned element. In the elemental cycle, attacks are strong against the element they overcome, weak against the element that overcomes them, and neutral against the same element.
_Avoid_: affinity, type, aura

**Sign**:
A modifier mark arranged *around* the central sigil; it shapes how the spell manifests. A sign is read both by its shape (which modifier it is) and by its angular position around the sigil; Direction signs fix the tower's emission direction. A glyph may have several signs.
_Avoid_: sigil (the surrounding marks are Signs, not sigils), keystone, modifier, tag

**Ring**:
The enclosing loop the player draws with the brush around a glyph's inner marks. Closing the ring around the marks is the commit action: it triggers evaluation of the *enclosed marks only* - the ring itself is not matched. The ring's size scales the resulting tower's power, reach, durability, and lifetime.
_Avoid_: circle, loop, enclosure

**Mark**:
A single drawn element of a glyph's interior - a sigil or a sign. Marks are ink, laid by the brush; they persist on the floor until enclosed (cast) or erased. A mark's meaning comes from its shape and position. The recognizer matches the marks enclosed by a ring against the known glyphs, and a recognized mark **glows** as live feedback.
_Avoid_: stroke, line, shape

**Brush**:
The drawing cursor, leashed within a short range around the character (it hard-clamps at the leash edge). Holding LMB inks; holding RMB erases. The character moves independently and may move while drawing, repositioning the brush's reach - so larger glyphs are drawn by relocating.
_Avoid_: cursor, pen, stylus, pointer

**Ink**:
The drawing resource, drawn from a limited capacity. Ink is not permanently consumed - it is bound in wet marks on the floor, then remains bound in any tower created by the glyph until that tower is destroyed or expires. Capacity therefore caps the largest glyph drawable at once, how much can be pre-staged, and how many active towers the player can sustain.
_Avoid_: mana, energy, magic

**Spellbook**:
The player's collection of learned glyphs. It can be opened to look a glyph up, but stays closed during casting - there is no live trace on the floor. Adding a glyph to the spellbook is the game's metroidvania "upgrade" moment.
_Avoid_: grimoire, codex, journal

**Gate**:
Something that blocks progress until the right spell is cast at it (a pit needing levitation, water needing freezing). The lock is *knowledge*: a gate opens once the player has learned and can correctly draw the required glyph.
_Avoid_: barrier, lock, obstacle, spawn gate

**Spawn Gate**:
A combat portal that releases enemies into a room. Each spawn gate has an element, and enemies emerging from it inherit that element as their blessing.
_Avoid_: gate, spawner, portal

**Inscription**:
A glyph drawn into the environment - a wall mural, a carving, a scroll - that the player copies into the spellbook to learn it. The in-world source of knowledge.
_Avoid_: mural, scroll, tablet, rune

**Drawable surface**:
Floor the brush can ink. Most surfaces are drawable; water, pits, and the like are not - so a glyph must be drawn on solid ground *near* such a target, and its effect reaches onto it (ice extends from the shore across the water; a platform projects over a pit). Non-drawable terrain is both the obstacle and the reason placement matters.
_Avoid_: terrain, ground, canvas, tile

## Casting model

The player casts by **recall from memory**: no live template is traced on the floor while drawing. The player may consult the spellbook *between* attempts, then close it and draw the glyph; the game classifies the drawn glyph into a known one or rejects it. Player knowledge - not character stats - is the gate.
