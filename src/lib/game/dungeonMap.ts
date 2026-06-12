import type { Level } from './types.js';
import type { Point } from '../draw/index.js';

export type DungeonRoomType = 'gates' | 'core' | 'sign';
export type DungeonDirection = 'north' | 'east' | 'south' | 'west';

export interface DungeonRoom {
  id: number;
  x: number;
  y: number;
  depth: number;
  type: DungeonRoomType;
  exits: Partial<Record<DungeonDirection, number>>;
  explored: boolean;
  completed: boolean;
  signId: string | null;
}

export interface DungeonMap {
  rooms: DungeonRoom[];
  startId: number;
}

export interface DungeonMapRoomSnapshot {
  id: number;
  x: number;
  y: number;
  type: DungeonRoomType;
  explored: boolean;
  completed: boolean;
  current: boolean;
}

export interface DungeonMapLinkSnapshot {
  from: number;
  to: number;
  explored: boolean;
}

export interface DungeonTilePoint {
  tx: number;
  ty: number;
}

interface GenerateDungeonOptions {
  roomCount?: number;
  seed?: number;
  signIds?: readonly string[];
}

const DEFAULT_ROOM_COUNT = 8;
const TILE_SIZE = 16;
const SCALE = 6;
const ROOM_WIDTH = 22;
const ROOM_HEIGHT = 17;
const DOOR_WALL_INSET_TILES = 0.5;
const CORE_DECOR_CLEARANCE_TILES = 1.35;
const ROOM_ROWS: string[] = [
  '######################',
  '#....................#',
  '#....................#',
  '#....................#',
  '#.......##....##.....#',
  '#....................#',
  '#....................#',
  '#....................#',
  '#....##........##....#',
  '#....................#',
  '#....................#',
  '#....................#',
  '#.......##....##.....#',
  '#....................#',
  '#....................#',
  '#....................#',
  '######################'
];

const ROOM_DECOR = [
  { t: 91, x: 4, y: 1 },
  { t: 91, x: 10, y: 1 },
  { t: 91, x: 16, y: 1 },
  { t: 77, x: 3, y: 11 },
  { t: 64, x: 15, y: 6 },
  { t: 49, x: 8, y: 14 },
  { t: 59, x: 18, y: 12 }
] as const;

const DIRS: ReadonlyArray<{ dir: DungeonDirection; dx: number; dy: number; opposite: DungeonDirection }> = [
  { dir: 'north', dx: 0, dy: -1, opposite: 'south' },
  { dir: 'east', dx: 1, dy: 0, opposite: 'west' },
  { dir: 'south', dx: 0, dy: 1, opposite: 'north' },
  { dir: 'west', dx: -1, dy: 0, opposite: 'east' }
];

function makeRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function coordKey(x: number, y: number): string {
  return `${x},${y}`;
}

function shuffledDirs(rng: () => number): typeof DIRS {
  const dirs = [...DIRS];
  for (let i = dirs.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [dirs[i], dirs[j]] = [dirs[j], dirs[i]];
  }
  return dirs;
}

function pickType(index: number, rng: () => number): DungeonRoomType {
  if (index === 0) return 'sign';
  if (index % 4 === 0) return 'sign';
  if (index % 3 === 0 || rng() < 0.22) return 'core';
  return 'gates';
}

function roomDepth(rooms: DungeonRoom[], room: Pick<DungeonRoom, 'exits'>): number {
  const neighbours = Object.values(room.exits)
    .map((id) => (id === undefined ? null : rooms[id]))
    .filter((r): r is DungeonRoom => r !== null);
  return neighbours.reduce((max, r) => Math.max(max, r.depth + 1), 0);
}

export function oppositeDirection(dir: DungeonDirection): DungeonDirection {
  return DIRS.find((d) => d.dir === dir)?.opposite ?? 'south';
}

