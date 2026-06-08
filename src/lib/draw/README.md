# draw - the recognition core (ported from wha-spell-simulator)

This folder is Eyebrush's drawing brain, **ported verbatim** from
[ytnrvdf/wha-spell-simulator](https://github.com/ytnrvdf/wha-spell-simulator)
(input + parser + compiler + dictionary + config). It is **engine-agnostic**:
no PixiJS, no Svelte, no DOM. It runs unchanged under `node --test`, which is
the fast way to develop and debug recognition without a browser.

## Pipeline

```
strokes
  -> classifyDrawing({ strokes, previousRing, dictionary, config })   [parser]
       -> { glyphAST, ring, candidates, recognitions, ... }
  -> compileSpell({ glyphAST, config })                               [compiler]
       -> SpellIR
```

- **input/** - `strokeStore` (id'd strokes), `pointerNormalizer`, `drawingCapture`
  (DOM capture; superseded in-app by `game/Brush.js`, which feeds Pixi pointer
  input into the same store).
- **parser/** - ring detection (`ringDetector`, `topologicalFloodFill`),
  layer/coordinate mapping, stroke grouping, and recognition
  (`templateMatcher`, `symbolRecognizer`, `signRotation`) -> `GlyphAST`.
- **compiler/** - `spellBuilder` + `semanticRules` + `spellDirection` +
  `spellQuality` -> `SpellIR` (validity, active/prepared, element,
  manifestations, direction, force/spread/focus/range/duration, quality).
- **dictionary/** - `sigils.json`, `signs.json`, `sample-spells.json`,
  `dictionaryLoader` (browser `fetch`; tests read the JSON via `fs`).
- **config.js** - thresholds (ring min radius, layer bands, confidence floors,
  effect scaling), injected into both parser and compiler.

The PixiJS side (`src/lib/game/Brush.js`) calls `classifyDrawing` + `compileSpell`
on each completed stroke and fires a cast pulse when `SpellIR.active` turns true.
The renderer that turns `SpellIR` into world effects is Eyebrush's own
(asset-driven FX), **not** the simulator's abstract canvas animations.

## Vocabulary (full, as shipped)

**Sigils (5):** `fire`, `water`, `wind-directs-air`, `earth`, `light`.
**Signs (3):** `column`, `levitation`, `convergence`.
Each sigil sets an element + semantic deltas; each sign carries a manifestation
and a `directionMode`. The relationships and the two documented sample spells
(Fire + Column = Fire Shoot; Water + Levitation = Water Orb) are described in
[design.md §9](../../../design.md).

## Status

Ported and verified: **30 tests pass** (`npm test` / `node --test tests`), and
the live app recognizes a Fire sigil inside a ring and fires on seal.

Not ported: the simulator's `src/renderer` (canvas effects) and `src/ui` -
Eyebrush renders with PixiJS assets and Svelte instead.

## Re-authoring templates

The `strokeTemplate` point clouds in `dictionary/*.json` came straight from the
simulator. To add or redraw a glyph, use the simulator's
`tools/strokeTemplateMaker.html`, paste the normalized strokes in, and verify
recognition in the diagnostics panel (or with a `node --test` fixture).

## A note on JSON imports

`dictionaryLoader` loads the JSON with `fetch(new URL('./x.json', import.meta.url))`,
which Vite resolves and bundles. Node's test runner reads the same files with
`fs.readFileSync` (see `tests/symbolRecognition.test.js`), so no import
attributes are needed.
