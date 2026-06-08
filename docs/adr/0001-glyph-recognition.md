# Glyph recognition by structural segmentation + per-component $P

We recognize a cast glyph by **segmenting** the ring-enclosed marks into a central sigil (the mark nearest the ring's centre) and the surrounding signs, **classifying each component** with a rotation-invariant **$P** point-cloud recognizer, and reading each sign's **angular position** around the sigil as its direction. Recognition runs **live/incrementally** as marks are drawn, so a recognized sigil or sign glows before the ring is closed.

We chose this over **raster texture comparison** (the initial instinct - render the drawing to a texture and compare images) and over **holistic whole-glyph point-cloud matching**, because modular composition (any sigil with any signs) requires reading the components *separately*, which a single holistic match cannot do.

## Considered options

- **Raster texture compare** - finicky about scale/rotation/position, fuzzy accept/reject, no natural way to read composition. Rejected.
- **Holistic $P (whole enclosed drawing as one cloud)** - simplest and robust, but treats the glyph as one blob; cannot separate sigil from signs, so no real composition. Rejected once composition was chosen.
- **Structural segmentation + per-component $P (chosen)** - reads the sigil and each sign independently; composes cleanly with an angular-position calc for direction.
- **Full structural with orientation** - also read each sign's tilt and mirror (canon: tilt = spin, flip = inverted effect). Deferred; see consequences.

## Consequences

- More failure modes than holistic matching (mis-segmentation, misclassified small signs), so the prototype vocabulary stays **lean and visually distinct**.
- $P is **rotation-invariant by design**, so tilt and mirror are invisible to it. The prototype therefore reads **position only** (which sign + where it sits = direction). Canon's tilt=spin and flip=invert are out of scope until an orientation-sensitive pass is added.
- Live recognition + glow gives the player confidence before committing the ring, which makes the recall-from-memory loop forgiving without a live template (see [the casting model in CONTEXT.md](../../CONTEXT.md)).

## Amendment (2026-06-08): adopt the wha-spell-simulator recognizer

We no longer hand-roll the recognizer. We **port** the one from [wha-spell-simulator](https://github.com/ytnrvdf/wha-spell-simulator), which is the *same family* as the **$P** we specced: normalized **point-cloud stroke templates** compared by nearest-point distance, **rotation-to-match** (with a per-symbol `recognitionRotationInvariant` flag), and **layer-aware** placement (center / middle / outer). It keeps exactly the structure this ADR chose - segment the ring-enclosed marks into a central `primarySigil` plus surrounding `signs`, classify each component independently, and read each sign's **angular position** as its direction.

Why the change: it already runs, ships a JSON dictionary (`sigils.json` / `signs.json`) and a documented `GlyphAST` -> `SpellIR` contract, and has a Node test suite. Porting it is less code and less risk than re-deriving $P, and the decision above is unchanged - this is the concrete implementation of it. The recognizer lives in `src/lib/draw` (engine-agnostic, no PixiJS/Svelte); see [docs/architecture.md](../architecture.md) and [src/lib/draw/README.md](../../src/lib/draw/README.md) for the port status and checklist. The position-only / rotation-invariant scope of the prototype (no tilt or mirror) still holds.