export function generateDungeonMap({
  roomCount = DEFAULT_ROOM_COUNT,
  seed = Date.now(),
  signIds = []
}: GenerateDungeonOptions = {}): DungeonMap {
  const count = Math.max(1, Math.floor(roomCount));
  const rng = makeRng(seed);
  const rooms: DungeonRoom[] = [
    {
      id: 0,
      x: 0,
      y: 0,
      depth: 0,
      type: 'sign',
      exits: {},
      explored: false,
      completed: false,
      signId: signIds[0] ?? null
    }
  ];
  const occupied = new Map<string, number>([[coordKey(0, 0), 0]]);

  for (let id = 1; id < count; id += 1) {
    let placed = false;
    for (let attempt = 0; attempt < 120 && !placed; attempt += 1) {
      const from = rooms[Math.floor(rng() * rooms.length)];
      if (!from) continue;
      for (const d of shuffledDirs(rng)) {
        const x = from.x + d.dx;
        const y = from.y + d.dy;
        if (occupied.has(coordKey(x, y))) continue;
        const exits: Partial<Record<DungeonDirection, number>> = { [d.opposite]: from.id };
        const type = pickType(id, rng);
        const room: DungeonRoom = {
          id,
          x,
          y,
          depth: roomDepth(rooms, { exits }),
          type,
          exits,
          explored: false,
          completed: false,
          signId: type === 'sign' && signIds.length > 0 ? signIds[id % signIds.length] : null
        };
        rooms.push(room);
        from.exits[d.dir] = id;
        occupied.set(coordKey(x, y), id);
        placed = true;
        break;
      }
    }
    if (!placed) break;
  }

  return { rooms, startId: 0 };
}

export function dungeonMapSnapshot(map: DungeonMap, currentId: number): {
  rooms: DungeonMapRoomSnapshot[];
  links: DungeonMapLinkSnapshot[];
} {
  const rooms = map.rooms.map((room) => ({
    id: room.id,
    x: room.x,
    y: room.y,
    type: room.type,
    explored: room.explored,
    completed: room.completed,
    current: room.id === currentId
  }));
  const links: DungeonMapLinkSnapshot[] = [];
  for (const room of map.rooms) {
    for (const targetId of Object.values(room.exits)) {
      if (targetId === undefined || targetId <= room.id) continue;
      const target = map.rooms[targetId];
      if (!target) continue;
      links.push({
        from: room.id,
        to: target.id,
        explored: room.explored && target.explored
      });
    }
  }
  return { rooms, links };
}

export function buildDungeonRoomLevel(room: DungeonRoom): Level {
  const decor =
    room.type === 'core'
      ? ROOM_DECOR.filter((d) => !decorOverlapsCoreReserve(d))
      : ROOM_DECOR;
  return {
    name: `dungeon-${room.id}-${room.type}`,
    tileSize: TILE_SIZE,
    scale: SCALE,
    width: ROOM_WIDTH,
    height: ROOM_HEIGHT,
    spawn: { x: Math.floor(ROOM_WIDTH / 2), y: Math.floor(ROOM_HEIGHT / 2) },
    rows: ROOM_ROWS,
    decor: decor.map((d) => ({ ...d }))
  };
}

export function roomCenterPx(level: Pick<Level, 'tileSize' | 'scale' | 'width' | 'height'>): { x: number; y: number } {
  const t = level.tileSize * level.scale;
  return { x: (level.width / 2) * t, y: (level.height / 2) * t };
}

function decorOverlapsCoreReserve(decor: (typeof ROOM_DECOR)[number]): boolean {
  const cx = ROOM_WIDTH / 2;
  const cy = ROOM_HEIGHT / 2;
  const nearestX = Math.max(decor.x, Math.min(cx, decor.x + 1));
  const nearestY = Math.max(decor.y, Math.min(cy, decor.y + 1));
  const dx = cx - nearestX;
  const dy = cy - nearestY;
  return dx * dx + dy * dy <= CORE_DECOR_CLEARANCE_TILES * CORE_DECOR_CLEARANCE_TILES;
}

export function dungeonDoorPoint(level: Pick<Level, 'tileSize' | 'scale' | 'width' | 'height'>, dir: DungeonDirection): Point {
  const t = level.tileSize * level.scale;
  const midX = (level.width / 2) * t;
  const midY = (level.height / 2) * t;
  switch (dir) {
    case 'north':
      return { x: midX, y: DOOR_WALL_INSET_TILES * t };
    case 'east':
      return { x: (level.width - DOOR_WALL_INSET_TILES) * t, y: midY };
    case 'south':
      return { x: midX, y: (level.height - DOOR_WALL_INSET_TILES) * t };
    case 'west':
      return { x: DOOR_WALL_INSET_TILES * t, y: midY };
  }
}

