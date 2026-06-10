<script lang="ts">
  // Shown while the run is paused (Esc). App stops the whole Pixi ticker
  // (app.stop()) when this is up, so the world, horde, and in-flight spells all
  // hold still; the overlay also sits over the canvas, so the casting surface
  // takes no pointer input until the player resumes.
  import { gameState } from '../game/gameState.svelte.js';

  interface Props {
    onResume?: () => void;
    onRestart?: () => void;
  }

  let { onResume, onRestart }: Props = $props();

  // R restarts straight from the pause screen, mirroring the game-over overlay.
  function onKey(e: KeyboardEvent) {
    if (gameState.paused && (e.key === 'r' || e.key === 'R')) onRestart?.();
  }
</script>

<svelte:window onkeydown={onKey} />

{#if gameState.paused}
  <div class="overlay">
    <div class="panel">
      <h1>Paused</h1>
      <p class="hint">The spell holds its breath.</p>
      <div class="actions">
        <button onclick={() => onResume?.()}>Resume <span class="kbd">Esc</span></button>
        <button class="ghost" onclick={() => onRestart?.()}>Restart <span class="kbd">R</span></button>
      </div>
    </div>
  </div>
{/if}

<style>
  .overlay {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    background: #0a0812cc;
  }
  .panel {
    text-align: center;
    padding: 32px 48px;
    border: 1px solid #6a59b0;
    border-radius: 14px;
    background: #1b1830f2;
    color: #cfc6e6;
    font-family: system-ui, sans-serif;
    box-shadow: 0 0 60px #4a3a8255;
  }
  h1 {
    margin: 0 0 8px;
    font-size: 26px;
    color: #ffb74d;
  }
  .hint {
    margin: 0 0 20px;
    color: #9a8fc0;
  }
  .actions {
    display: flex;
    gap: 12px;
    justify-content: center;
  }
  button {
    font: 600 15px system-ui, sans-serif;
    cursor: pointer;
    padding: 10px 22px;
    border-radius: 8px;
    border: 1px solid #6a59b0;
    background: #4a3a82;
    color: #fff;
  }
  button:hover {
    background: #5a48a0;
  }
  button.ghost {
    background: transparent;
    color: #cfc6e6;
  }
  button.ghost:hover {
    background: #2a2548;
  }
  .kbd {
    margin-left: 8px;
    padding: 1px 7px;
    border: 1px solid #8a7ad0;
    border-radius: 4px;
    font-size: 12px;
    opacity: 0.85;
  }
</style>
