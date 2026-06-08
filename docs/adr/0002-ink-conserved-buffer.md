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
