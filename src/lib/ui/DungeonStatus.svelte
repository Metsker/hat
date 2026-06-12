<script lang="ts">
  import { gameState } from '../game/gameState.svelte.js';
  import type { DungeonRoomType } from '../game/dungeonMap.js';

  function label(type: DungeonRoomType | null): string {
    switch (type) {
      case 'core':
        return 'Core room';
      case 'sign':
        return 'Inscription room';
      case 'gates':
        return 'Gate room';
      default:
        return 'Dungeon';
    }
  }

  const roomLine = $derived(
    gameState.dungeonRooms > 0
      ? `${label(gameState.dungeonRoomType)} ${gameState.dungeonRoom}/${gameState.dungeonRooms}`
      : 'Dungeon'
  );
  const corePct = $derived(
    gameState.dungeonCoreMaxHp > 0
      ? Math.max(0, Math.min(100, (gameState.dungeonCoreHp / gameState.dungeonCoreMaxHp) * 100))
      : 0
  );
  const detail = $derived(
    gameState.dungeonPhase === 'active' && gameState.dungeonEnemiesLeft > 0
      ? `${gameState.dungeonEnemiesLeft} ${gameState.dungeonEnemiesLeft === 1 ? 'enemy' : 'enemies'} left`
      : gameState.dungeonMessage
  );
</script>

<div class="dungeon-status" aria-live="polite">
  <div class="room">{roomLine}</div>
  <div class="detail">{detail}</div>
  {#if gameState.dungeonCoreMaxHp > 0}
    <div class="core" aria-label="core health">
      <div class="core-fill" style="width:{corePct}%"></div>
    </div>
  {/if}
</div>

<style>
  .dungeon-status {
    position: absolute;
    top: 18px;
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 5px;
    min-width: 250px;
    padding: 8px 18px;
    border: 1px solid #3d5f58;
    border-radius: 8px;
    background: #142820dd;
    font: 600 13px/1 system-ui, sans-serif;
    color: #cfeee3;
    text-align: center;
    user-select: none;
    pointer-events: none;
  }
  .room {
    font-size: 17px;
    font-weight: 750;
    letter-spacing: 0.02em;
    color: #9bf0bb;
    text-shadow: 0 0 9px #7ee0a255;
  }
  .detail {
    min-height: 12px;
    font-size: 12px;
    color: #a8c8bc;
  }
  .core {
    width: 180px;
    height: 7px;
    border-radius: 999px;
    background: #213b45;
    overflow: hidden;
    box-shadow: inset 0 0 0 1px #00000044;
  }
  .core-fill {
    height: 100%;
    border-radius: inherit;
    background: linear-gradient(90deg, #76d6ff, #9bf0bb);
    box-shadow: 0 0 8px #76d6ff99;
    transition: width 0.12s ease-out;
  }
</style>
