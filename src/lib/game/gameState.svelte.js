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

  return {
    get hp() { return hp; },
    get maxHp() { return maxHp; },
    get kills() { return kills; },
    get seconds() { return seconds; },
    get gameOver() { return gameOver; },

    setHp(value, max) {
      hp = value;
      if (max !== undefined) maxHp = max;
    },
    addKill() {
      kills += 1;
    },
    setSeconds(value) {
      seconds = value;
    },
    setGameOver(value) {
      gameOver = value;
    },
    reset() {
      kills = 0;
      seconds = 0;
      gameOver = false;
    }
  };
}

export const gameState = createGameState();
