import { Container, Filter, Graphics } from 'pixi.js';
import { gameState } from './gameState.svelte.js';
import { progression } from './progression.svelte.js';
import { Gates } from './Gates.js';
import { ManaPickups } from './ManaPickups.js';
import { Tilemap } from './Tilemap.js';
import { waveComposition } from './Waves.js';
import { randomElement } from './elements.js';
import {
  buildDungeonRoomLevel,
  dungeonDoorPoint,
  dungeonEntryPoint,
  dungeonInscriptionPoints,
  dungeonMapSnapshot,
  generateDungeonMap,
  oppositeDirection,
  roomCenterPx
} from './dungeonMap.js';
import type { Application, Ticker } from 'pixi.js';
import type { World } from './World.js';
import type { Enemies, EnemyObjective } from './Enemies.js';
import type { Brush } from './Brush.js';
import type { SpellSystem } from './SpellSystem.js';
import type { DungeonDirection, DungeonMap, DungeonRoom, DungeonRoomType } from './dungeonMap.js';
import type { Enemy } from './Enemy.js';
import type { EnemyKind, Level } from './types.js';
import type { Dictionary, Point, SignEntry, Trace } from '../draw/index.js';

type RoomPhase = 'explore' | 'waiting' | 'active' | 'complete';

const DUNGEON_DIRECTIONS: readonly DungeonDirection[] = ['north', 'east', 'south', 'west'];
const STREAM_INTERVAL_MS = 140;
const START_SHAPE_MANA = 18;
const UPGRADE_SHAPE_MANA = 3;
const ROOM_COUNT = 9;
const MAX_ROOM_GATES = 4;
const EXIT_REACH = 124;
const EXIT_COOLDOWN_MS = 450;
const CORE_HP = 120;
const CORE_RADIUS = 48;
const CORE_AGGRO_RANGE = 300;
const INSCRIPTION_REACH = 96;
const DOOR_GATE_CLEARANCE_TILES = 2.4;

const EXIT_COLOR_OPEN = 0x7ee0a2;
const EXIT_COLOR_LOCKED = 0xd55a7b;
const EXIT_COLOR_OPEN_SOFT = 0xd9ffec;
const EXIT_COLOR_LOCKED_SOFT = 0xffd6e1;
const CORE_COLOR = 0x76d6ff;
const CORE_HP_COLOR = 0x74f08e;

interface PortalUniformResource {
  uniforms: {
    uTime: number;
    uOpen: number;
  };
}

interface PortalFilter extends Filter {
  resources: Filter['resources'] & {
    portalUniforms: PortalUniformResource;
  };
}

interface CoreUniformResource {
  uniforms: {
    uTime: number;
    uBroken: number;
    uComplete: number;
  };
}

interface CoreFilter extends Filter {
  resources: Filter['resources'] & {
    coreUniforms: CoreUniformResource;
  };
}

const FILTER_VERTEX = `
in vec2 aPosition;
out vec2 vTextureCoord;

uniform vec4 uOutputFrame;
uniform vec4 uOutputTexture;

vec4 filterVertexPosition(void) {
  vec2 position = aPosition * uOutputFrame.zw + uOutputFrame.xy;
  position.x = position.x * (2.0 / uOutputTexture.x) - 1.0;
  position.y = position.y * (2.0 * uOutputTexture.z / uOutputTexture.y) - uOutputTexture.z;
  return vec4(position, 0.0, 1.0);
}

void main(void) {
  gl_Position = filterVertexPosition();
  vTextureCoord = aPosition;
}
`;

