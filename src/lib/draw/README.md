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
and cast (the "wrap-to-cast" model). A closed stroke that *encloses* one or more
others is a wrap (the compiler's "ring"); the shapes it contains are the
**sigil** (element) plus any **signs** (modifiers).

A wrap seals **only what it encloses** - shapes outside it are left for another
wrap or stay pending - so several independent seals can sit on the grid at once
and each fires as its own spell. `analyzeComposition` reports the first seal (for
the live preview and its overlap warnings); `findSealedGroups` returns every
clean, disjoint seal, which is how the brush fires concurrent barrages. Within a
single seal, shapes may not overlap each other or touch the wrap.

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

- **types.ts** - the domain types that flow through the pipeline (`GlyphAST`,
  `SpellIR`, `Dictionary`, `SigilEntry`/`SignEntry`, `Element`, `GridNode`,
  `Trace`, ...). The single source of truth; the game layer imports these.
- **grid/** - `lattice.ts`: infinite-grid snapping (`snapTrace` -> `{c,r}[]`),
  pixel<->node helpers, `gridBounds`.
- **parser/** - `shapeNormalizer.ts` (collapse to corners, translate + GCD-divide
  -> scale-invariant `normalizedEdgeSet`), `patternRecognizer.ts` (`matchShape`:
  exact edge-set match), `composition.ts` (`analyzeComposition`: the first seal +
  overlap reporting; `findSealedGroups`: every clean seal at once),
  `patternClassifier.ts` (`classifyPattern`: synthesize the GlyphAST per seal),
  `glyphWarnings.ts` (warning strings).
- **compiler/** - `spellBuilder.ts` + `semanticRules.ts` + `spellDirection.ts` +
  `spellQuality.ts` -> `SpellIR` (validity, active/prepared, element,
  manifestations, direction, force/spread/focus/range/duration, quality, effectScale).
- **dictionary/** - `sigils.json`, `signs.json` (each a `nodePattern` corner
  polygon + `semantic`), `dictionaryLoader` (browser `fetch`; tests read the JSON
  via `fs`).
- **config.ts** - `grid` (spacing, snap radius, power reference), `compiler`
  (confidence/instability), `renderer.effectSize` (size -> power).

The PixiJS side (`src/lib/game/Brush.ts`) renders the grid, snaps pointer input
to nodes, accumulates shapes, and after each stroke runs `findSealedGroups` +
`classifyPattern` + `compileSpell` - firing one concurrent barrage per sealed
group and consuming just those strokes, so unwrapped shapes stay pending.

## Vocabulary

**Sigils (5):** `fire` △, `water` ▽, `wind-directs-air` (N/zigzag), `earth`
(square), `light` (diamond). Each sets an element + semantic deltas.
**Signs (18):** 8 direction signs - the cardinal chevrons `aim-n` ^, `aim-e` >,
`aim-s` v, `aim-w` < and the diagonal corner-brackets `aim-ne`/`aim-nw`/`aim-se`/
`aim-sw` - each `manifestation: "projectile"` with `directionMode: "position"` and a
fixed `directionAngleDeg` that aims the spell (the aim is intrinsic to the shape's
orientation, since recognition isn't rotation-invariant). Fire + a direction sign =
a fireball flying that way.

The other 10 are pure modifiers (`directionMode: "none"`): the speed pair
`hasten`/`slow` (each multiplies the barrage interval via `castIntervalScale`,
stacking), and 5 behavior signs whose numeric knobs under `semantic.mods` are
summed key-wise into `ir.mods` - `split` (M; extra fanned bolts), `pierce` (T;
bolts punch through), `echo` (staircase; the unit replays), `seek` (hook; bolts
home onto the nearest enemy), `orbit` (plus; units become motes circling the
caster), plus `origin-wrap` and `origin-player` (additional spell origins; they
do not replace the default sigil origin and duplicate origin signs do not stack
at runtime), and `wrap-burst` (resolves wrap-node cast work one node per frame
while visible wrap progress and cleanup timing stay normal; it does not choose
an origin). A new sign authored in the editor with a fresh `mods` key reaches
the game's effect behaviors (src/lib/game/spellBehaviors.ts) without compiler
changes. Signs stack onto any sigil; sigils never combine with each other.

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
composition (wrap/overlap/multiple-sigils, plus multi-seal `findSealedGroups`),
and the compiler. The live app casts by drawing a sigil and wrapping it - and
fires multiple spells at once by wrapping several clusters.
