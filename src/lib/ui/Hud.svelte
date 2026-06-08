<script>
  // Placeholder HUD. The ink meter is a conserved, refundable buffer (ADR-0002);
  // wire it to the real ink economy once Brush tracks bound ink.
  let { ink = 0.7 } = $props();
</script>

<div class="hud">
  <div class="ink-label">Ink</div>
  <div class="ink-bar">
    <div class="ink-fill" style="width: {Math.round(ink * 100)}%"></div>
  </div>
</div>

<style>
  .hud {
    position: absolute;
    left: 16px;
    bottom: 16px;
    display: flex;
    align-items: center;
    gap: 8px;
    font: 600 12px/1 system-ui, sans-serif;
    color: #cfc6e6;
    user-select: none;
    pointer-events: none;
  }
  .ink-bar {
    width: 160px;
    height: 10px;
    border: 1px solid #4a4368;
    border-radius: 5px;
    overflow: hidden;
    background: #1b1830;
  }
  .ink-fill {
    height: 100%;
    background: linear-gradient(90deg, #ffb74d, #ff8a3d);
    transition: width 120ms ease-out;
  }
</style>
