/**
 * Reactive survival-run state shared between the game systems (plain JS) and
 * the Svelte HUD. A singleton rune store, same pattern as progression.
 */
function createGameState() {
  let hp = $state(6);
  let maxHp = $state(6);
  let kills = $state(0);
  let seconds = $state(0);
  let gameOver = $state(false);
  let paused = $state(false);
  // Waves mode (unused by the other modes, which never set these): the current
  // wave number (0 before the first), whether a wave is in progress, and how many
  // of its enemies are still alive. Between waves the director idles until the
  // player casts (no countdown), so `waveActive` false simply means "awaiting a
  // cast to summon the next wave".
  let wave = $state(0);
  let waveActive = $state(false);
  let waveEnemiesLeft = $state(0);
  // Mana - the conserved ink budget (ADR-0002), surfaced to the player as "mana".
  // Drawing a node binds one; casting or erasing refunds it, so `mana` is the
  // headroom left to draw with, capped by `maxMana`. Only the waves mode enforces
  // a budget (Brush.configureMana); the other modes leave both 0 and the HUD bar
  // hidden, i.e. infinite mana. Capacity grows when a portal upgrade is collected.
  let mana = $state(0);
  let maxMana = $state(0);

  return {
    get hp() { return hp; },
    get maxHp() { return maxHp; },
    get kills() { return kills; },
    get seconds() { return seconds; },
    get gameOver() { return gameOver; },
    get paused() { return paused; },
    get wave() { return wave; },
    get waveActive() { return waveActive; },
    get waveEnemiesLeft() { return waveEnemiesLeft; },
    get mana() { return mana; },
    get maxMana() { return maxMana; },

    setHp(value: number, max?: number) {
      hp = value;
      if (max !== undefined) maxHp = max;
    },
    addKill() {
      kills += 1;
    },
    setSeconds(value: number) {
      seconds = value;
    },
    setGameOver(value: boolean) {
      gameOver = value;
    },
    setPaused(value: boolean) {
      paused = value;
    },
    setWave(value: number) {
      wave = value;
    },
    setWaveActive(value: boolean) {
      waveActive = value;
    },
    setWaveEnemiesLeft(value: number) {
      if (value !== waveEnemiesLeft) waveEnemiesLeft = value;
    },
    /** Publish the ink budget (`value` available out of `max`); Brush owns the truth. */
    setMana(value: number, max?: number) {
      mana = value;
      if (max !== undefined) maxMana = max;
    },
    reset() {
      kills = 0;
      seconds = 0;
      gameOver = false;
      paused = false;
      wave = 0;
      waveActive = false;
      waveEnemiesLeft = 0;
      // Brush.resetMana() republishes these right after on restart (waves mode).
      mana = 0;
      maxMana = 0;
    }
  };
}

export const gameState = createGameState();