const PORTAL_FRAGMENT = `
in vec2 vTextureCoord;
out vec4 finalColor;

uniform sampler2D uTexture;
uniform float uTime;
uniform float uOpen;

float ringWave(vec2 uv, float r) {
  float angle = atan(uv.y, uv.x);
  float spiral = sin(angle * 5.0 - uTime * 2.4 + r * 12.0);
  float current = sin((uv.x - uv.y) * 12.0 + uTime * 3.1);
  return spiral * 0.55 + current * 0.45;
}

void main(void) {
  vec4 mask = texture(uTexture, vTextureCoord);
  vec2 uv = vTextureCoord * 2.0 - 1.0;

  float r = length(uv);
  float circleMask = 1.0 - smoothstep(0.96, 1.02, r);
  float mouth = 1.0 - smoothstep(0.12, 1.04, r);
  float rim = smoothstep(0.54, 0.78, r) - smoothstep(0.82, 1.02, r);
  float wave = ringWave(uv, r);
  float shimmer = 0.55 + 0.45 * sin(wave * 2.0 + uTime * 1.7);

  vec3 lockedA = vec3(0.72, 0.12, 0.25);
  vec3 lockedB = vec3(1.0, 0.52, 0.68);
  vec3 openA = vec3(0.18, 0.92, 0.55);
  vec3 openB = vec3(0.78, 1.0, 0.92);
  vec3 low = mix(lockedA, openA, uOpen);
  vec3 high = mix(lockedB, openB, uOpen);
  vec3 color = mix(low, high, shimmer);

  float gate = mix(0.52, 1.0, uOpen);
  float alpha = mask.a * circleMask * gate * (0.26 + mouth * 0.5 + rim * 0.45);
  finalColor = vec4(color * (0.85 + rim * 0.85), alpha);
}
`;

const CORE_FRAGMENT = `
in vec2 vTextureCoord;
out vec4 finalColor;

uniform sampler2D uTexture;
uniform float uTime;
uniform float uBroken;
uniform float uComplete;

float waveLine(float v, float width) {
  return 1.0 - smoothstep(0.0, width, abs(v));
}

void main(void) {
  vec4 mask = texture(uTexture, vTextureCoord);
  vec2 uv = vTextureCoord * 2.0 - 1.0;
  float r = length(uv);
  float angle = atan(uv.y, uv.x);
  float circleMask = 1.0 - smoothstep(0.94, 1.0, r);

  float spin = angle + uTime * (0.7 + uComplete * 0.6);
  float spiralA = sin(spin * 4.0 + r * 12.0 - uTime * 2.0);
  float spiralB = sin(angle * 7.0 - r * 16.0 + uTime * 1.35);
  float veins = waveLine(spiralA + spiralB * 0.55, 0.2);
  float innerRing = waveLine(r - (0.38 + 0.05 * sin(uTime * 1.9)), 0.045);
  float outerRing = waveLine(r - 0.78, 0.035);
  float pulse = 0.55 + 0.45 * sin(uTime * 3.2 + r * 5.0);
  float core = 1.0 - smoothstep(0.04, 0.48, r);

  vec3 base = mix(vec3(0.05, 0.16, 0.27), vec3(0.06, 0.66, 0.78), pulse);
  vec3 live = base + vec3(0.32, 0.85, 0.92) * (veins * 0.36 + innerRing * 0.5 + outerRing * 0.45 + core * 0.35);
  vec3 complete = mix(live, vec3(0.18, 1.0, 0.55) + vec3(0.56, 1.0, 0.72) * (veins + innerRing), uComplete);
  vec3 broken = mix(complete, vec3(0.95, 0.14, 0.22) + vec3(1.0, 0.55, 0.34) * veins, uBroken);

  float alpha = mask.a * circleMask * (0.82 + 0.18 * pulse);
  finalColor = vec4(broken, alpha);
}
`;

function makePortalFilter(): PortalFilter {
  const filter = Filter.from({
    gl: { vertex: FILTER_VERTEX, fragment: PORTAL_FRAGMENT },
    resources: {
      portalUniforms: {
        uTime: { value: 0, type: 'f32' },
        uOpen: { value: 1, type: 'f32' }
      }
    }
  });
  filter.padding = 18;
  // Pixi wraps this named literal resource into a UniformGroup; this narrows the resource we just created.
  return filter as PortalFilter;
}

function makeCoreFilter(): CoreFilter {
  const filter = Filter.from({
    gl: { vertex: FILTER_VERTEX, fragment: CORE_FRAGMENT },
    resources: {
      coreUniforms: {
        uTime: { value: 0, type: 'f32' },
        uBroken: { value: 0, type: 'f32' },
        uComplete: { value: 0, type: 'f32' }
      }
    }
  });
  filter.padding = 10;
  // Pixi wraps this named literal resource into a UniformGroup; this narrows the resource we just created.
  return filter as CoreFilter;
}

function roomTypeLabel(type: DungeonRoomType): string {
  switch (type) {
    case 'core':
      return 'Core room';
    case 'sign':
      return 'Inscription room';
    case 'gates':
      return 'Gate room';
  }
}

function gateCountFor(room: DungeonRoom): number {
  return Math.min(MAX_ROOM_GATES, 1 + Math.floor(room.depth / 2));
}

