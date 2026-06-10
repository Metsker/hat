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
  // wave number (0 before the first), whether a wave is in progress, how many
  // enemies of it are still alive, and the ms left on the between-waves
  // countdown (meaningful only while no wave is active).
  let wave = $state(0);
  let waveActive = $state(false);
  let waveEnemiesLeft = $state(0);
  let waveCountdownMs = $state(0);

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
    get waveCountdownMs() { return waveCountdownMs; },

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
    setWaveCountdown(ms: number) {
      waveCountdownMs = ms;
    },
    reset() {
      kills = 0;
      seconds = 0;
      gameOver = false;
      paused = false;
      wave = 0;
      waveActive = false;
      waveEnemiesLeft = 0;
      waveCountdownMs = 0;
    }
  };
}

export const gameState = createGameState();
