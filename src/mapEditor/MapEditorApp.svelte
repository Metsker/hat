<script lang="ts">
  // Standalone authoring tool for tile levels (the arena the game boots into).
  // Paint floor / wall / void onto the char grid, drop decor stamps from the
  // tileset palette, place the player spawn, and "Save to game" writes straight
  // back to the level JSON via the dev-only /__editor/level endpoint (see
  // vite.config.js) - the same workflow as the glyph editor.
  //
  // The preview uses the game's own tileArt module (wall faces vs tops, floor
  // variants from the same per-cell hash), so what you paint here is what the
  // game renders, pixel for pixel.
  import { onMount } from 'svelte';
  import { tileIndexFor, TILESET_COLS, TILESET_ROWS, TILE_SOURCE_PX } from '../lib/game/tileArt.js';
  import type { Decor, Level } from '../lib/game/types.js';
  import type { Point } from '../lib/draw/index.js';

  type ToolId = 'floor' | 'wall' | 'void' | 'spawn' | 'decor' | 'eraseDecor';
  type SaveState = 'idle' | 'saving' | 'saved' | 'error';

  interface Tool {
    id: ToolId;
    label: string;
    key: string;
    hint: string;
  }

  const CELL = 20; // editor px per level tile
  const PALETTE_CELL = 26; // editor px per tileset cell in the palette

  const TOOLS: Tool[] = [
    { id: 'floor', label: 'Floor', key: '1', hint: 'walkable ground' },
    { id: 'wall', label: 'Wall', key: '2', hint: 'solid; art picks face/top automatically' },
    { id: 'void', label: 'Void', key: '3', hint: 'outside the level; solid + invisible' },
    { id: 'spawn', label: 'Spawn', key: '4', hint: 'player start (one per level)' },
    { id: 'decor', label: 'Decor', key: '5', hint: 'stamp the selected palette tile' },
    { id: 'eraseDecor', label: 'Erase decor', key: '6', hint: 'remove a stamp' },
  ];

  let loading = $state(true);
  let error = $state<string | null>(null);
  let dirty = $state(false);
  let saveState = $state<SaveState>('idle');

  let meta = $state<{ name: string; tileSize: number; scale: number }>({
    name: 'arena',
    tileSize: 16,
    scale: 6,
  });
  let width = $state(0);
  let height = $state(0);
  let spawn = $state<Point>({ x: 1, y: 1 });
  let decor = $state<Decor[]>([]);
  let grid: string[][] = []; // array of char arrays - mutated in place, redrawn explicitly

  let tool = $state<ToolId>('floor');
  let decorTile = $state(91); // wall torch by default

  let mapCanvas: HTMLCanvasElement | undefined = $state();
  let paletteCanvas: HTMLCanvasElement | undefined = $state();
  let tilesetImg: HTMLImageElement | null = null;
  let painting = false;
  let paintChar: string | null = null;

  onMount(async () => {
    try {
      // Dev edits the real arena.json in place through the dev server. The
      // deployed (static) build has no server, so it reads the bundled copy -
      // Vite rewrites this new URL to the hashed asset - and opens read-only.
      let level: Level;
      if (import.meta.env.DEV) {
        const res = await fetch('/__editor/level');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        level = (await res.json()) as Level; // untyped fetch JSON boundary
      } else {
        const res = await fetch(new URL('../lib/game/levels/arena.json', import.meta.url));
        level = (await res.json()) as Level; // untyped fetch JSON boundary
      }
      meta = { name: level.name ?? 'arena', tileSize: level.tileSize ?? 16, scale: level.scale ?? 6 };
      width = level.width;
      height = level.height;
      spawn = { ...level.spawn };
      decor = (level.decor ?? []).map((d) => ({ ...d }));
      grid = level.rows.map((row) => row.padEnd(level.width, ' ').split(''));

      tilesetImg = new Image();
      tilesetImg.src = `${import.meta.env.BASE_URL}assets/tiles/dungeon_tileset.png`;
      await tilesetImg.decode();
    } catch (e) {
      error =
        `Could not load the level (${e instanceof Error ? e.message : e}). ` +
        `Run the dev server with \`npm run dev\` and open /map-editor.html.`;
    } finally {
      loading = false;
      queueMicrotask(() => {
        drawPalette();
        redraw();
      });
    }
  });

  function markDirty() {
    dirty = true;
    if (saveState === 'saved') saveState = 'idle';
  }

  // --- canvas rendering ----------------------------------------------------

  function drawTile(
    ctx: CanvasRenderingContext2D,
    index: number,
    dx: number,
    dy: number,
    size: number,
  ) {
    if (!tilesetImg) return;
    const sx = (index % TILESET_COLS) * TILE_SOURCE_PX;
    const sy = Math.floor(index / TILESET_COLS) * TILE_SOURCE_PX;
    ctx.drawImage(tilesetImg, sx, sy, TILE_SOURCE_PX, TILE_SOURCE_PX, dx, dy, size, size);
  }

  function redraw() {
    if (!mapCanvas || !tilesetImg) return;
    const ctx = mapCanvas.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#0c0a14';
    ctx.fillRect(0, 0, mapCanvas.width, mapCanvas.height);

    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const index = tileIndexFor(grid, x, y);
        if (index >= 0) drawTile(ctx, index, x * CELL, y * CELL, CELL);
      }
    }
    for (const d of decor) {
      drawTile(ctx, d.t, d.x * CELL, d.y * CELL, CELL);
    }

    // faint grid
    ctx.strokeStyle = '#ffffff10';
    ctx.beginPath();
    for (let x = 0; x <= width; x += 1) {
      ctx.moveTo(x * CELL + 0.5, 0);
      ctx.lineTo(x * CELL + 0.5, height * CELL);
    }
    for (let y = 0; y <= height; y += 1) {
      ctx.moveTo(0, y * CELL + 0.5);
      ctx.lineTo(width * CELL, y * CELL + 0.5);
    }
    ctx.stroke();

    // spawn marker
    ctx.strokeStyle = '#6ee787';
    ctx.lineWidth = 2;
    ctx.strokeRect(spawn.x * CELL + 2, spawn.y * CELL + 2, CELL - 4, CELL - 4);
    ctx.beginPath();
    ctx.arc(spawn.x * CELL + CELL / 2, spawn.y * CELL + CELL / 2, 3, 0, Math.PI * 2);
    ctx.fillStyle = '#6ee787';
    ctx.fill();
    ctx.lineWidth = 1;
  }

  function drawPalette() {
    if (!paletteCanvas || !tilesetImg) return;
    const ctx = paletteCanvas.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#0c0a14';
    ctx.fillRect(0, 0, paletteCanvas.width, paletteCanvas.height);
    for (let i = 0; i < TILESET_COLS * TILESET_ROWS; i += 1) {
      drawTile(ctx, i, (i % TILESET_COLS) * PALETTE_CELL, Math.floor(i / TILESET_COLS) * PALETTE_CELL, PALETTE_CELL);
    }
    // selection highlight
    const sx = (decorTile % TILESET_COLS) * PALETTE_CELL;
    const sy = Math.floor(decorTile / TILESET_COLS) * PALETTE_CELL;
    ctx.strokeStyle = '#ffb74d';
    ctx.lineWidth = 2;
    ctx.strokeRect(sx + 1, sy + 1, PALETTE_CELL - 2, PALETTE_CELL - 2);
    ctx.lineWidth = 1;
  }

  // --- painting --------------------------------------------------------------

  function cellFromEvent(e: PointerEvent): Point | null {
    if (!mapCanvas) return null;
    const rect = mapCanvas.getBoundingClientRect();
    const x = Math.floor((e.clientX - rect.left) / CELL);
    const y = Math.floor((e.clientY - rect.top) / CELL);
    if (x < 0 || y < 0 || x >= width || y >= height) return null;
    return { x, y };
  }

  function applyTool(x: number, y: number, char: string | null) {
    if (char) {
      if (grid[y][x] === char) return;
      grid[y][x] = char;
    } else if (tool === 'spawn') {
      spawn = { x, y };
    } else if (tool === 'decor') {
      const existing = decor.find((d) => d.x === x && d.y === y);
      if (existing && existing.t === decorTile) return;
      decor = [...decor.filter((d) => d.x !== x || d.y !== y), { t: decorTile, x, y }];
    } else if (tool === 'eraseDecor') {
      if (!decor.some((d) => d.x === x && d.y === y)) return;
      decor = decor.filter((d) => d.x !== x || d.y !== y);
    }
    markDirty();
    redraw();
  }

  function charForTool(t: ToolId): string | null {
    return t === 'floor' ? '.' : t === 'wall' ? '#' : t === 'void' ? ' ' : null;
  }

  function onPointerDown(e: PointerEvent) {
    const cell = cellFromEvent(e);
    if (!cell) return;
    painting = true;
    // Right button always erases to void - quick corrections without switching tool.
    paintChar = e.button === 2 ? ' ' : charForTool(tool);
    applyTool(cell.x, cell.y, paintChar);
  }

  function onPointerMove(e: PointerEvent) {
    if (!painting) return;
    const cell = cellFromEvent(e);
    if (cell) applyTool(cell.x, cell.y, paintChar);
  }

  function onPaletteClick(e: MouseEvent) {
    if (!paletteCanvas) return;
    const rect = paletteCanvas.getBoundingClientRect();
    const c = Math.floor((e.clientX - rect.left) / PALETTE_CELL);
    const r = Math.floor((e.clientY - rect.top) / PALETTE_CELL);
    if (c < 0 || r < 0 || c >= TILESET_COLS || r >= TILESET_ROWS) return;
    decorTile = r * TILESET_COLS + c;
    tool = 'decor';
    drawPalette();
  }

  function onKey(e: KeyboardEvent) {
    if (e.target instanceof HTMLInputElement) return;
    const hit = TOOLS.find((t) => t.key === e.key);
    if (hit) tool = hit.id;
  }

  // --- resize ---------------------------------------------------------------

  function resizeGrid(newW: number, newH: number) {
    newW = Math.max(4, Math.min(200, Math.round(newW || 0)));
    newH = Math.max(4, Math.min(200, Math.round(newH || 0)));
    const next: string[][] = [];
    for (let y = 0; y < newH; y += 1) {
      const row: string[] = [];
      for (let x = 0; x < newW; x += 1) row.push(grid[y]?.[x] ?? ' ');
      next.push(row);
    }
    grid = next;
    width = newW;
    height = newH;
    spawn = { x: Math.min(spawn.x, newW - 1), y: Math.min(spawn.y, newH - 1) };
    decor = decor.filter((d) => d.x < newW && d.y < newH);
    markDirty();
    queueMicrotask(redraw);
  }

  // --- persistence ------------------------------------------------------------

  function payload(): Level {
    return {
      name: meta.name,
      tileSize: meta.tileSize,
      scale: meta.scale,
      width,
      height,
      spawn: { ...spawn },
      rows: grid.map((row) => row.join('')),
      decor: decor.map((d) => ({ ...d })),
    };
  }

  async function save() {
    // No dev server on the static deploy, so "Save" downloads the level JSON to
    // commit back by hand instead of writing arena.json in place.
    if (!import.meta.env.DEV) {
      download();
      dirty = false;
      saveState = 'saved';
      return;
    }
    saveState = 'saving';
    try {
      const res = await fetch('/__editor/level', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload()),
      });
      if (!res.ok) {
        const info = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(info.error ?? `HTTP ${res.status}`);
      }
      dirty = false;
      saveState = 'saved';
    } catch (e) {
      saveState = 'error';
      error = `Save failed: ${e instanceof Error ? e.message : e}`;
    }
  }

  function download() {
    const blob = new Blob([JSON.stringify(payload(), null, 2) + '\n'], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement('a'), { href: url, download: `${meta.name}.json` });
    a.click();
    URL.revokeObjectURL(url);
  }

  async function copyJson() {
    await navigator.clipboard?.writeText(JSON.stringify(payload(), null, 2));
  }
