# Eyebrush

A knowledge-gated metroidvania about drawing magic glyphs on the floor to cast
spells, inspired by *Witch Hat Atelier*. The map opens up as you **learn** glyphs
and **draw them correctly** - the upgrades are knowledge and ink capacity, not items.

- **Concept + glossary:** [CONTEXT.md](./CONTEXT.md)
- **Prototype design:** [design.md](./design.md)
- **Architecture + decisions:** [docs/architecture.md](./docs/architecture.md), [docs/adr/](./docs/adr/)

## Stack

- **PixiJS v8** - the game world: tilemap, character, brush, floor ink, spell FX
  (WebGL/WebGPU, Canvas fallback).
- **Svelte 5** - the UI chrome: HUD, spellbook, menus, dev diagnostics.
- **Vite** - dev server + build.
- **TypeScript** (strict) - the whole `src/` tree (`.ts` + `.svelte` with
  `lang="ts"`); type-check with `npm run check`. See [CLAUDE.md](./CLAUDE.md).
- **Drawing core** - the recognition pipeline (`src/lib/draw`), ported from
  [ytnrvdf/wha-spell-simulator](https://github.com/ytnrvdf/wha-spell-simulator).

## Run it

```bash
npm install
npm run dev      # http://localhost:5173
npm run build
npm run preview
npm run check    # type-check everything (svelte-check, strict)
npm test         # node --test via tsx, exercises src/lib/draw (no browser needed)
```

Requires Node 18+ (developed on Node 25).

## Try the drawing

Left-drag on the canvas to ink a stroke; hold the **right button and drag** to
erase ink under the cursor (it splits strokes, it does not wipe the floor);
press **`c`** (or Delete) to clear everything. Each
completed stroke runs through the **real ported recognizer**
(`classifyDrawing() -> compileSpell()`) and the resulting `GlyphAST` / `SpellIR`
show up live in the diagnostics panel (top-right, dev only). Draw a sigil (e.g.
the Fire triangle) and then a ring around it - **closing the ring fires the
cast**. See [src/lib/draw/README.md](./src/lib/draw/README.md) for the vocab and
the port notes.

## Project layout

```
src/                   # all TypeScript (.ts / .svelte lang="ts")
  main.ts              # Svelte mount() entry
  App.svelte           # UI shell; owns the PixiJS Application lifecycle
  app.css
  lib/
    game/              # PixiJS world (no Svelte) - createApp, World, Brush; types.ts
    draw/              # engine-agnostic recognition core (ported, no Pixi/Svelte); types.ts
      grid/  parser/  compiler/  dictionary/  utils/
    ui/                # Svelte components: Hud, Spellbook, DiagnosticsPanel
tests/                 # node:test unit tests for the draw core (run via tsx)
assets/                # raw pixel-art packs (source of truth; not yet wired)
docs/                  # architecture + ADRs
```

## Debugging

This project is set up to be driven and inspected from a real browser via the
Playwright MCP (see the workspace CLAUDE.md). In dev, handles are exposed on
`window`:

- `window.app` / `window.__PIXI_APP__` - the PixiJS `Application` (also picked up
  by the PixiJS devtools browser extension).
- `window.__EYEBRUSH__` - `{ app, world, brush }` for poking at game state.

Inspect the live scene graph instead of eyeballing screenshots, e.g.:

```js
// in browser_evaluate
const app = window.app;
({ fps: app.ticker.FPS, children: app.stage.children.length,
   witch: window.__EYEBRUSH__.world.witch.position });
```
