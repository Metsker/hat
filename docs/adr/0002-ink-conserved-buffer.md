# Ink is a conserved, refundable buffer - not consumed mana

Ink is a **limited-capacity buffer**. Drawing binds ink into the wet marks on the floor; **casting or erasing a glyph refunds that ink** in full. Ink is therefore never permanently consumed - capacity caps the **largest glyph drawable at once** and **how much can be pre-staged**, but *not* how often the player casts. Capacity is **upgradable**, making ink its own progression gate.

This is a deliberate deviation from the obvious "spend mana per cast" model, and a future reader will expect casting to *drain* a resource - here it *returns* it. The cost of a spell is the time and floor space to draw it, not the ink.

## Considered options

- **No resource** - cost is only time/space/skill. Simple, but loses the ink-capacity progression axis and a lever for combat tension.
- **Consumed-per-cast mana / cooldown** - conventional and easy to balance, but less thematic (ink is a physical material in the fiction) and throttles cast frequency rather than glyph ambition.
- **Conserved refundable buffer (chosen)** - bounds concurrent drawing, keeps mistakes cheap (erase refunds), and turns capacity into a metroidvania upgrade.

## Consequences

- Combat is throttled by **draw time**, not by ink - a big offensive glyph is "expensive" because it is slow and large, not because it drains a meter.
- A wide gap can be **ink-gated**: it needs a longer ice bridge / bigger ring than current capacity allows, so the player must find a capacity upgrade. Knowledge gates and ink gates layer together.
- Abandoned/failed marks tie up ink until reclaimed; erase refunds, so clearing the floor to free capacity is painless.

## Amendment (2026-06-13): waves-mode traps and barricades hold their ink

The "casting refunds ink" rule is the **metroidvania** rule, where a spell is a transient effect. The **waves** gamemode ([ADR-0005](./0005-waves-maze-defense.md)) instead casts **standing structures** - a sealed glyph becomes an armed **trap** and an un-sealed stroke becomes a **barricade** - that persist on the floor until removed. There, casting does **not** refund: the ink stays **bound** for as long as the trap or wall is active, and only **erasing** it reclaims the ink. The conserved-buffer model is intact (ink is still bound-then-refunded, never spent), but in waves the binding outlives the cast, so capacity caps the size of the **standing network** rather than the largest single glyph. Survivors and playground run with infinite ink and are unaffected; this exception is waves-only.