</script>

<svelte:window onkeydown={onKey} />

<div class="app">
  <header>
    <div class="title">
      <strong>Map Editor</strong>
      <span class="muted">tile levels - paint, stamp, save</span>
    </div>
    <div class="actions">
      {#if dirty}<span class="badge dirty">unsaved</span>{/if}
      {#if saveState === 'saved' && !dirty}<span class="badge saved">saved</span>{/if}
      <button class="ghost" onclick={download}>⬇ level</button>
      <button class="ghost" onclick={copyJson}>Copy JSON</button>
      <button class="primary" onclick={save} disabled={!dirty || saveState === 'saving'}>
        {saveState === 'saving' ? 'Saving...' : 'Save to game'}
      </button>
    </div>
  </header>

  {#if error}
    <div class="error">{error}</div>
  {/if}

  {#if loading}
    <p class="loading">Loading level...</p>
  {:else if !error}
    <div class="body">
      <!-- LEFT: tools + palette -->
      <nav class="side">
        <h3>Tools</h3>
        {#each TOOLS as t (t.id)}
          <button class="tool" class:active={tool === t.id} onclick={() => (tool = t.id)}>
            <span class="kbd">{t.key}</span>
            <span class="tool-text">
              <span class="tool-name">{t.label}</span>
              <span class="tool-hint">{t.hint}</span>
            </span>
          </button>
        {/each}

        <h3>Decor palette</h3>
        <canvas
          bind:this={paletteCanvas}
          width={TILESET_COLS * PALETTE_CELL}
          height={TILESET_ROWS * PALETTE_CELL}
          onclick={onPaletteClick}
        ></canvas>
        <p class="hint">Click a tile, then stamp it with the Decor tool. Stamps are visual only (never solid).</p>
      </nav>

      <!-- CENTER: the map -->
      <section class="canvas-area">
        <div class="scroll">
          <canvas
            bind:this={mapCanvas}
            width={width * CELL}
            height={height * CELL}
            onpointerdown={onPointerDown}
            onpointermove={onPointerMove}
            onpointerup={() => (painting = false)}
            onpointerleave={() => (painting = false)}
            oncontextmenu={(e) => e.preventDefault()}
          ></canvas>
        </div>
        <p class="hint">
          Drag to paint · right-drag clears to void · wall art (face vs top) follows the game's own renderer
        </p>
      </section>

      <!-- RIGHT: level meta -->
      <aside class="meta">
        <label class="field">
          <span>name</span>
          <input value={meta.name} oninput={(e) => { meta.name = e.currentTarget.value; markDirty(); }} />
        </label>
        <div class="two">
          <label class="field">
            <span>width</span>
            <input type="number" min="4" max="200" value={width} onchange={(e) => resizeGrid(Number(e.currentTarget.value), height)} />
          </label>
          <label class="field">
            <span>height</span>
            <input type="number" min="4" max="200" value={height} onchange={(e) => resizeGrid(width, Number(e.currentTarget.value))} />
          </label>
        </div>
        <div class="row"><span class="muted">tile</span><span>{meta.tileSize}px × {meta.scale} = {meta.tileSize * meta.scale}px</span></div>
        <div class="row"><span class="muted">spawn</span><span>({spawn.x}, {spawn.y})</span></div>
        <div class="row"><span class="muted">decor stamps</span><span>{decor.length}</span></div>

        <div class="sub-head">legend</div>
        <div class="row"><span class="muted">floor</span><span>walkable; enemies path across it</span></div>
        <div class="row"><span class="muted">wall</span><span>solid; blocks actors and bolts</span></div>
        <div class="row"><span class="muted">void</span><span>solid emptiness outside the level</span></div>
      </aside>
    </div>
  {/if}
</div>

<style>
  .app {
    display: flex;
    flex-direction: column;
    height: 100%;
    font-size: 13px;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 10px 16px;
    border-bottom: 1px solid #322c4c;
    background: #1b1830;
  }
  .title strong {
    font-size: 15px;
  }
  .muted {
    color: #9a8fc0;
  }
  .title .muted {
    margin-left: 8px;
    font-size: 12px;
  }
  .actions {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  button {
    font: inherit;
    cursor: pointer;
    border-radius: 6px;
    border: 1px solid #4a4368;
    background: #221d36;
    color: #cfc6e6;
    padding: 6px 10px;
  }
  button:disabled {
    opacity: 0.4;
    cursor: default;
  }
  button.primary {
    background: #4a3a82;
    border-color: #6a59b0;
    color: #fff;
    font-weight: 600;
  }
  button.ghost {
    background: transparent;
  }
  .badge {
    font-size: 11px;
    padding: 3px 8px;
    border-radius: 999px;
  }
  .badge.dirty {
    background: #4a3a1a;
    color: #ffb74d;
  }
  .badge.saved {
    background: #1f3a26;
    color: #6ee787;
  }
  .error {
    margin: 8px 16px 0;
    padding: 8px 12px;
    border: 1px solid #6a2a3a;
    border-radius: 6px;
    background: #2a1622;
    color: #ff9aa9;
  }
  .loading {
    padding: 24px;
    color: #9a8fc0;
  }
  .body {
    flex: 1;
    display: grid;
    grid-template-columns: 300px 1fr 260px;
    min-height: 0;
  }

  .side {
    overflow: auto;
    border-right: 1px solid #322c4c;
    padding: 12px;
  }
  h3 {
    margin: 10px 0 8px;
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: #9a8fc0;
  }
  .tool {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    text-align: left;
    margin-bottom: 4px;
    border-color: transparent;
    background: transparent;
  }
  .tool:hover {
    background: #221d36;
  }
  .tool.active {
    border-color: #6a59b0;
    background: #2a2444;
  }
  .kbd {
    flex: none;
    width: 20px;
    height: 20px;
    display: grid;
    place-items: center;
    border: 1px solid #4a4368;
    border-radius: 4px;
    font-size: 11px;
    color: #9a8fc0;
  }
  .tool-text {
    display: flex;
    flex-direction: column;
  }
  .tool-name {
    font-weight: 600;
  }
  .tool-hint {
    font-size: 11px;
    color: #9a8fc0;
  }
  .side canvas {
    border: 1px solid #322c4c;
    border-radius: 6px;
    image-rendering: pixelated;
    cursor: pointer;
  }
  .hint {
    color: #9a8fc0;
    font-size: 11px;
    margin: 8px 0 0;
  }

  .canvas-area {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    padding: 12px;
  }
  .scroll {
    flex: 1;
    overflow: auto;
    border: 1px solid #322c4c;
    border-radius: 8px;
    background: #0c0a14;
  }
  .canvas-area canvas {
    display: block;
    image-rendering: pixelated;
    cursor: crosshair;
  }

  .meta {
    overflow: auto;
    border-left: 1px solid #322c4c;
    padding: 14px;
  }
  .field {
    display: block;
    margin-bottom: 10px;
  }
  .field span {
    display: block;
    font-size: 11px;
    color: #9a8fc0;
    margin-bottom: 3px;
  }
  input {
    width: 100%;
    font: inherit;
    padding: 6px 8px;
    border-radius: 6px;
    border: 1px solid #4a4368;
    background: #151227;
    color: #cfc6e6;
  }
  .two {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }
  .row {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    padding: 3px 0;
  }
  .sub-head {
    margin: 14px 0 8px;
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: #9a8fc0;
    border-top: 1px solid #2a2440;
    padding-top: 10px;
  }
</style>
