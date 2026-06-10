<script lang="ts">
  // Waves-mode banner, read from the shared gameState the Waves director writes
  // (only mounted in waves mode). While a wave is active it shows the enemies
  // remaining (the wave lasts until they're all down); between waves it counts
  // the one-minute breather down to the next.
  import { gameState } from '../game/gameState.svelte.js';

  const secs = $derived(Math.ceil(gameState.waveCountdownMs / 1000));
  const countdown = $derived(
    `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`
  );
</script>

<div class="wave-status" aria-live="polite">
  <div class="wave-num">{gameState.wave > 0 ? `Wave ${gameState.wave}` : 'Get ready'}</div>
  {#if gameState.waveActive}
    <div class="wave-timer">
      <span class="count">{gameState.waveEnemiesLeft}</span>
      {gameState.waveEnemiesLeft === 1 ? 'enemy left' : 'enemies left'}
    </div>
  {:else}
    <div class="wave-timer">
      {gameState.wave > 0 ? 'Next wave in' : 'First wave in'}
      <span class="count">{countdown}</span>
    </div>
  {/if}
</div>

<style>
  .wave-status {
    position: absolute;
    top: 18px;
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    padding: 8px 18px;
    border: 1px solid #4a4368;
    border-radius: 8px;
    background: #1b1830cc;
    font: 600 13px/1 system-ui, sans-serif;
    color: #cfc6e6;
    text-align: center;
    user-select: none;
    pointer-events: none;
  }
  .wave-num {
    font-size: 18px;
    font-weight: 700;
    letter-spacing: 0.05em;
    color: #8fb6ff;
    text-shadow: 0 0 8px #5a8fd066;
  }
  .wave-timer {
    font-size: 12px;
    letter-spacing: 0.04em;
    color: #9a90b4;
  }
  .count {
    color: #f0eaff;
    font-variant-numeric: tabular-nums;
  }
</style>
