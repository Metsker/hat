# draw - the recognition core

Eyebrush's drawing brain. The **compiler** (glyph -> spell) is ported from
[ytnrvdf/wha-spell-simulator](https://github.com/ytnrvdf/wha-spell-simulator);
the **recognition front-end** was rewritten from freehand stroke-matching to a
deterministic **node-graph (pattern-lock)** model. It is **engine-agnostic**: no
PixiJS, no Svelte, no DOM. It runs unchanged under `node --test`, which is the
fast way to develop and debug recognition without a browser.

## How casting works

A persistent grid of dots sits on the floor. The player drags across nodes to
trace **shapes**, then draws a closed **wrap** of any shape around them to seal
and cast (the "wrap-to-cast" model). Whichever closed stroke *encloses* the
others is the wrap (the compiler's "ring"); the inner shapes are the **sigil**
(element) plus any **signs** (modifiers). Shapes may not overlap.

Recognition is **scale-invariant**: a shape drawn small or large is the same
spell - the size only sets the power.

## Pipeline

```
node paths (one per drawn shape)
  -> classifyPattern({ traces, anchor, spacing, dictionary, config })   [parser]
       -> GlyphAST { ring, primarySigil, signs, ... }
  -> compileSpell({ glyphAST, config })                                 [compiler]
       -> SpellIR
```

- **grid/** - `lattice.js`: infinite-grid snapping (`snapTrace` -> `{c,r}[]`),
  pixel<->node helpers, `gridBounds`.
- **parser/** - `shapeNormalizer.js` (collapse to corners, translate + GCD-divide
  -> scale-invariant `normalizedEdgeSet`), `patternRecognizer.js` (`matchShape`:
  exact edge-set match), `composition.js` (`analyzeComposition`: find the wrap,
  enforce no-overlap), `patternClassifier.js` (`classifyPattern`: synthesize the
  GlyphAST), `glyphWarnings.js` (warning strings).
- **compiler/** - `spellBuilder.js` + `semanticRules.js` + `spellDirection.js` +
  `spellQuality.js` -> `SpellIR` (validity, active/prepared, element,
  manifestations, direction, force/spread/focus/range/duration, quality, effectScale).
- **dictionary/** - `sigils.json`, `signs.json` (each a `nodePattern` corner
  polygon + `semantic`), `dictionaryLoader` (browser `fetch`; tests read the JSON
  via `fs`).
- **config.js** - `grid` (spacing, snap radius, power reference), `compiler`
  (confidence/instability), `renderer.effectSize` (size -> power).

The PixiJS side (`src/lib/game/Brush.js`) renders the grid, snaps pointer input
to nodes, accumulates shapes, and runs `classifyPattern` + `compileSpell` after
each stroke - firing a cast pulse when a wrap seals a valid glyph.

## Vocabulary

**Sigils (5):** `fire` △, `water` ▽, `wind-directs-air` (N/zigzag), `earth`
(square), `light` (diamond). Each sets an element + semantic deltas.
**Signs (9):** 8 direction signs - the cardinal chevrons `aim-n` ^, `aim-e` >,
`aim-s` v, `aim-w` < and the diagonal corner-brackets `aim-ne`/`aim-nw`/`aim-se`/
`aim-sw` - each `manifestation: "projectile"` with `directionMode: "position"` and a
fixed `directionAngleDeg` that aims the spell (the aim is intrinsic to the shape's
orientation, since recognition isn't rotation-invariant). Plus `levitation` (a
position-independent `directionMode: "none"` modifier). Fire + a direction sign =
a fireball flying that way.

Each `nodePattern` is a minimal corner polygon in grid coordinates `[[c,r], ...]`.
The sigil and sign edge sets are mutually distinct under `normalizedEdgeSet`; a
2-edge sign that is a subset of a 3-edge sigil never matches the sigil because the
recognizer only forgives a *stray extra* edge, never a *missing* one.

## Adding a glyph

Author a minimal-integer corner polygon (single-stroke; closed loops or open
polylines both fine), already in lowest terms (coordinate GCD 1). Verify it is
pairwise >= 2 edges from every existing glyph under `normalizedEdgeSet`, then add
it to `sigils.json`/`signs.json` with its `semantic`. The Spellbook preview and a
`node --test` fixture pick it up automatically.

## Status

`npm test` (`node --test tests`) covers recognition, scale-invariance,
composition (wrap/overlap/multiple-sigils), and the compiler. The live app casts
by drawing a sigil and wrapping it.
