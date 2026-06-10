<script lang="ts">
  // Shown when the witch falls. Offers a fresh run without reloading the page.
  import { gameState } from '../game/gameState.svelte.js';

  interface Props {
    onRestart?: () => void;
  }

  let { onRestart }: Props = $props();

  const mmss = $derived(
    `${String(Math.floor(gameState.seconds / 60)).padStart(2, '0')}:${String(gameState.seconds % 60).padStart(2, '0')}`
  );

  function onKey(e: KeyboardEvent) {
    if (gameState.gameOver && (e.key === 'r' || e.key === 'R')) onRestart?.();
  }
</script>

<svelte:window onkeydown={onKey} />

{#if gameState.gameOver}
  <div class="overlay">
    <div class="panel">
      <h1>The witch has fallen</h1>
      <p class="stats">Survived <strong>{mmss}</strong> · <strong>{gameState.kills}</strong> foes undone</p>
      <button onclick={() => onRestart?.()}>Rise again <span class="kbd">R</span></button>
    </div>
  </div>
{/if}

<style>
  .overlay {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    background: #0a0812aa;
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
    color: #ff9aa9;
  }
  .stats {
    margin: 0 0 20px;
    color: #9a8fc0;
  }
  .stats strong {
    color: #ffb74d;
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
  .kbd {
    margin-left: 8px;
    padding: 1px 7px;
    border: 1px solid #8a7ad0;
    border-radius: 4px;
    font-size: 12px;
    opacity: 0.85;
  }
</style>
