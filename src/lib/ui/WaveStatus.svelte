<script lang="ts">
  // Waves-mode banner, read from the shared gameState the Waves director writes
  // (only mounted in waves mode). While a wave is active it shows the enemies
  // remaining (the wave lasts until they're all down); between waves there's no
  // countdown - it prompts the player to cast a spell, which summons the next wave.
  import { gameState } from '../game/gameState.svelte.js';
</script>

<div class="wave-status" aria-live="polite">
  <div class="wave-num">{gameState.wave > 0 ? `Wave ${gameState.wave}` : 'Get ready'}</div>
  {#if gameState.riftMaxIntegrity > 0}
    <div
      class="rift"
      class:danger={gameState.riftIntegrity <= gameState.riftMaxIntegrity * 0.34}
    >
      Rift <span class="count">{gameState.riftIntegrity}</span> / {gameState.riftMaxIntegrity}
    </div>
  {/if}
  {#if gameState.waveActive}
    <div class="wave-timer">
      <span class="count">{gameState.waveEnemiesLeft}</span>
      {gameState.waveEnemiesLeft === 1 ? 'enemy left' : 'enemies left'}
    </div>
  {:else}
    <div class="wave-timer">
      <span class="count">Cast a spell</span>
      {gameState.wave > 0 ? 'for the next wave' : 'to begin'}
    </div>
  {/if}
  <div class="build" class:on={gameState.wallMode}>
    {#if gameState.wallMode}<span class="count">Building walls</span> - draw to wall, B to stop{:else}Press <span class="count">B</span> to build walls{/if}
  </div>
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
  .rift {
    font-size: 12px;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: #b9a0ff;
    text-shadow: 0 0 8px #8f6fff55;
  }
  .rift.danger {
    color: #ff8a96;
    text-shadow: 0 0 10px #ff5d6c88;
    animation: rift-pulse 0.9s ease-in-out infinite;
  }
  .build {
    font-size: 11px;
    letter-spacing: 0.04em;
    color: #8a8070;
  }
  .build.on {
    color: #e7c79a;
    text-shadow: 0 0 8px #d9a86a66;
  }
  @keyframes rift-pulse {
    0%,
    100% {
      opacity: 1;
    }
    50% {
      opacity: 0.55;
    }
  }
  .count {
    color: #f0eaff;
    font-variant-numeric: tabular-nums;
  }
</style>