export function isDungeonFloorTile(level: Pick<Level, 'width' | 'height' | 'rows'>, tx: number, ty: number): boolean {
  if (tx < 0 || ty < 0 || tx >= level.width || ty >= level.height) return false;
  return level.rows[ty]?.[tx] === '.';
}

function nearestFloorTile(level: Level, desiredX: number, desiredY: number): { tx: number; ty: number } {
  let best: { tx: number; ty: number; d2: number } | null = null;
  for (let ty = 0; ty < level.height; ty += 1) {
    for (let tx = 0; tx < level.width; tx += 1) {
      if (!isDungeonFloorTile(level, tx, ty)) continue;
      const dx = tx - desiredX;
      const dy = ty - desiredY;
      const d2 = dx * dx + dy * dy;
      if (!best || d2 < best.d2) best = { tx, ty, d2 };
    }
  }
  return (
    best ?? {
      tx: Math.max(0, Math.min(level.width - 1, desiredX)),
      ty: Math.max(0, Math.min(level.height - 1, desiredY))
    }
  );
}

export function dungeonEntryPoint(level: Level, from: DungeonDirection | null): Point {
  const desired = (() => {
    switch (from) {
      case null:
        return { tx: Math.floor(level.spawn.x), ty: Math.floor(level.spawn.y) };
      case 'north':
        return { tx: Math.floor(level.width / 2), ty: 3 };
      case 'east':
        return { tx: level.width - 4, ty: Math.floor(level.height / 2) };
      case 'south':
        return { tx: Math.floor(level.width / 2), ty: level.height - 4 };
      case 'west':
        return { tx: 3, ty: Math.floor(level.height / 2) };
    }
  })();
  const safe = nearestFloorTile(level, desired.tx, desired.ty);
  const t = level.tileSize * level.scale;
  return { x: (safe.tx + 0.5) * t, y: (safe.ty + 0.5) * t };
}

function normalizedPatternNodes(pattern: readonly (readonly number[])[]): { c: number; r: number }[] {
  const nodes: { c: number; r: number }[] = [];
  for (const node of pattern) {
    const c = node[0];
    const r = node[1];
    if (typeof c !== 'number' || typeof r !== 'number') continue;
    nodes.push({ c, r });
  }
  return nodes;
}

export function tileCenterPoint(level: Pick<Level, 'tileSize' | 'scale'>, tile: DungeonTilePoint): Point {
  const t = level.tileSize * level.scale;
  return { x: (tile.tx + 0.5) * t, y: (tile.ty + 0.5) * t };
}

export function dungeonInscriptionTiles(level: Level, pattern: readonly (readonly number[])[]): DungeonTilePoint[] {
  const nodes = normalizedPatternNodes(pattern);
  if (nodes.length === 0) return [];

  let minC = Infinity;
  let minR = Infinity;
  let maxC = -Infinity;
  let maxR = -Infinity;
  for (const node of nodes) {
    minC = Math.min(minC, node.c);
    minR = Math.min(minR, node.r);
    maxC = Math.max(maxC, node.c);
    maxR = Math.max(maxR, node.r);
  }

  const offsets = nodes.map((node) => ({ dc: node.c - minC, dr: node.r - minR }));
  const patternWidth = maxC - minC + 1;
  const patternHeight = maxR - minR + 1;
  const desiredTx = Math.floor((level.width - patternWidth) / 2);
  const desiredTy = Math.floor((level.height - patternHeight) / 2);

  let best: { tx: number; ty: number; d2: number } | null = null;
  for (let ty = 0; ty <= level.height - patternHeight; ty += 1) {
    for (let tx = 0; tx <= level.width - patternWidth; tx += 1) {
      if (!offsets.every((offset) => isDungeonFloorTile(level, tx + offset.dc, ty + offset.dr))) continue;
      const dx = tx - desiredTx;
      const dy = ty - desiredTy;
      const d2 = dx * dx + dy * dy;
      if (!best || d2 < best.d2) best = { tx, ty, d2 };
    }
  }

  if (!best) {
    return offsets.map((offset) => nearestFloorTile(level, desiredTx + offset.dc, desiredTy + offset.dr));
  }

  return offsets.map((offset) => ({ tx: best.tx + offset.dc, ty: best.ty + offset.dr }));
}

export function dungeonInscriptionPoints(level: Level, pattern: readonly (readonly number[])[]): Point[] {
  return dungeonInscriptionTiles(level, pattern).map((tile) => tileCenterPoint(level, tile));
}
