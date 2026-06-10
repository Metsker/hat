import { AnimatedSprite } from 'pixi.js';
import type { GameAssets } from './types.js';

export const PLAYER_RADIUS = 28; // world px; collision circle around the feet
export const PLAYER_SCALE = 6; // 16px source frames -> 96px on screen (one tile)

const IDLE_FPS = 5;
const BOB_HZ = 7; // walking wobble speed
const BOB_RAD = 0.07; // walking wobble amplitude (radians)
const INVULN_MS = 900; // grace window after taking a hit
const FLASH_HZ = 12; // invulnerability blink rate

/**
 * The witch: an animated 16px sprite (the dungeon pack's hooded priest) plus
 * the survival stats. Movement itself lives in World (it owns input and the
 * camera); Player owns the look (facing flip, walk wobble, hurt blink) and
 * the health state.
 */
export class Player {
  sprite: AnimatedSprite;
  maxHp: number;
  hp: number;
  invulnMs: number;
  dead: boolean;
  facingX: number;
  private _bobT: number;
  /** Fired on any HP change. */
  onHpChange: ((hp: number, maxHp: number) => void) | null;

  constructor(assets: Pick<GameAssets, 'player'>) {
    this.sprite = new AnimatedSprite(assets.player.idle);
    this.sprite.anchor.set(0.5, 0.65); // origin near the feet, where collisions live
    this.sprite.scale.set(PLAYER_SCALE);
    this.sprite.animationSpeed = IDLE_FPS / 60;
    this.sprite.play();

    this.maxHp = 6;
    this.hp = this.maxHp;
    this.invulnMs = 0;
    this.dead = false;
    this.facingX = 1;
    this._bobT = 0;
    this.onHpChange = null;
  }

  /** Per-frame cosmetics: facing flip, walk wobble, invulnerability blink. */
  update(dtMS: number, moving: boolean) {
    if (moving) {
      this._bobT += dtMS / 1000;
      this.sprite.rotation = Math.sin(this._bobT * Math.PI * 2 * BOB_HZ) * BOB_RAD;
    } else {
      this.sprite.rotation = 0;
    }
    this.sprite.scale.x = PLAYER_SCALE * (this.facingX < 0 ? -1 : 1);

    if (this.invulnMs > 0) {
      this.invulnMs -= dtMS;
      this.sprite.alpha = Math.sin((this.invulnMs / 1000) * Math.PI * 2 * FLASH_HZ) > 0 ? 0.35 : 1;
      if (this.invulnMs <= 0) this.sprite.alpha = 1;
    }
  }

  /** Take a hit. Returns true when this hit was lethal. */
  hurt(damage = 1): boolean {
    if (this.dead || this.invulnMs > 0) return false;
    this.hp = Math.max(0, this.hp - damage);
    this.invulnMs = INVULN_MS;
    this.onHpChange?.(this.hp, this.maxHp);
    if (this.hp === 0) {
      this.dead = true;
      this.sprite.alpha = 0.5;
      this.sprite.stop();
      return true;
    }
    return false;
  }

  reset() {
    this.hp = this.maxHp;
    this.dead = false;
    this.invulnMs = 0;
    this.sprite.alpha = 1;
    this.sprite.rotation = 0;
    this.sprite.play();
    this.onHpChange?.(this.hp, this.maxHp);
  }
}
