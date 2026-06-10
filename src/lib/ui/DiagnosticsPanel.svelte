<script lang="ts">
  // Dev-only overlay (rendered only when import.meta.env.DEV). Ported in spirit
  // from the simulator's diagnostics: shows live FPS plus the latest GlyphAST /
  // SpellIR so you can see the recognition pipeline working as you draw.
  import type { Application } from 'pixi.js';
  import type { SpellResult } from '../game/types.js';

  interface Props {
    app?: Application | null;
    lastSpell?: SpellResult | null;
  }

  let { app = null, lastSpell = null }: Props = $props();

  let fps = $state(0);
  let open = $state(false); // start collapsed; expand with the header toggle

  $effect(() => {
    const a = app;
    if (!a) return;
    const id = setInterval(() => {
      fps = Math.round(a.ticker.FPS);
    }, 250);
    return () => clearInterval(id);
  });

  const pretty = (o: unknown): string => (o ? JSON.stringify(o, null, 2) : '-');
</script>

<aside class="diag" class:collapsed={!open}>
  <header>
    <strong>diagnostics</strong>
    <span class="fps">{fps} fps</span>
    <button onclick={() => (open = !open)}>{open ? '-' : '+'}</button>
  </header>
  {#if open}
    <section>
      <h3>SpellIR</h3>
      <pre>{pretty(lastSpell?.ir)}</pre>
      <h3>GlyphAST</h3>
      <pre>{pretty(lastSpell?.ast)}</pre>
    </section>
  {/if}
</aside>

<style>
  .diag {
    position: absolute;
    top: 12px;
    right: 12px;
    width: 320px;
    max-height: 80vh;
    overflow: auto;
    background: #0f0d18ee;
    border: 1px solid #3a3458;
    border-radius: 8px;
    color: #b8b0d0;
    font: 11px/1.4 ui-monospace, monospace;
  }
  header {
    position: sticky;
    top: 0;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 10px;
    background: #161226;
    border-bottom: 1px solid #3a3458;
  }
  header strong {
    color: #e6def8;
  }
  .fps {
    margin-left: auto;
    color: #7fd6a0;
  }
  header button {
    width: 22px;
    height: 22px;
    border: 1px solid #3a3458;
    border-radius: 4px;
    background: #221d36;
    color: #cfc6e6;
    cursor: pointer;
  }
  section {
    padding: 8px 10px;
  }
  h3 {
    margin: 8px 0 4px;
    color: #9a8fc0;
    font-size: 10px;
    text-transform: uppercase;
    letter-spacing: 0.08em;
  }
  pre {
    margin: 0;
    white-space: pre-wrap;
    word-break: break-word;
  }
</style>
