<script lang="ts">
  // Survival HUD: mana, hearts, run timer, kill count. Reads the shared gameState
  // rune store that the game systems (Enemies, SpellSystem, Player, Brush) write.
  // The mana bar shows only when a mode runs a finite budget (waves sets maxMana
  // > 0 via Brush.configureMana); survivors / playground leave it 0, i.e. hidden.
  import { gameState } from '../game/gameState.svelte.js';

  const mmss = $derived(
    `${String(Math.floor(gameState.seconds / 60)).padStart(2, '0')}:${String(gameState.seconds % 60).padStart(2, '0')}`
  );
  const manaPct = $derived(
    gameState.maxMana > 0 ? Math.max(0, Math.min(100, (gameState.mana / gameState.maxMana) * 100)) : 0
  );
  const towerHpPct = $derived(
    gameState.towerMaxHp > 0 ? Math.max(0, Math.min(100, (gameState.towerHp / gameState.towerMaxHp) * 100)) : 0
  );
</script>

<div class="hud">
  {#if gameState.maxMana > 0}
    <div class="mana" aria-label="mana">
      <span class="mana-icon">✦</span>
      <div class="mana-bar">
        <div class="mana-fill" style="width:{manaPct}%"></div>
      </div>
      <span class="mana-num">{gameState.mana}/{gameState.maxMana}</span>
    </div>
  {/if}
  {#if gameState.activeTowers > 0}
    <div class="towers" aria-label="active towers">
      <span class="tower-icon">◉</span>
      <div class="tower-bar">
        <div class="tower-fill" style="width:{towerHpPct}%"></div>
      </div>
      <span class="tower-num">{gameState.activeTowers} tower{gameState.activeTowers === 1 ? '' : 's'} · {gameState.reservedInk} ink</span>
    </div>
  {/if}
  <div class="vitals">
    <div class="hearts" aria-label="health">
      {#each Array(gameState.maxHp) as _, i}
        <span class="heart" class:lost={i >= gameState.hp}>{i < gameState.hp ? '♥' : '♡'}</span>
      {/each}
    </div>
    <div class="stat timer">{mmss}</div>
    <div class="stat kills">☠ {gameState.kills}</div>
  </div>
</div>

<style>
  .hud {
    position: absolute;
    left: 16px;
    bottom: 16px;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
    font: 600 14px/1 system-ui, sans-serif;
    color: #cfc6e6;
    user-select: none;
    pointer-events: none;
  }
  .vitals {
    display: flex;
    align-items: center;
    gap: 16px;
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
  .mana,
  .towers {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 5px 10px;
    border: 1px solid #4a4368;
    border-radius: 6px;
    background: #1b1830cc;
  }
  .mana-icon {
    font-size: 15px;
    color: #ffd24a;
    text-shadow: 0 0 7px #ffd24a88;
  }
  .mana-bar,
  .tower-bar {
    width: 132px;
    height: 9px;
    border-radius: 5px;
    background: #2a2440;
    overflow: hidden;
    box-shadow: inset 0 0 0 1px #00000033;
  }
  .mana-fill,
  .tower-fill {
    height: 100%;
    border-radius: 5px;
    background: linear-gradient(90deg, #ffb74d, #ffd24a);
    box-shadow: 0 0 8px #ffd24a99;
    transition: width 0.12s ease-out;
  }
  .tower-fill {
    background: linear-gradient(90deg, #83b7ff, #a970ff);
    box-shadow: 0 0 8px #a970ff99;
  }
  .mana-num,
  .tower-num {
    color: #f0eaff;
    font-variant-numeric: tabular-nums;
    font-size: 12px;
  }
  .tower-icon {
    font-size: 15px;
    color: #a970ff;
    text-shadow: 0 0 7px #a970ff88;
  }
</style>