function roomComposition(room: DungeonRoom): EnemyKind[] {
  const roster: EnemyKind[] = [];
  const wave = Math.max(1, room.depth + 1);
  for (const { kind, count } of waveComposition(wave)) {
    const scaled = room.type === 'core' ? Math.max(3, Math.ceil(count * 0.42)) : Math.max(4, Math.ceil(count * 0.55));
    for (let i = 0; i < scaled; i += 1) roster.push(kind);
  }
  return roster;
}

function shuffle<T>(items: T[]): T[] {
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

function directionAngle(dir: DungeonDirection): number {
  switch (dir) {
    case 'north':
      return -Math.PI / 2;
    case 'east':
      return 0;
    case 'south':
      return Math.PI / 2;
    case 'west':
      return Math.PI;
  }
}

class DungeonExitPortal {
  container: Container;
  private halo: Graphics;
  private surface: Graphics;
  private frame: Graphics;
  private runeWheel: Container;
  private seal: Container;
  private chevron: Graphics;
  private sparks: Graphics[] = [];
  private filter: PortalFilter;
  private unlocked: boolean;
  private openness: number;
  private time: number;

  constructor(dir: DungeonDirection, unlocked: boolean, seed: number) {
    this.unlocked = unlocked;
    this.openness = unlocked ? 1 : 0;
    this.time = seed * 0.001;
    this.container = new Container();
    this.container.rotation = directionAngle(dir);

    this.halo = new Graphics();
    this.halo.circle(0, 0, 78).fill({ color: 0xffffff, alpha: 0.24 });
    this.halo.blendMode = 'add';

    const shadow = new Graphics();
    shadow.circle(0, 0, 58).fill({ color: 0x09070e, alpha: 0.86 });
    shadow.circle(0, 0, 68).stroke({ width: 2, color: 0x09070e, alpha: 0.75 });

    this.filter = makePortalFilter();
    this.surface = new Graphics();
    this.surface.circle(0, 0, 56).fill({ color: 0xffffff, alpha: 1 });
    this.surface.blendMode = 'add';
    this.surface.filters = [this.filter];
    const surfaceMask = new Graphics();
    surfaceMask.circle(0, 0, 56).fill({ color: 0xffffff, alpha: 1 });
    this.surface.mask = surfaceMask;

    this.runeWheel = this.makeRuneWheel();

    this.frame = new Graphics();
    this.frame.circle(0, 0, 68).stroke({ width: 5, color: 0xffffff, alpha: 0.9 });
    this.frame.circle(0, 0, 46).stroke({ width: 2, color: 0xffffff, alpha: 0.38 });
    this.frame.circle(0, -68, 5).fill({ color: 0xffffff, alpha: 0.62 });
    this.frame.circle(68, 0, 5).fill({ color: 0xffffff, alpha: 0.62 });
    this.frame.circle(0, 68, 5).fill({ color: 0xffffff, alpha: 0.62 });
    this.frame.circle(-68, 0, 5).fill({ color: 0xffffff, alpha: 0.62 });

    this.seal = this.makeSeal();

    this.chevron = new Graphics();
    this.chevron.poly([82, 0, 50, -17, 56, 0, 50, 17]).fill({ color: 0xffffff, alpha: 0.94 });

    for (let i = 0; i < 7; i += 1) {
      const spark = new Graphics();
      spark.circle(0, 0, 4 + (i % 3)).fill({ color: 0xffffff, alpha: 0.82 });
      spark.blendMode = 'add';
      this.sparks.push(spark);
    }

    this.container.addChild(
      this.halo,
      shadow,
      this.surface,
      surfaceMask,
      this.runeWheel,
      this.frame,
      this.seal,
      this.chevron,
      ...this.sparks
    );
    this.applyState(0.5);
  }

  setUnlocked(unlocked: boolean) {
    this.unlocked = unlocked;
  }

  update(dtMS: number) {
    this.time += dtMS / 1000;
    const target = this.unlocked ? 1 : 0;
    this.openness += (target - this.openness) * Math.min(1, dtMS * 0.012);
    const pulse = 0.5 + 0.5 * Math.sin(this.time * 4.2);
    this.applyState(pulse);

    this.runeWheel.rotation = this.time * (this.unlocked ? 0.48 : -0.16);
    this.chevron.x = 2 + pulse * 5 * this.openness;

    this.filter.resources.portalUniforms.uniforms.uTime = this.time;
    this.filter.resources.portalUniforms.uniforms.uOpen = this.openness;

    for (let i = 0; i < this.sparks.length; i += 1) {
      const spark = this.sparks[i];
      if (!spark) continue;
      const orbit = this.time * (0.9 + i * 0.07) + i * 0.95;
      const wobble = Math.sin(this.time * 2.7 + i) * 5;
      spark.position.set(Math.cos(orbit) * (76 + wobble), Math.sin(orbit) * (76 + wobble));
      spark.alpha = (0.12 + this.openness * 0.72) * (0.55 + 0.45 * Math.sin(this.time * 5 + i));
      const scale = 0.72 + this.openness * 0.42 + pulse * 0.12;
      spark.scale.set(scale);
    }
  }

  destroy() {
    this.filter.destroy();
    this.container.destroy({ children: true });
  }

  private makeRuneWheel(): Container {
    const wheel = new Container();
    for (let i = 0; i < 12; i += 1) {
      const mark = new Graphics();
      mark.circle(66, 0, i % 3 === 0 ? 3 : 2).fill({ color: 0xffffff, alpha: i % 3 === 0 ? 0.62 : 0.34 });
      mark.rotation = (Math.PI * 2 * i) / 12;
      wheel.addChild(mark);
    }
    return wheel;
  }

  private makeSeal(): Container {
    const seal = new Container();
    const bandA = new Graphics();
    bandA.moveTo(-48, 0).lineTo(48, 0).stroke({ width: 7, color: 0xffffff, alpha: 0.76, cap: 'round' });
    bandA.rotation = 0.42;
    const bandB = new Graphics();
    bandB.moveTo(-48, 0).lineTo(48, 0).stroke({ width: 7, color: 0xffffff, alpha: 0.76, cap: 'round' });
    bandB.rotation = -0.42;
    const lock = new Graphics();
    lock.circle(0, -5, 14).stroke({ width: 3, color: 0xffffff, alpha: 0.75 });
    lock.circle(0, 8, 12).fill({ color: 0xffffff, alpha: 0.58 });
    seal.addChild(bandA, bandB, lock);
    return seal;
  }

  private applyState(pulse: number) {
    const color = this.unlocked ? EXIT_COLOR_OPEN : EXIT_COLOR_LOCKED;
    const soft = this.unlocked ? EXIT_COLOR_OPEN_SOFT : EXIT_COLOR_LOCKED_SOFT;
    this.halo.tint = color;
    this.halo.alpha = 0.16 + this.openness * 0.22 + pulse * (this.unlocked ? 0.2 : 0.06);
    this.surface.alpha = 0.46 + this.openness * 0.42 + pulse * 0.12;
    this.frame.tint = color;
    this.frame.alpha = 0.62 + this.openness * 0.28 + pulse * 0.1;
    this.runeWheel.tint = soft;
    this.runeWheel.alpha = 0.22 + this.openness * 0.48 + pulse * 0.12;
    this.seal.tint = EXIT_COLOR_LOCKED_SOFT;
    this.seal.alpha = Math.max(0, 0.92 - this.openness * 1.2);
    this.chevron.tint = soft;
    this.chevron.alpha = this.unlocked ? 0.72 + pulse * 0.28 : 0.22 + pulse * 0.14;
    const scale = this.unlocked ? 1 + pulse * 0.035 : 0.98 + pulse * 0.012;
    this.container.scale.set(scale);
  }
}

class ExitMarkers {
  private world: World;
  private layer: Container;
  private exits: { dir: DungeonDirection; targetId: number; portal: DungeonExitPortal }[] = [];
  private unlocked = false;

  constructor(world: World) {
    this.world = world;
    this.layer = new Container();
    world.cameraFront.addChildAt(this.layer, world.cameraFront.getChildIndex(world.entities));
  }

  setRoom(room: DungeonRoom, level: Level, unlocked: boolean) {
    this.clear();
    this.unlocked = unlocked;
    for (const dir of DUNGEON_DIRECTIONS) {
      const targetId = room.exits[dir];
      if (targetId === undefined) continue;
      const portal = new DungeonExitPortal(dir, unlocked, room.id * 97 + targetId * 37);
      const p = dungeonDoorPoint(level, dir);
      portal.container.position.set(p.x, p.y);
      this.layer.addChild(portal.container);
      this.exits.push({ dir, targetId, portal });
    }
  }

  setUnlocked(unlocked: boolean) {
    if (this.unlocked === unlocked) return;
    this.unlocked = unlocked;
    for (const exit of this.exits) {
      exit.portal.setUnlocked(unlocked);
    }
  }

  update(dtMS: number) {
    for (const exit of this.exits) {
      exit.portal.update(dtMS);
    }
  }

  exitAtPlayer(): { dir: DungeonDirection; targetId: number } | null {
    if (!this.unlocked) return null;
    for (const exit of this.exits) {
      const dx = this.world.worldX - exit.portal.container.x;
      const dy = this.world.worldY - exit.portal.container.y;
      if (dx * dx + dy * dy <= EXIT_REACH * EXIT_REACH) {
        return { dir: exit.dir, targetId: exit.targetId };
      }
    }
    return null;
  }

  private clear() {
    for (const exit of this.exits) exit.portal.destroy();
    this.exits = [];
  }

  destroy() {
    this.clear();
    this.layer.destroy({ children: true });
  }
}

class DungeonCore {
  hp = CORE_HP;
  maxHp = CORE_HP;
  private world: World;
  private container: Container;
  private glow: Graphics;
  private surface: Graphics;
  private hpRing: Graphics;
  private coreFilter: CoreFilter;
  private pulse = 0;
  private broken = false;
  private completed = false;
  private onBreak: () => void;

  constructor(world: World, at: Point, onBreak: () => void) {
    this.world = world;
    this.onBreak = onBreak;
    this.container = new Container();
    this.container.position.set(at.x, at.y);

    this.glow = new Graphics();
    this.glow.circle(0, 0, CORE_RADIUS * 1.9).fill({ color: 0xffffff, alpha: 0.24 });
    this.glow.blendMode = 'add';
    this.glow.tint = CORE_COLOR;

    this.coreFilter = makeCoreFilter();
    this.surface = new Graphics();
    this.surface.circle(0, 0, CORE_RADIUS - 6).fill({ color: 0xffffff, alpha: 1 });
    this.surface.filters = [this.coreFilter];
    const surfaceMask = new Graphics();
    surfaceMask.circle(0, 0, CORE_RADIUS - 6).fill({ color: 0xffffff, alpha: 1 });
    this.surface.mask = surfaceMask;

    const shell = new Graphics();
    shell.circle(0, 0, CORE_RADIUS).fill({ color: 0x071220, alpha: 0.96 });
    shell.circle(0, 0, CORE_RADIUS).stroke({ width: 5, color: CORE_COLOR, alpha: 0.92 });
    shell.circle(0, 0, CORE_RADIUS - 14).stroke({ width: 2, color: 0xb9f2ff, alpha: 0.28 });

    const sigil = new Graphics();
    sigil.circle(0, 0, 13).fill({ color: 0xeaffff, alpha: 0.78 });
    sigil.circle(0, 0, 24).stroke({ width: 3, color: 0xb9f2ff, alpha: 0.5 });
    for (let i = 0; i < 3; i += 1) {
      const a = (Math.PI * 2 * i) / 3 - Math.PI / 2;
      const b = a + Math.PI;
      sigil
        .moveTo(Math.cos(a) * 12, Math.sin(a) * 12)
        .lineTo(Math.cos(b) * 34, Math.sin(b) * 34)
        .stroke({ width: 3, color: 0xeaffff, alpha: 0.48, cap: 'round' });
    }

    this.hpRing = new Graphics();
    this.container.addChild(this.glow, shell, this.surface, surfaceMask, sigil, this.hpRing);
    this.redrawHp();
    world.cameraFront.addChildAt(this.container, world.cameraFront.getChildIndex(world.entities));
    gameState.setDungeonCore(this.hp, this.maxHp);
  }

  objective(): EnemyObjective {
    const core = this;
    return {
      x: this.container.x,
      y: this.container.y,
      radius: CORE_RADIUS,
      aggroRange: CORE_AGGRO_RANGE,
      hitCooldownMs: 850,
      get active() {
        return !core.broken && !core.completed;
      },
      onDamage(amount: number, enemy: Enemy) {
        core.damage(amount, enemy);
      }
    };
  }

  damage(amount: number, _enemy: Enemy) {
    if (this.broken || this.completed) return;
    this.hp = Math.max(0, this.hp - amount);
    this.container.scale.set(1.08);
    this.redrawHp();
    gameState.setDungeonCore(this.hp, this.maxHp);
    if (this.hp === 0) {
      this.broken = true;
      this.glow.tint = 0xff5d6c;
      this.onBreak();
    }
  }

  complete() {
    this.completed = true;
    this.glow.tint = EXIT_COLOR_OPEN;
    this.redrawHp();
  }

  update(dtMS: number) {
    this.pulse += dtMS;
    const pulse = 0.5 + 0.5 * Math.sin(this.pulse * 0.004);
    this.glow.alpha = (this.broken ? 0.1 : 0.2) + pulse * 0.12;
    this.surface.alpha = this.broken ? 0.72 : 0.9 + pulse * 0.1;
    this.coreFilter.resources.coreUniforms.uniforms.uTime = this.pulse / 1000;
    this.coreFilter.resources.coreUniforms.uniforms.uBroken = this.broken ? 1 : 0;
    this.coreFilter.resources.coreUniforms.uniforms.uComplete = this.completed ? 1 : 0;
    const targetScale = this.completed ? 1.05 : 1;
    const next = this.container.scale.x + (targetScale - this.container.scale.x) * 0.12;
    this.container.scale.set(next);
  }

  private redrawHp() {
    this.hpRing.clear();
    const frac = this.maxHp > 0 ? this.hp / this.maxHp : 0;
    const color = this.broken ? 0xff6b6b : CORE_HP_COLOR;
    this.hpRing
      .arc(0, 0, CORE_RADIUS + 12, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac)
      .stroke({ width: 6, color, alpha: 0.95, cap: 'round' });
  }

  destroy() {
    this.coreFilter.destroy();
    this.container.destroy({ children: true });
  }
}

class SignInscription {
  private world: World;
  private sign: SignEntry;
  private center: Point;
  private learned = false;
  private onLearn: (sign: SignEntry) => void;

  constructor(world: World, brush: Brush, sign: SignEntry, level: Level, onLearn: (sign: SignEntry) => void) {
    this.world = world;
    this.sign = sign;
    this.onLearn = onLearn;
    const points = dungeonInscriptionPoints(level, sign.nodePattern);
    this.center = this.averagePoint(points.length ? points : [roomCenterPx(level)]);
    brush.addFloorTrace(points);
  }

  update(_dtMS: number) {
    if (this.learned) return;
    const dx = this.world.worldX - this.center.x;
    const dy = this.world.worldY - this.center.y;
    if (dx * dx + dy * dy <= INSCRIPTION_REACH * INSCRIPTION_REACH) {
      this.learned = true;
      progression.discover(this.sign.id);
      this.onLearn(this.sign);
    }
  }

  private averagePoint(points: readonly Point[]): Point {
    const total = points.reduce(
      (sum, point) => ({
        x: sum.x + point.x,
        y: sum.y + point.y
      }),
      { x: 0, y: 0 }
    );
    return { x: total.x / points.length, y: total.y / points.length };
  }

  destroy() {}
}

export class Dungeon {
  private app: Application;
  private world: World;
  private enemies: Enemies;
  private brush: Brush;
  private spells: SpellSystem;
  private signs: SignEntry[];
  private map: DungeonMap;
  private currentRoomId = 0;
  /** Hand-drawn ink the player left in each room, keyed by room id, restored on return. */
  private savedInk = new Map<number, Trace[]>();
  private phase: RoomPhase = 'explore';
  private gates: Gates;
  private pickups: ManaPickups;
  private exits: ExitMarkers;
  private core: DungeonCore | null = null;
  private inscription: SignInscription | null = null;
  private queue: EnemyKind[] = [];
  private streamMs = 0;
  private exitCooldownMs = 0;
  private _tick: (ticker: Ticker) => void;

  constructor(app: Application, world: World, enemies: Enemies, brush: Brush, dictionary: Dictionary, spells: SpellSystem) {
    this.app = app;
    this.world = world;
    this.enemies = enemies;
    this.brush = brush;
    this.spells = spells;
    this.signs = dictionary.signs ?? [];
    this.map = generateDungeonMap({ roomCount: ROOM_COUNT, signIds: this.signs.map((s) => s.id) });
    this.gates = new Gates(app, world);
    this.pickups = new ManaPickups(app, world, () => {
      this.brush.addMaxMana(UPGRADE_SHAPE_MANA);
      gameState.setDungeonPhase(this.phase, 'Room reward collected');
    });
    this.exits = new ExitMarkers(world);
    this.brush.configureMana(START_SHAPE_MANA, { mode: 'shape' });
    this.brush.onCast = () => this.onPlayerCast();
    this.enemies.spawning = false;
    this.reset();

    this._tick = (ticker) => this.update(ticker);
    app.ticker.add(this._tick);
  }

  reset() {
    this.map = generateDungeonMap({ roomCount: ROOM_COUNT, signIds: this.signs.map((s) => s.id) });
    this.currentRoomId = this.map.startId;
    this.brush.resetMana();
    this.savedInk.clear(); // a fresh dungeon forgets every prior room's drawings
    this.loadRoom(this.map.startId, null);
  }

  private get room(): DungeonRoom {
    const room = this.map.rooms[this.currentRoomId];
    if (!room) throw new Error(`missing dungeon room ${this.currentRoomId}`);
    return room;
  }

  private loadRoom(id: number, enteredFrom: DungeonDirection | null) {
    const room = this.map.rooms[id];
    if (!room) return;
    // Persist the leaving room's hand-drawn ink before it is cleared, so it
    // reappears on return. (Skip the initial load, where id === current room.)
    if (id !== this.currentRoomId) this.savedInk.set(this.currentRoomId, this.brush.exportStrokes());
    this.clearRoomRuntime();
    this.currentRoomId = id;
    room.explored = true;
    this.phase = room.completed ? 'complete' : room.type === 'sign' ? 'explore' : 'waiting';
    this.queue = [];
    this.streamMs = 0;
    this.exitCooldownMs = EXIT_COOLDOWN_MS;

    this.enemies.reset();
    this.enemies.spawning = false;
    this.enemies.setObjective(null);
    this.brush.clearAll();

    const level = buildDungeonRoomLevel(room);
    this.world.setTilemap(new Tilemap(this.world.assets, level));
    const spawn = dungeonEntryPoint(level, enteredFrom);
    this.world.worldX = spawn.x;
    this.world.worldY = spawn.y;
    this.world.updateCamera();

    if (room.type === 'core' && !room.completed) {
      this.core = new DungeonCore(this.world, roomCenterPx(level), () => this.failCoreRoom());
      this.enemies.setObjective(this.core.objective());
    }
    if (room.type === 'sign' && !room.completed) {
      const sign = this.signFor(room);
      if (sign) {
        this.inscription = new SignInscription(this.world, this.brush, sign, level, (learned) => {
          room.completed = true;
          this.phase = 'complete';
          this.exits.setUnlocked(true);
          this.publishMapStatus();
          gameState.setDungeonPhase('complete', `Learned ${learned.displayName}`);
        });
      } else {
        room.completed = true;
        this.phase = 'complete';
      }
    }
    if ((room.type === 'gates' || room.type === 'core') && !room.completed) {
      const center = roomCenterPx(level);
      const doorClearance = level.tileSize * level.scale * DOOR_GATE_CLEARANCE_TILES;
      const avoid = DUNGEON_DIRECTIONS.flatMap((dir) => {
        if (room.exits[dir] === undefined) return [];
        const p = dungeonDoorPoint(level, dir);
        return [{ x: p.x, y: p.y, minDist: doorClearance }];
      });
      if (room.type === 'core') {
        avoid.push({ x: center.x, y: center.y, minDist: level.tileSize * level.scale * 7 });
      }
      this.gates.arm(gateCountFor(room), {
        avoid
      });
    }

    // Restore any ink the player left in this room on a prior visit, laid over the
    // fresh room. A sign room's freshly-seeded inscription is already part of the
    // snapshot, so this brings that back too.
    const savedInk = this.savedInk.get(id);
    if (savedInk) this.brush.restoreStrokes(savedInk);

    this.exits.setRoom(room, level, this.exitsUnlocked());
    this.publishRoomStatus();
  }

  private signFor(room: DungeonRoom): SignEntry | null {
    if (!this.signs.length) return null;
    if (room.signId) {
      return this.signs.find((sign) => sign.id === room.signId) ?? this.signs[0] ?? null;
    }
    return this.signs[room.id % this.signs.length] ?? null;
  }

  private exitsUnlocked(): boolean {
    return this.phase === 'complete' || this.phase === 'explore';
  }

  private onPlayerCast() {
    if (this.phase !== 'waiting' || this.world.player.dead) return;
    this.startRoomCombat();
  }

  private startRoomCombat() {
    this.phase = 'active';
    this.queue = shuffle(roomComposition(this.room));
    this.streamMs = 0;
    this.exits.setUnlocked(false);
    gameState.setDungeonPhase('active', 'Gates awake');
    gameState.setDungeonEnemiesLeft(this.queue.length);
  }

  private update(ticker: Ticker) {
    const dtMS = ticker.deltaMS;
    this.gates.update(dtMS);
    this.pickups.update(dtMS);
    this.exits.update(dtMS);
    this.core?.update(dtMS);
    this.inscription?.update(dtMS);
    this.exitCooldownMs = Math.max(0, this.exitCooldownMs - dtMS);

    if (this.world.player.dead) return;

    if (this.phase === 'active') {
      this.streamSpawns(dtMS);
      const left = this.queue.length + this.aliveCount();
      gameState.setDungeonEnemiesLeft(left);
      if (left === 0) this.completeCombatRoom();
    }

    if (this.exitCooldownMs <= 0 && this.exitsUnlocked()) {
      const exit = this.exits.exitAtPlayer();
      if (exit) this.loadRoom(exit.targetId, oppositeDirection(exit.dir));
    }
  }

  private streamSpawns(dtMS: number) {
    this.streamMs -= dtMS;
    if (this.streamMs > 0 || this.queue.length === 0) return;
    for (let i = 0; i < this.gates.activeCount; i += 1) {
      const kind = this.queue.shift();
      if (kind === undefined) break;
      const fallback = { x: this.world.worldX, y: this.world.worldY, element: randomElement() };
      const p = this.gates.nextSpawn() ?? fallback;
      this.enemies.spawn(kind, p.x, p.y, p.element);
    }
    this.streamMs = STREAM_INTERVAL_MS;
  }

  private aliveCount(): number {
    let n = 0;
    for (const e of this.enemies.list) if (!e.dying) n += 1;
    return n;
  }

  private completeCombatRoom() {
    const room = this.room;
    room.completed = true;
    this.phase = 'complete';
    this.publishMapStatus();
    this.enemies.setObjective(null);
    this.brush.fadeOutCasts();
    this.core?.complete();
    this.gates.reset();
    const level = this.world.tilemap?.level;
    if (level) {
      const center = roomCenterPx(level);
      this.pickups.dropAt([{ cx: center.x, cy: center.y }]);
    }
    this.exits.setUnlocked(true);
    gameState.setDungeonPhase('complete', 'Doors open');
    gameState.setDungeonEnemiesLeft(0);
  }

  private failCoreRoom() {
    gameState.setDungeonPhase('active', 'Core shattered');
    this.world.player.dead = true;
    this.world.player.sprite.alpha = 0.5;
    gameState.setGameOver(true);
  }

  private publishRoomStatus() {
    const room = this.room;
    gameState.setDungeonRoom(room.id + 1, this.map.rooms.length, room.type);
    this.publishMapStatus();
    gameState.setDungeonEnemiesLeft(0);
    if (room.type !== 'core' || room.completed) gameState.clearDungeonCore();
    switch (this.phase) {
      case 'explore':
        gameState.setDungeonPhase('explore', room.type === 'sign' ? 'Read the floor sign' : roomTypeLabel(room.type));
        break;
      case 'waiting':
        gameState.setDungeonPhase('waiting', 'Doors sealed - cast to wake the gates');
        break;
      case 'active':
        gameState.setDungeonPhase('active', 'Gates awake');
        break;
      case 'complete':
        gameState.setDungeonPhase('complete', 'Doors open');
        break;
    }
  }

  private publishMapStatus() {
    const { rooms, links } = dungeonMapSnapshot(this.map, this.currentRoomId);
    gameState.setDungeonMap(rooms, links);
  }

  private clearRoomRuntime() {
    this.spells.clearTowers(); // spell towers belong to the room being left - don't carry them over
    this.gates.reset();
    this.pickups.reset();
    this.core?.destroy();
    this.core = null;
    this.inscription?.destroy();
    this.inscription = null;
    gameState.clearDungeonCore();
  }

  destroy() {
    this.app.ticker.remove(this._tick);
    if (this.brush.onCast) this.brush.onCast = undefined;
    this.enemies.setObjective(null);
    this.clearRoomRuntime();
    this.gates.destroy();
    this.pickups.destroy();
    this.exits.destroy();
  }
}
