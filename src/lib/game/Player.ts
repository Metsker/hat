import { AnimatedSprite } from 'pixi.js';
import type { GameAssets } from './types.js';

export const PLAYER_RADIUS = 28; // world px; collision circle around the feet
export const PLAYER_SCALE = 6; // 16px source frames -> 96px on screen (one tile)

const IDLE_FPS = 5;
const BOB_HZ = 7; // walking wobble speed
const BOB_RAD = 0.07; // walking wobble amplitude (radians)
const INVULN_MS = 900; // grace window after taking a hit
const FLASH_HZ = 12; // invulnerability blink rate

// Casting cosmetics: while the player draws or erases on the lattice the witch
// strikes a pose so the action reads on her body, not just on the ink. Drawing
// is a slow channelling sway with a gentle vertical breath and a warm amber glow
// (matching the ink); erasing is a quick scrub-shake with a cool red glow
// (matching the eraser cursor). All procedural - no extra sprite frames.
const CAST_SWAY_HZ = 1.3; // draw: slow channelling tilt
const CAST_SWAY_RAD = 0.06; // draw: tilt amplitude (radians)
const CAST_BREATHE_HZ = 1.7; // draw: vertical breathing rate
const CAST_BREATHE = 0.05; // draw: breathing depth (fraction of height)
const ERASE_SHAKE_HZ = 11; // erase: fast scrub wobble
const ERASE_SHAKE_RAD = 0.05; // erase: wobble amplitude (radians)
const CAST_GLOW_HZ = 2.5; // tint-pulse rate (both modes)
const DRAW_TINT = 0xffce85; // warm amber the witch flushes toward while drawing
const ERASE_TINT = 0xff9a9a; // cool red the witch flushes toward while erasing

// Cast release flourish: a one-shot punch when a spell is activated (SPACE arms
// the prepared seals in waves). It overlays whatever pose she holds - a quick
// swell + recoil tilt + bright flash that rises then settles over CAST_PULSE_MS.
const CAST_PULSE_MS = 360; // duration of the release flourish
const CAST_PULSE_SCALE = 0.3; // extra scale at the peak of the punch
const CAST_PULSE_SPIN = 0.24; // radians of recoil tilt at the peak
const CAST_PULSE_TINT = 0xfff0c0; // bright gold the flash flushes toward

/** Blend two packed RGB colours (0xRRGGBB) by t in [0,1]. */
function lerpColor(a: number, b: number, t: number): number {
  const ar = (a >> 16) & 0xff;
  const ag = (a >> 8) & 0xff;
  const ab = a & 0xff;
  const r = Math.round(ar + (((b >> 16) & 0xff) - ar) * t);
  const g = Math.round(ag + (((b >> 8) & 0xff) - ag) * t);
  const bl = Math.round(ab + ((b & 0xff) - ab) * t);
  return (r << 16) | (g << 8) | bl;
}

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
  /** Current lattice action, driven by the Brush, that colours her pose. */
  casting: 'draw' | 'erase' | null;
  private _bobT: number;
  private _castT: number;
  private _pulseMs: number; // ms left in a cast-release flourish, or 0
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
    this.casting = null;
    this._bobT = 0;
    this._castT = 0;
    this._pulseMs = 0;
    this.onHpChange = null;
  }

  /** Tell the witch what she's doing on the lattice (draw / erase / nothing). */
  setCasting(mode: 'draw' | 'erase' | null) {
    this.casting = mode;
  }

  /** Kick off the one-shot cast-release flourish (a spell was just activated). */
  castPulse() {
    if (this.dead) return; // a fallen witch casts nothing
    this._pulseMs = CAST_PULSE_MS;
  }

  /** Per-frame cosmetics: facing flip, walk wobble, casting pose, invuln blink. */
  update(dtMS: number, moving: boolean) {
    const casting = this.dead ? null : this.casting; // a fallen witch strikes no pose
    this._castT = casting ? this._castT + dtMS / 1000 : 0;

    this.sprite.scale.x = PLAYER_SCALE * (this.facingX < 0 ? -1 : 1); // facing flip

    // Rotation: the walk wobble wins while moving; otherwise a casting sway/scrub;
    // otherwise upright. So you can draw while standing and still see the pose.
    if (moving) {
      this._bobT += dtMS / 1000;
      this.sprite.rotation = Math.sin(this._bobT * Math.PI * 2 * BOB_HZ) * BOB_RAD;
    } else if (casting === 'draw') {
      this.sprite.rotation = Math.sin(this._castT * Math.PI * 2 * CAST_SWAY_HZ) * CAST_SWAY_RAD;
    } else if (casting === 'erase') {
      this.sprite.rotation = Math.sin(this._castT * Math.PI * 2 * ERASE_SHAKE_HZ) * ERASE_SHAKE_RAD;
    } else {
      this.sprite.rotation = 0;
    }

    // Gentle vertical breath while channelling a draw (grows from the feet up).
    const breathe =
      casting === 'draw' ? 1 + Math.sin(this._castT * Math.PI * 2 * CAST_BREATHE_HZ) * CAST_BREATHE : 1;
    this.sprite.scale.y = PLAYER_SCALE * breathe;

    // Tint: flush toward the action's colour, pulsing; back to white when idle.
    if (casting) {
      const pulse = 0.4 + 0.35 * Math.sin(this._castT * Math.PI * 2 * CAST_GLOW_HZ);
      this.sprite.tint = lerpColor(0xffffff, casting === 'draw' ? DRAW_TINT : ERASE_TINT, pulse);
    } else {
      this.sprite.tint = 0xffffff;
    }

    // Cast release flourish: a one-shot swell + recoil + gold flash that rises and
    // settles, layered over the base pose above (so it reads while moving or still).
    if (this._pulseMs > 0) {
      this._pulseMs = Math.max(0, this._pulseMs - dtMS);
      const punch = Math.sin((1 - this._pulseMs / CAST_PULSE_MS) * Math.PI); // 0 -> 1 -> 0
      const swell = 1 + punch * CAST_PULSE_SCALE;
      this.sprite.scale.x *= swell; // keeps the facing sign already baked in
      this.sprite.scale.y *= swell;
      this.sprite.rotation += punch * CAST_PULSE_SPIN * (this.facingX < 0 ? -1 : 1);
      this.sprite.tint = lerpColor(this.sprite.tint, CAST_PULSE_TINT, punch);
    }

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
    this.casting = null;
    this._castT = 0;
    this._pulseMs = 0;
    this.sprite.alpha = 1;
    this.sprite.rotation = 0;
    this.sprite.tint = 0xffffff;
    this.sprite.scale.set(PLAYER_SCALE);
    this.sprite.play();
    this.onHpChange?.(this.hp, this.maxHp);
  }
}
