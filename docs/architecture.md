# Architecture

Eyebrush is a web game: **PixiJS v8** renders, **Svelte** does UI, **Vite** builds, and the drawing brain is **ported from [wha-spell-simulator](https://github.com/ytnrvdf/wha-spell-simulator)**. The decision and rationale are in [ADR-0004](./adr/0004-stack-pixijs-svelte.md); this doc is the map of how the pieces fit.

## Three layers

One rule keeps the port clean and the game testable: **the drawing core never imports the engine or the UI framework.**

| Layer | Path | Depends on | Owns |
| --- | --- | --- | --- |
| **Drawing core** | `src/lib/draw` | nothing (plain JS) | stroke capture, parse -> `GlyphAST`, compile -> `SpellIR`, the dictionary |
| **Game** | `src/lib/game` | PixiJS only | the world, tilemap, witch, follow-camera, brush + floor ink, spell FX |
| **UI** | `src/lib/ui` | Svelte only | HUD (ink meter), spellbook, menus, dev diagnostics |

`src/App.svelte` is the seam: it owns the PixiJS `Application` lifecycle (create on mount, destroy on unmount/HMR) and hands the brush an `onSpell` callback so recognition results flow back up into Svelte state for the diagnostics panel.

## Data flow

```
pointer (Brush, PixiJS)
   -> strokes
      -> parse(strokes)      [draw/parser]    -> GlyphAST
         -> compile(ast)     [draw/compiler]  -> SpellIR
            -> renderer       [game]          -> asset-driven FX in the world
            -> diagnostics    [ui]            -> live GlyphAST / SpellIR overlay (dev)
```

`SpellIR.active` is the single signal the game watches to fire a spell (the enclose-to-cast commit, [ADR-0003](./adr/0003-enclose-to-cast.md)). `SpellIR.prepared` is the forming-ring preview that drives the live glow.

## Module map: simulator -> Eyebrush

| wha-spell-simulator | Eyebrush | Status |
| --- | --- | --- |
| `src/input` | `src/lib/draw/input` | **ported** (pointerNormalizer, strokeStore, drawingCapture); `game/Brush.js` drives the pipeline from Pixi pointer events |
| `src/parser` | `src/lib/draw/parser` | **ported verbatim** (12 modules: ring detection, grouping, template matcher, symbol recognizer, ...) -> real `GlyphAST` |
| `src/compiler` | `src/lib/draw/compiler` | **ported verbatim** (spellBuilder, semanticRules, spellDirection, spellQuality) -> real `SpellIR` |
| `src/dictionary` | `src/lib/draw/dictionary` | **ported verbatim** - full vocab: 5 sigils, 3 signs, sample spells |
| `src/config.js` | `src/lib/draw/config.js` | **ported verbatim** - thresholds injected into parser + compiler |
| `src/renderer` | `src/lib/game` (Eyebrush's own) | **not ported** - we play asset FX, not abstract canvas effects |
| `src/ui`, `src/debug` | `src/lib/ui` (Svelte) | diagnostics panel ported in spirit |
| `tests/` (node) | `tests/` | **30 tests ported, passing** (`node --test tests`) |

The whole pipeline is live: `Brush.js` calls `classifyDrawing` + `compileSpell` on each completed stroke, threading `previousRing` back in so a fresh seal is distinguished from an already-closed ring. The contract preserved across the port is the `GlyphAST` / `SpellIR` shape (the simulator's `docs/glyph-ast.md` / `docs/spell-ir.md`); see [src/lib/draw/README.md](../src/lib/draw/README.md).

## What Eyebrush builds on top

The simulator is a freeform drawing sandbox. The *game* around it is Eyebrush's, all in `src/lib/game`:

- top-down WASD movement + follow-camera;
- the **leashed brush** (hard-clamped near the witch) and persistent floor ink;
- the **tilemap** with per-tile **drawability** (a parallel grid the brush queries);
- the **conserved ink buffer** ([ADR-0002](./adr/0002-ink-conserved-buffer.md));
- **gates**, **inscriptions**, and the **spellbook** progression.

## Gamemodes

Beyond the metroidvania core, the game runs several **gamemodes** off the same drawing pipeline, selected at setup. `src/lib/game/modes.ts` is the catalogue (id, title, accent, description) and `modeSetup.ts` is the dispatcher: it builds a `ModeController` per mode against a shared `ModeContext` (`app`, `world`, `enemies`, `brush`).

- **survivors** - endless horde ramp; infinite ink; the witch is the target.
- **playground** - a single immortal dummy; infinite ink; for trying glyphs.
- **waves** - a **maze tower-defense**: enemies leak toward a fixed **rift** the player defends with persistent **traps** and **barricades**, on a finite, upgradable ink budget. The `Waves` director owns spawning, the rift, and the leak/respawn frame. Design and rationale: [ADR-0005](./adr/0005-waves-maze-defense.md).

The modes share the world, enemies, and brush; what differs is the director (waves has one; survivors/playground do not), the ink budget (waves is finite via `Brush.configureMana`; the others infinite), and the flow-field target.

## Assets

The raw pixel-art packs live in `assets/` (the source of truth). Runtime art the game loads by URL is served from `public/` (Vite's static dir) and loaded with PixiJS `Assets`; tilesets render as tile `Sprite`s (or `@pixi/tilemap`) and frame sequences drive `AnimatedSprite`s. The running skeleton draws placeholders with `Graphics` so it needs no art yet. See design.md §14 for the pack inventory.

## Debugging

Set up so the app can be driven and inspected from a real browser via the Playwright MCP (workspace CLAUDE.md), and the recognition core tested headless:

- **In dev**, `window.app` / `window.__PIXI_APP__` (the `Application`, also read by the PixiJS devtools extension) and `window.__EYEBRUSH__` (`{ app, world, brush }`) are exposed. Inspect the live scene graph via `browser_evaluate` rather than eyeballing screenshots.
- **Diagnostics panel** (top-right, dev only) streams live FPS + the latest `GlyphAST` / `SpellIR` as you draw.
- **`npm test`** runs the drawing core under `node --test` with no browser - the fast loop for developing recognition.
