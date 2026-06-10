<script lang="ts">
  // Survival HUD: hearts, run timer, kill count. Reads the shared gameState
  // rune store that the game systems (Enemies, SpellSystem, Player) write.
  import { gameState } from '../game/gameState.svelte.js';

  const mmss = $derived(
    `${String(Math.floor(gameState.seconds / 60)).padStart(2, '0')}:${String(gameState.seconds % 60).padStart(2, '0')}`
  );
</script>

<div class="hud">
  <div class="hearts" aria-label="health">
    {#each Array(gameState.maxHp) as _, i}
      <span class="heart" class:lost={i >= gameState.hp}>{i < gameState.hp ? '♥' : '♡'}</span>
    {/each}
  </div>
  <div class="stat timer">{mmss}</div>
  <div class="stat kills">☠ {gameState.kills}</div>
</div>

<style>
  .hud {
    position: absolute;
    left: 16px;
    bottom: 16px;
    display: flex;
    align-items: center;
    gap: 16px;
    font: 600 14px/1 system-ui, sans-serif;
    color: #cfc6e6;
    user-select: none;
    pointer-events: none;
  }
  .hearts {
    display: flex;
    gap: 3px;
    font-size: 20px;
  }
  .heart {
    color: #ff5d6c;
    text-shadow: 0 0 6px #ff5d6c66;
  }
  .heart.lost {
    color: #4a4368;
    text-shadow: none;
  }
  .stat {
    padding: 5px 10px;
    border: 1px solid #4a4368;
    border-radius: 6px;
    background: #1b1830cc;
  }
  .kills {
    color: #ffb74d;
  }
</style>
