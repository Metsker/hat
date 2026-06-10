# Enclose-to-cast: no cast button, the ring is the commit gesture

There is **no dedicated cast input**. A spell fires when the player draws a **closed loop** (the ring) that **encloses at least one mark** and **exceeds a minimum area**. The ring is the commit gesture and is **not itself matched** by the recognizer - only the marks it encloses are. This keeps the entire control scheme to two buttons (LMB draw, RMB erase) and makes the pitch - "draw shapes, then wrap them into a circle to cast" - literal.

## Considered options

- **Dedicated ring input / cast key** - zero ambiguity and lets inner marks be any shape, but adds an input and a separate beat.
- **Enclosure heuristic (chosen)** - pure two-button; any qualifying loop around marks casts.
- **Cast key auto-encloses** - simplest, but loses the physical act of running the loop and its spatial cost.

## Consequences

- A sigil may **not** be a closed loop that encloses another mark, or it would self-trigger. Inner marks stay "open" shapes; a standalone small circle in empty space is fine (it encloses nothing at closure time).
- **Premature/accidental closure** is mitigated by the min-area + at-least-one-mark rule and a forming-loop preview. Normal walking lays no ink (ink only flows while LMB is held), so stray casts during navigation are impossible.
- Closing a loop around marks that do not resolve to a known glyph **fizzles**: the ring clears and refunds its ink, the inner marks remain for tweaking (see [ADR-0002](./0002-ink-conserved-buffer.md)).

## Amendment (2026-06-08): map onto the ported compiler's ring completeness

The ported [wha-spell-simulator](https://github.com/ytnrvdf/wha-spell-simulator) compiler models the ring with a `completeness` score and emits two states - `prepared` (incomplete ring) and `active` (complete ring). Eyebrush binds them to this ADR cleanly:

- **Forming / incomplete ring -> `prepared`** = the live preview. Marks still **glow** (ADR-0001) and the compiler reports what *would* fire, but nothing casts. This is also where canon's parked **pre-arming** idea (leave a gap, close later) naturally lives.
- **Closed ring -> `active`** = the cast commit this ADR describes: the loop encloses >= 1 mark over the minimum area, so the spell fires.

So the simulator's "recognize even with an incomplete ring" becomes our forming-loop preview, and `SpellIR.active` is the single signal the game watches to fire a spell. Nothing fires until completeness crosses the close threshold *and* the min-area + at-least-one-enclosed-mark rules pass.

## Amendment (2026-06-10): a wrap seals only what it encloses (multiple spells)

The original implementation over-read this ADR: it required the wrap to enclose *every* pending mark, so two clusters wrapped side by side cast nothing - neither wrap contained the other cluster. That contradicts the rule as written ("encloses **at least one** mark"). The model is now per-seal:

- A wrap fires **only the marks inside it**; marks outside belong to another wrap or stay pending. Closing one wrap consumes just that seal's strokes and leaves any other clusters alone, so you can build several spells and fire each as you close its loop.
- Several seals coexist as **concurrent barrages** (already supported once each fired) - `Brush.recompute` calls `findSealedGroups` and fires one barrage per clean, disjoint seal.
- The no-overlap rule is now **per seal**: marks may not touch their wrap or each other *within* a seal; marks in different seals are independent. An overlapping wrap still fizzles and keeps its marks pending for tweaking (ADR-0002), without blocking a clean wrap elsewhere.
