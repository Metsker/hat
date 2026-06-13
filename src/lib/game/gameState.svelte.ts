/**
 * Reactive survival-run state shared between the game systems (plain JS) and
 * the Svelte HUD. A singleton rune store, same pattern as progression.
 */
import type { DungeonMapLinkSnapshot, DungeonMapRoomSnapshot, DungeonRoomType } from './dungeonMap.js';

export type DungeonPhase = 'off' | 'explore' | 'waiting' | 'active' | 'complete';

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
  // Waves mode rift: the integrity of the point the player defends. Each enemy
  // that leaks to it costs one; the run ends at zero (the witch dying only
  // benches her). Other modes leave both 0 and the HUD readout hidden.
  let riftIntegrity = $state(0);
  let riftMaxIntegrity = $state(0);
  // Waves build mode: true while the brush is laying barricades (drawn ink becomes
  // maze walls) rather than spell glyphs. Toggled with `b`.
  let wallMode = $state(false);
  // Mana - the conserved ink budget (ADR-0002), surfaced to the player as "mana".
  // Drawing a node binds one; casting or erasing refunds it, so `mana` is the
  // headroom left to draw with, capped by `maxMana`. Only the waves mode enforces
  // a budget (Brush.configureMana); the other modes leave both 0 and the HUD bar
  // hidden, i.e. infinite mana. Capacity grows when a portal upgrade is collected.
  let mana = $state(0);
  let maxMana = $state(0);
  let dungeonRoom = $state(0);
  let dungeonRooms = $state(0);
  let dungeonRoomType = $state<DungeonRoomType | null>(null);
  let dungeonPhase = $state<DungeonPhase>('off');
  let dungeonEnemiesLeft = $state(0);
  let dungeonCoreHp = $state(0);
  let dungeonCoreMaxHp = $state(0);
  let dungeonMessage = $state('');
  let dungeonMapRooms = $state<DungeonMapRoomSnapshot[]>([]);
  let dungeonMapLinks = $state<DungeonMapLinkSnapshot[]>([]);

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
    get riftIntegrity() { return riftIntegrity; },
    get riftMaxIntegrity() { return riftMaxIntegrity; },
    get wallMode() { return wallMode; },
    get mana() { return mana; },
    get maxMana() { return maxMana; },
    get dungeonRoom() { return dungeonRoom; },
    get dungeonRooms() { return dungeonRooms; },
    get dungeonRoomType() { return dungeonRoomType; },
    get dungeonPhase() { return dungeonPhase; },
    get dungeonEnemiesLeft() { return dungeonEnemiesLeft; },
    get dungeonCoreHp() { return dungeonCoreHp; },
    get dungeonCoreMaxHp() { return dungeonCoreMaxHp; },
    get dungeonMessage() { return dungeonMessage; },
    get dungeonMapRooms() { return dungeonMapRooms; },
    get dungeonMapLinks() { return dungeonMapLinks; },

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
    /** Publish rift integrity (`value` of `max`); the Waves director owns the truth. */
    setRift(value: number, max?: number) {
      if (value !== riftIntegrity) riftIntegrity = value;
      if (max !== undefined && max !== riftMaxIntegrity) riftMaxIntegrity = max;
    },
    clearRift() {
      riftIntegrity = 0;
      riftMaxIntegrity = 0;
    },
    setWallMode(value: boolean) {
      wallMode = value;
    },
    /** Publish the ink budget (`value` available out of `max`); Brush owns the truth. */
    setMana(value: number, max?: number) {
      mana = value;
      if (max !== undefined) maxMana = max;
    },
    setDungeonRoom(value: number, total: number, type: DungeonRoomType | null) {
      dungeonRoom = value;
      dungeonRooms = total;
      dungeonRoomType = type;
    },
    setDungeonPhase(value: DungeonPhase, message = dungeonMessage) {
      dungeonPhase = value;
      dungeonMessage = message;
    },
    setDungeonEnemiesLeft(value: number) {
      if (value !== dungeonEnemiesLeft) dungeonEnemiesLeft = value;
    },
    setDungeonCore(value: number, max: number) {
      dungeonCoreHp = value;
      dungeonCoreMaxHp = max;
    },
    clearDungeonCore() {
      dungeonCoreHp = 0;
      dungeonCoreMaxHp = 0;
    },
    setDungeonMap(rooms: DungeonMapRoomSnapshot[], links: DungeonMapLinkSnapshot[]) {
      dungeonMapRooms = rooms;
      dungeonMapLinks = links;
    },
    reset() {
      kills = 0;
      seconds = 0;
      gameOver = false;
      paused = false;
      wave = 0;
      waveActive = false;
      waveEnemiesLeft = 0;
      riftIntegrity = 0;
      riftMaxIntegrity = 0;
      wallMode = false;
      // Brush.resetMana() republishes these right after on restart (waves mode).
      mana = 0;
      maxMana = 0;
      dungeonRoom = 0;
      dungeonRooms = 0;
      dungeonRoomType = null;
      dungeonPhase = 'off';
      dungeonEnemiesLeft = 0;
      dungeonCoreHp = 0;
      dungeonCoreMaxHp = 0;
      dungeonMessage = '';
      dungeonMapRooms = [];
      dungeonMapLinks = [];
    }
  };
}

export const gameState = createGameState();
