<script lang="ts">
  // The shape-drawing surface: a fixed node lattice mirroring the game's
  // casting grid. Click a node to append it to the path; drag across nodes to
  // lay several quickly; click the start node (once the path has >= 3 nodes) to
  // close the loop. Pointer coordinates snap to the nearest node exactly like
  // the game's snapToGrid. It owns no glyph state - it renders the path the
  // parent hands it and reports every node the pointer visits back up.
  import type { GridNode } from '../lib/draw/index.js';

  interface Props {
    nodes?: GridNode[];
    closed?: boolean;
    cols?: number;
    rows?: number;
    onVisit?: (c: number, r: number) => void;
  }

  let {
    nodes = [],
    closed = false,
    cols = 9,
    rows = 9,
    onVisit = () => {},
  }: Props = $props();

  const VB_MIN = -0.6; // half-cell padding so edge dots aren't clipped
  const spanC = $derived(cols - 1 + 1.2);
  const spanR = $derived(rows - 1 + 1.2);
  const viewBox = $derived(`${VB_MIN} ${VB_MIN} ${spanC} ${spanR}`);

  let drawing = $state(false);
  let svgEl: SVGSVGElement | undefined = $state();

  const gridNodes = $derived.by(() => {
    const out: GridNode[] = [];
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        out.push({ c, r });
      }
    }
    return out;
  });

  const pathData = $derived.by(() => {
    if (!nodes.length) return '';
    let d = nodes.map((n, i) => `${i ? 'L' : 'M'}${n.c} ${n.r}`).join(' ');
    if (closed && nodes.length > 1) d += ' Z';
    return d;
  });

  const placed = $derived(new Set(nodes.map((n) => `${n.c},${n.r}`)));
  const start = $derived(nodes[0] ?? null);
  const last = $derived(nodes[nodes.length - 1] ?? null);

  const rowIndices = $derived(Array.from({ length: rows }, (_, i) => i));
  const colIndices = $derived(Array.from({ length: cols }, (_, i) => i));

  function nodeFromEvent(e: PointerEvent): GridNode | null {
    if (!svgEl) return null;
    const rect = svgEl.getBoundingClientRect();
    const c = Math.round(VB_MIN + ((e.clientX - rect.left) / rect.width) * spanC);
    const r = Math.round(VB_MIN + ((e.clientY - rect.top) / rect.height) * spanR);
    if (c < 0 || r < 0 || c > cols - 1 || r > rows - 1) return null;
    return { c, r };
  }

  function down(e: PointerEvent) {
    const n = nodeFromEvent(e);
    if (!n) return;
    drawing = true;
    onVisit(n.c, n.r);
  }

  function move(e: PointerEvent) {
    if (!drawing) return;
    const n = nodeFromEvent(e);
    if (n) onVisit(n.c, n.r);
  }
</script>

<svelte:window onpointerup={() => (drawing = false)} />

<svg
  bind:this={svgEl}
  class="grid"
  {viewBox}
  role="application"
  aria-label="Glyph shape grid - click and drag dots to draw"
  onpointerdown={down}
  onpointermove={move}
>
  <!-- faint lattice lines for orientation -->
  {#each rowIndices as r}
    <line class="rule" x1={0} y1={r} x2={cols - 1} y2={r} />
  {/each}
  {#each colIndices as c}
    <line class="rule" x1={c} y1={0} x2={c} y2={rows - 1} />
  {/each}

  {#each gridNodes as n (`${n.c},${n.r}`)}
    <circle class="dot" class:placed={placed.has(`${n.c},${n.r}`)} cx={n.c} cy={n.r} r="0.08" />
  {/each}

  {#if pathData}
    <path class="trace" d={pathData} />
  {/if}

  {#each nodes as n, i (`${i}:${n.c},${n.r}`)}
    <text class="order" x={n.c + 0.16} y={n.r - 0.16}>{i + 1}</text>
  {/each}

  {#if start}
    <circle class="start" cx={start.c} cy={start.r} r="0.16" />
  {/if}
  {#if last && !closed}
    <circle class="cursor" cx={last.c} cy={last.r} r="0.13" />
  {/if}
</svg>

<style>
  .grid {
    width: 100%;
    height: 100%;
    touch-action: none;
    user-select: none;
    cursor: crosshair;
  }
  .rule {
    stroke: #2a2440;
    stroke-width: 0.012;
  }
  .dot {
    fill: #3d3658;
  }
  .dot.placed {
    fill: #ffb74d;
  }
  .trace {
    fill: none;
    stroke: #ffb74d;
    stroke-width: 0.05;
    stroke-linecap: round;
    stroke-linejoin: round;
    pointer-events: none;
  }
  .start {
    fill: none;
    stroke: #6ee787;
    stroke-width: 0.04;
    pointer-events: none;
  }
  .cursor {
    fill: none;
    stroke: #ffd9a0;
    stroke-width: 0.035;
    pointer-events: none;
  }
  .order {
    fill: #9a8fc0;
    font-size: 0.2px;
    font-weight: 600;
    pointer-events: none;
  }
</style>
