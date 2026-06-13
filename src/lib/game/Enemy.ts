import { AnimatedSprite } from 'pixi.js';
import { ELEMENT_COLORS } from './elements.js';
import type { EnemyAnims, EnemyKind, EnemyType } from './types.js';
import type { Element, Point } from '../draw/index.js';

/**
 * Per-kind tuning. Frames are 32x32 with the body in the middle; `radius` is
 * the world-px collision circle, `scale` the sprite blow-up (player is 96px).
 */
export const ENEMY_TYPES: Record<EnemyKind, EnemyType> = {
  skeleton1: { hp: 3, speed: 160, damage: 1, radius: 32, scale: 5, moveFps: 10, deathFps: 14 },
  skeleton2: { hp: 9, speed: 110, damage: 2, radius: 40, scale: 6.2, moveFps: 8, deathFps: 14 },
  vampire: { hp: 2, speed: 330, damage: 1, radius: 30, scale: 5, moveFps: 12, deathFps: 14 }
};

const HURT_FLASH_MS = 130;
const KNOCKBACK_DECAY = 6; // 1/s exponential decay of knockback velocity

// Enemies lurk darker than the witch. This is their *base* sprite tint, on top of
// which the entities-container ambient (World AMBIENT_ACTORS) still multiplies - so
// foes end up noticeably dimmer than the player and read as shapes in the dark
// until the witch's carried light, a spell's glow, or the red hurt-flash catches
// them. Lower toward 0x000000 for darker enemies, raise toward 0xffffff to match
// the player's brightness.
const ENEMY_TINT = 0x6a6a86; // ~42%, faint blue-violet to sit in the gloom

let nextId = 1;

/**
 * One enemy: an AnimatedSprite (movement strip while alive, death strip when
 * killed) plus the combat body. Steering/pathfinding lives in Enemies (it owns
 * the flow field); Enemy owns its own state machine: move -> dying -> gone.
 */
export class Enemy {
  id: number;
  kind: EnemyKind;
  anims: EnemyAnims;
  x: number;
  y: number;
  vx: number;
  vy: number;
  kbx: number;
  kby: number;
  hp: number;
  maxHp: number;
  speed: number;
  damage: number;
  radius: number;
  dying: boolean;
  dead: boolean;
  immortal: boolean;
  blessing: Element | null;
  baseTint: number;
  slowUntil: number;
  slowFactor: number;
  private _hurtMs: number;
  sprite: AnimatedSprite;

  /**
   * @param kind  ENEMY_TYPES key
   * @param anims sliced strips for this kind
   * @param x     world spawn
   * @param y     world spawn
   */
  constructor(kind: EnemyKind, anims: EnemyAnims, x: number, y: number, blessing: Element | null = null) {
    const t = ENEMY_TYPES[kind];
    this.id = nextId++;
    this.kind = kind;
    this.anims = anims;
    this.x = x;
    this.y = y;
    this.vx = 0;
    this.vy = 0;
    this.kbx = 0; // knockback impulse velocity, decays exponentially
    this.kby = 0;
    this.hp = t.hp;
    this.maxHp = t.hp;
    this.speed = t.speed;
    this.damage = t.damage;
    this.radius = t.radius;
    this.dying = false;
    this.dead = false; // fully gone, safe to remove
    this.immortal = false; // practice dummy: flinches but never falls (playground)
    this.blessing = blessing;
    this.baseTint = blessing ? ELEMENT_COLORS[blessing] : ENEMY_TINT;
    this.slowUntil = 0; // ms timestamp (game clock) while a slow zone holds it
    this.slowFactor = 1;
    this._hurtMs = 0;

    this.sprite = new AnimatedSprite(anims.move);
    this.sprite.anchor.set(0.5, 0.72); // origin near the feet
    this.sprite.scale.set(t.scale);
    this.sprite.animationSpeed = t.moveFps / 60;
    this.sprite.tint = this.baseTint; // blessing-tinted so spawn-gate alignment is visible
    this.sprite.play();
    this.sprite.position.set(x, y);
  }

  /** Apply damage with an optional knockback direction. Returns true on kill. */
  takeDamage(amount: number, dirX = 0, dirY = 0, knockback = 0): boolean {
    if (this.dying) return false;
    this.hp -= amount;
    this._hurtMs = HURT_FLASH_MS;
    this.sprite.tint = 0xff7060;
    if (knockback > 0) {
      const m = Math.hypot(dirX, dirY) || 1;
      this.kbx += (dirX / m) * knockback;
      this.kby += (dirY / m) * knockback;
    }
    if (this.immortal) {
      this.hp = this.maxHp; // a tireless practice dummy: it takes the hit, never drops
      return false;
    }
    if (this.hp <= 0) {
      this.die();
      return true;
    }
    return false;
  }

  die() {
    this.dying = true;
    const t = ENEMY_TYPES[this.kind];
    this.sprite.textures = this.anims.death;
    this.sprite.loop = false;
    this.sprite.animationSpeed = t.deathFps / 60;
    this.sprite.tint = this.baseTint; // clear the hurt-flash back to the blessing tint
    this.sprite.onComplete = () => {
      this.dead = true;
    };
    this.sprite.gotoAndPlay(0);
  }

  /**
   * Integrate one frame. `desired` is the unit steering direction from the
   * manager; movement is collision-resolved by the caller via moveTo.
   * Returns the wished move delta for this frame.
   */
  steer(desired: Point, dtMS: number, nowMs: number): { dx: number; dy: number } {
    if (this.dying) return { dx: 0, dy: 0 };
    const dt = dtMS / 1000;
    const slow = nowMs < this.slowUntil ? this.slowFactor : 1;
    this.vx = desired.x * this.speed * slow;
    this.vy = desired.y * this.speed * slow;
    // knockback rides on top and decays
    const decay = Math.exp(-KNOCKBACK_DECAY * dt);
    this.kbx *= decay;
    this.kby *= decay;
    return { dx: (this.vx + this.kbx) * dt, dy: (this.vy + this.kby) * dt };
  }

  /** Commit a resolved position and refresh the cosmetics. */
  moveTo(x: number, y: number, dtMS: number) {
    this.x = x;
    this.y = y;
    this.sprite.position.set(x, y);
    this.sprite.zIndex = y;
    if (this.vx) this.sprite.scale.x = Math.abs(this.sprite.scale.x) * (this.vx < 0 ? -1 : 1);
    if (this._hurtMs > 0) {
      this._hurtMs -= dtMS;
      if (this._hurtMs <= 0) this.sprite.tint = this.baseTint; // flash over -> back to blessing tint
    }
  }

  destroy() {
    this.sprite.destroy();
  }
}
