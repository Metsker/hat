# eyebrush (hat)

A PixiJS v8 + Svelte 5 game. See [README.md](./README.md) for the concept and
layout, and the workspace [`../CLAUDE.md`](../CLAUDE.md) for the PixiJS-v8 and
Playwright rules - **the `/pixijs` skill is mandatory before touching Pixi API**,
for the main agent and every subagent.

## Prototype direction

This is a prototype, and the vision is intentionally still forming. Be
creatively proactive: suggest mechanics, atmosphere, UI details, feedback loops,
game-feel improvements, and thematic touches that seem useful, even if the user
did not explicitly request them. Keep ideas sympathetic to the existing concept
and scope, but do not treat the current design as fixed.

## TypeScript everywhere

The whole `src/` tree is **TypeScript**: `.ts` modules and `.svelte` components
with `<script lang="ts">`. The migration off JavaScript is complete.

- **Do not add new `.js` under `src/`.** Write `.ts`; Svelte components use
  `lang="ts"`. The only hand-written `.js` left is root tooling
  (`vite.config.js`, `svelte.config.js`).
- The two Svelte runes stores are `.svelte.ts` (`gameState.svelte.ts`,
  `progression.svelte.ts`).

### Strict, no escape hatches

`tsconfig.json` is `strict: true` (plus `verbatimModuleSyntax`,
`isolatedModules`, `noImplicitOverride`, `noFallthroughCasesInSwitch`). Keep it
that way:

- **No `any`, `as any`, `@ts-ignore`, or `@ts-nocheck`.** If strict mode surfaces
  a possible `null`/`undefined`, handle it (guard / default / narrow) - it is
  usually a real latent bug, not noise.
- Type assertions (`as T`) are acceptable only at genuine boundaries (an untyped
  `fetch().json()`, an invariant the compiler can't see) and must carry a
  one-line justification comment.

### Import specifiers keep the `.js` extension

Relative imports are written with `.js` even though the file is `.ts`:

```ts
import { World } from './World.js'; // file is World.ts
```

`moduleResolution: "bundler"`, Vite, and tsx all remap `.js` → `.ts`. **Don't
rewrite specifiers to `.ts` or drop the extension** when you rename or add a
file - leave them `.js`. The one exception is HTML `<script src>`, which does
*not* remap, so the entry points reference `/src/main.ts` directly.
`verbatimModuleSyntax` requires `import type { ... }` for type-only imports.

### Domain types are layered - reuse, don't redefine

- **`src/lib/draw/types.ts`** - the engine-agnostic spell core: `GlyphAST`,
  `SpellIR`, `Dictionary`, `SigilEntry`/`SignEntry`, `Element`, `Point`,
  `GridNode`, `Trace`. No Pixi, no Svelte (mirrors the runtime boundary).
- **`src/lib/game/types.ts`** - the runtime layer: `CastUnit`, `CastHandler`,
  `SpellResult`, `Level`, `GameAssets`, `EnemyType`, `ModeController`. It imports
  draw types; it never duplicates them.

Game modules and components import these via `import type`. Before inventing a
shape, check whether one of the two `types.ts` files already has it.

## Commands

- `npm run check` - type-check the whole project (`svelte-check`; covers `.ts`
  and `.svelte`). The green bar is **0 errors, 0 warnings**.
- `npm test` - the draw-core unit suite (`node --test` via the `tsx` loader, so
  it runs the `.ts` source directly). No browser.
- `npm run dev` / `npm run build` - Vite.

## Svelte 5 + TS notes

- Type `$props()` with an `interface Props { ... }`.
- Nullable runes need the **generic** form: `let x = $state<T | null>(null)`. An
  annotation on the `let` (`let x: T | null = $state(null)`) does *not* propagate
  through `$state` and resolves to `never` at the read site.
- `bind:this` refs: `let el: HTMLDivElement | undefined = $state()`.
