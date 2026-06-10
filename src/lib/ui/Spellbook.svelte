<script lang="ts">
  // The player's collection of learned glyphs. Opened to look a glyph up (its
  // node-graph shape, from the dictionary `nodePattern`s); undiscovered glyphs
  // show locked. Closed during casting - the player draws from memory
  // (CONTEXT.md). Discovery is gated by progression; the debug flag
  // (src/lib/debug.js) reveals everything.
  import { progression } from '../game/progression.svelte.js';
  import type { Dictionary, Point } from '../draw/index.js';

  // Anything matchable by shape: it just needs a corner polygon. (The draw core's
  // DictionaryEntry, kept local since the barrel doesn't re-export it.)
  type ShapeEntry = { nodePattern?: number[][] };

  // A framed glyph card: its identity plus the fitted preview geometry.
  type GlyphCard = { id: string; name: string; sub: string; strokes: Point[][]; nodes: Point[] };

  interface Props {
    dictionary?: Dictionary | null;
  }

  let { dictionary = null }: Props = $props();

  let open = $state(false);

  // Uniformly scale + centre a glyph's strokes to fill the preview box with a
  // little padding. Templates use their own sub-region of the 0..1 space (more
  // so now that the detail strokes are stripped), so fitting keeps every card
  // consistently framed instead of off-centre or clipped.
  const PAD = 0.12;
  function fitToBox(strokes: Point[][]): Point[][] {
    const pts = strokes.flat();
    if (!pts.length) return strokes;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of pts) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
    const w = maxX - minX || 1;
    const h = maxY - minY || 1;
    const span = 1 - 2 * PAD;
    const s = span / Math.max(w, h);
    const ox = PAD + (span - w * s) / 2;
    const oy = PAD + (span - h * s) / 2;
    return strokes.map((st) => st.map((p) => ({ x: ox + (p.x - minX) * s, y: oy + (p.y - minY) * s })));
  }

  function dedupePoints(points: Point[]): Point[] {
    const seen = new Set<string>();
    const out: Point[] = [];
    for (const p of points) {
      const key = `${p.x.toFixed(3)},${p.y.toFixed(3)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(p);
    }
    return out;
  }

  // A glyph preview: the shape as a polyline plus its snap nodes (corner dots)
  // drawn on top, mirroring the in-game lattice. Each glyph carries a
  // `nodePattern` - a corner polygon in grid coordinates.
  function previewFor(entry: ShapeEntry): { strokes: Point[][]; nodes: Point[] } {
    if (!Array.isArray(entry.nodePattern) || !entry.nodePattern.length) {
      return { strokes: [], nodes: [] };
    }
    const strokes = fitToBox([entry.nodePattern.map(([c, r]) => ({ x: c, y: r }))]);
    return { strokes, nodes: dedupePoints(strokes[0] ?? []) };
  }

  const sigils = $derived(
    (dictionary?.sigils ?? []).map((s) => ({
      id: s.id,
      name: s.displayName,
      sub: s.element,
      ...previewFor(s),
    })),
  );
  const signs = $derived(
    (dictionary?.signs ?? []).map((s) => ({
      id: s.id,
      name: s.displayName,
      sub: s.semantic?.manifestation ?? 'modifier',
      ...previewFor(s),
    })),
  );
  const total = $derived(sigils.length + signs.length);
  const knownCount = $derived(
    [...sigils, ...signs].filter((g) => progression.isDiscovered(g.id)).length,
  );

  // One stroke (array of {x,y} in the 0..1 template box) -> an SVG path.
  function pathData(stroke: Point[]): string {
    if (!stroke.length) return '';
    return stroke.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(4)} ${p.y.toFixed(4)}`).join(' ');
  }
</script>

{#snippet grid(title: string, glyphs: GlyphCard[])}
  <section>
    <h3>{title} <span class="dim">({glyphs.length})</span></h3>
    <div class="cards">
      {#each glyphs as g (g.id)}
        {@const discovered = progression.isDiscovered(g.id)}
        <div class="card" class:locked={!discovered}>
          <svg class="glyph" viewBox="0 0 1 1" aria-hidden="true">
            {#if discovered}
              {#each g.strokes as stroke}
                <path d={pathData(stroke)} />
              {/each}
              {#each g.nodes as n}
                <circle class="node" cx={n.x} cy={n.y} r="0.058" />
              {/each}
            {:else}
              <text class="lock" x="0.5" y="0.5" dominant-baseline="central" text-anchor="middle">?</text>
            {/if}
          </svg>
          <div class="name">{discovered ? g.name : '???'}</div>
          <div class="sub">{discovered ? g.sub : 'undiscovered'}</div>
        </div>
      {/each}
    </div>
  </section>
{/snippet}

<button class="tab" onclick={() => (open = !open)} aria-expanded={open}>
  {open ? 'Close' : 'Spellbook'}
</button>

{#if open}
  <aside class="book">
    <header>
      <h2>Spellbook</h2>
      <span class="count">{knownCount} / {total} learned</span>
    </header>

    <label class="debug" title="Developer flag: reveal every glyph">
      <input
        type="checkbox"
        checked={progression.revealAll}
        onchange={(e) => (progression.revealAll = e.currentTarget.checked)}
      />
      Reveal all (debug)
    </label>

    {#if !dictionary}
      <p class="hint">Loading dictionary...</p>
    {:else}
      {@render grid('Sigils', sigils)}
      {@render grid('Signs', signs)}
    {/if}
  </aside>
{/if}

<style>
  .tab {
    position: absolute;
    right: 16px;
    bottom: 16px;
    padding: 8px 14px;
    border: 1px solid #4a4368;
    border-radius: 6px;
    background: #221d36;
    color: #cfc6e6;
    font: 600 12px system-ui, sans-serif;
    cursor: pointer;
  }
  .book {
    position: absolute;
    right: 16px;
    bottom: 56px;
    width: 300px;
    max-height: 78vh;
    overflow: auto;
    padding: 14px 16px;
    border: 1px solid #4a4368;
    border-radius: 10px;
    background: #1b1830f2;
    color: #cfc6e6;
    font: 13px system-ui, sans-serif;
  }
  header {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
  }
  .book h2 {
    margin: 0;
    font-size: 15px;
  }
  .count {
    font-size: 11px;
    color: #9a8fc0;
  }
  .debug {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 8px 0 12px;
    font-size: 11px;
    color: #ffb74d;
    user-select: none;
  }
  section {
    margin-bottom: 12px;
  }
  h3 {
    margin: 0 0 8px;
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: #9a8fc0;
  }
  .dim {
    opacity: 0.6;
  }
  .cards {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 8px;
  }
  .card {
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 8px 4px 6px;
    border: 1px solid #322c4c;
    border-radius: 8px;
    background: #151227;
    text-align: center;
  }
  .card.locked {
    opacity: 0.5;
  }
  .glyph {
    width: 100%;
    aspect-ratio: 1;
    margin-bottom: 4px;
  }
  .glyph path {
    fill: none;
    stroke: #ffb74d;
    stroke-width: 0.04;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .glyph circle.node {
    fill: #ffb74d;
    stroke: none;
  }
  .glyph .lock {
    fill: #6a6190;
    font-size: 0.5px;
    font-weight: 700;
  }
  .name {
    font-size: 11px;
    font-weight: 600;
    line-height: 1.2;
  }
  .sub {
    font-size: 10px;
    color: #9a8fc0;
  }
  .hint {
    opacity: 0.6;
    font-size: 11px;
  }
</style>
