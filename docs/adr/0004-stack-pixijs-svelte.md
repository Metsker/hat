# Build on PixiJS v8 + Svelte, porting wha-spell-simulator's drawing core

Eyebrush is built for the **web**: **PixiJS v8** renders the game world and the drawing; **Svelte** owns the UI chrome (HUD, spellbook, menus, dev diagnostics); **Vite** is the dev server and bundler. The drawing/recognition pipeline is **ported from [wha-spell-simulator](https://github.com/ytnrvdf/wha-spell-simulator)** rather than written from scratch.

This supersedes the original Godot 4.6 target. The earlier docs assumed a Godot project (TileSet custom data layers, `AnimatedSprite`/`AnimationPlayer`, `.aseprite` sources, `.import` sidecars); those engine-specific assumptions no longer hold and have been updated in place.

The choice is driven by the simulator: it is a JavaScript/Vite, canvas-based spell-drawing app whose `ring + primarySigil + signs` model and `strokes -> GlyphAST -> SpellIR` pipeline map almost one-to-one onto Eyebrush's "central sigil + surrounding signs + enclosing ring" and its §4 recognition pipeline. Reusing it means the hardest, most uncertain part - turning freehand strokes into a recognized, composed spell - already works. The PixiJS + Svelte + Vite stack is the natural host for porting JavaScript with the least friction.

## Considered options

- **Stay in Godot 4.6** - mature 2D engine, but the proven drawing core is JS; reusing it would mean a GDScript reimplementation, which is the opposite of "use the simulator as a base." Rejected.
- **PixiJS + a heavier app framework (React, SvelteKit routing)** - more batteries, but Eyebrush is one full-screen canvas with overlay UI, not a multi-route app. Overkill. Rejected.
- **PixiJS + Svelte + Vite, port the simulator's core (chosen)** - PixiJS for high-performance 2D/WebGL rendering, Svelte for light reactive UI over the canvas, Vite matching the simulator's own toolchain so the port drops in with minimal friction.
- **Pure simulator, extended into a game** - the simulator is a freeform drawing sandbox with no world, movement, tilemap, ink economy, or progression. Eyebrush needs all of those, so we take its drawing brain and build the game around it. (This is what we do.)

## Consequences

- **Three layers, one rule: the drawing core stays engine-agnostic.** `src/lib/draw` (input, parser, compiler, dictionary) imports neither PixiJS nor Svelte, so it runs under `node --test` and ports cleanly from the simulator. `src/lib/game` is PixiJS-only (world, brush, ink, FX). `src/lib/ui` is Svelte-only. See [docs/architecture.md](../architecture.md).
- **The renderer diverges.** The simulator renders abstract interpretive canvas animations; Eyebrush instead reads `SpellIR` and plays **asset-driven FX** (the pixel-art FX packs) placed in the world. We port the recognition core, not the simulator's renderer.
- **The vocab is pruned, not expanded.** We seed the simulator's dictionary schema with Eyebrush's lean set (Fire/Water/Wind; Direction/Lift/Freeze, per ADR-0001's "lean and visually distinct"). The simulator's extra elements (Earth, Light) and signs come along as roadmap options for free.
- **What the simulator does not give us, we build:** top-down movement + follow-camera, the leashed brush, the tilemap with per-tile drawability, the conserved ink buffer (ADR-0002), gates, inscriptions, and the spellbook. These are Eyebrush's, on top of the ported core.
- **Debuggability is a first-class setup goal:** the PixiJS `Application` and a `__EYEBRUSH__` handle are exposed on `window` in dev, so the app is driven and inspected from a real browser via the Playwright MCP, and the recognition pipeline is testable headless in Node.

## Amendment (2026-06-08): port the full vocab, not a pruned subset

The "vocab is pruned, not expanded" consequence above is **reversed** by direction: we port the simulator's *entire* implemented vocabulary and all sigil/sign relationships, preferring them over the lean doc sketch. The shipped set is **5 sigils** (fire, water, wind-directs-air, earth, light) and **3 signs** (column, levitation, convergence), with their semantics, the recognizer, the GlyphAST/SpellIR contract, and the Node test suite (30 tests) copied verbatim into `src/lib/draw`. design.md §9 now documents this real set; the old Fire/Water/Wind + Direction/Lift/Freeze sketch and `docs/glyph_vocab.png` are superseded.

Everything from input through compile is ported and verified live (a Fire sigil inside a sealed ring compiles to an active spell). The renderer is still not ported - Eyebrush plays asset FX, not the simulator's canvas effects.