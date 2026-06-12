<script lang="ts">
  import { gameState } from '../game/gameState.svelte.js';
  import type { DungeonMapLinkSnapshot, DungeonMapRoomSnapshot, DungeonRoomType } from '../game/dungeonMap.js';

  interface MinimapRoom extends DungeonMapRoomSnapshot {
    px: number;
    py: number;
  }

  interface MinimapLink extends DungeonMapLinkSnapshot {
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  }

  interface MinimapLayout {
    width: number;
    height: number;
    rooms: MinimapRoom[];
    links: MinimapLink[];
  }

  const PAD = 20;
  const STEP = 34;

  function roomClass(type: DungeonRoomType): string {
    return `room-${type}`;
  }

  function roomLabel(room: DungeonMapRoomSnapshot): string {
    const status = room.current ? 'current' : room.explored ? 'explored' : 'unexplored';
    return `${status} ${room.type} room`;
  }

  function minimapLayout(rooms: DungeonMapRoomSnapshot[], links: DungeonMapLinkSnapshot[]): MinimapLayout {
    if (!rooms.length) return { width: 0, height: 0, rooms: [], links: [] };
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const room of rooms) {
      minX = Math.min(minX, room.x);
      minY = Math.min(minY, room.y);
      maxX = Math.max(maxX, room.x);
      maxY = Math.max(maxY, room.y);
    }
    const laidRooms = rooms.map((room) => ({
      ...room,
      px: PAD + (room.x - minX) * STEP,
      py: PAD + (room.y - minY) * STEP,
    }));
    const byId = new Map(laidRooms.map((room) => [room.id, room]));
    const laidLinks = links.flatMap((link) => {
      const from = byId.get(link.from);
      const to = byId.get(link.to);
      if (!from || !to) return [];
      return [{ ...link, x1: from.px, y1: from.py, x2: to.px, y2: to.py }];
    });
    return {
      width: PAD * 2 + (maxX - minX) * STEP,
      height: PAD * 2 + (maxY - minY) * STEP,
      rooms: laidRooms,
      links: laidLinks,
    };
  }

  const map = $derived(minimapLayout(gameState.dungeonMapRooms, gameState.dungeonMapLinks));
</script>

{#if map.rooms.length}
  <aside class="minimap" aria-label="dungeon map">
    <div class="graph" style="width:{map.width}px;height:{map.height}px">
      <svg class="links" width={map.width} height={map.height} viewBox={`0 0 ${map.width} ${map.height}`}>
        {#each map.links as link (`${link.from}-${link.to}`)}
          <line
            x1={link.x1}
            y1={link.y1}
            x2={link.x2}
            y2={link.y2}
            class:explored={link.explored}
          />
        {/each}
      </svg>
      {#each map.rooms as room (room.id)}
        <div
          class="node {roomClass(room.type)}"
          class:current={room.current}
          class:explored={room.explored}
          class:completed={room.completed}
          style="left:{room.px}px;top:{room.py}px"
          aria-label={roomLabel(room)}
        >
          <span class="mark"></span>
        </div>
      {/each}
    </div>
  </aside>
{/if}

<style>
  .minimap {
    position: absolute;
    left: 16px;
    top: 16px;
    padding: 9px;
    border: 1px solid #334d52;
    border-radius: 8px;
    background: #111b20dd;
    pointer-events: none;
    user-select: none;
  }
  .graph {
    position: relative;
  }
  .links {
    position: absolute;
    inset: 0;
    overflow: visible;
  }
  .links line {
    stroke: #52616c;
    stroke-width: 3;
    stroke-linecap: round;
    opacity: 0.34;
  }
  .links line.explored {
    stroke: #8ac8b1;
    opacity: 0.72;
  }
  .node {
    position: absolute;
    width: 20px;
    height: 20px;
    transform: translate(-50%, -50%);
    display: grid;
    place-items: center;
    border: 2px solid #66727a;
    background: #1d2930;
    opacity: 0.38;
    box-shadow: 0 0 0 2px #0b1115;
  }
  .node.explored {
    opacity: 0.95;
  }
  .node.completed {
    border-color: #7ee0a2;
  }
  .node.current {
    border-color: #f4fff9;
    opacity: 1;
    box-shadow: 0 0 0 2px #0b1115, 0 0 14px #9bf0bb99;
  }
  .room-gates {
    border-radius: 4px;
    background: #243853;
  }
  .room-core {
    border-radius: 50%;
    background: #173543;
  }
  .room-sign {
    border-radius: 4px;
    background: #3b3020;
  }
  .room-sign .mark {
    width: 10px;
    height: 10px;
    transform: rotate(45deg);
    border: 2px solid #ffd24a;
    background: #ffedb333;
  }
  .room-core .mark {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: #76d6ff;
    box-shadow: 0 0 7px #76d6ffaa;
  }
  .room-gates .mark {
    width: 10px;
    height: 10px;
    border-left: 3px solid #8fb6ff;
    border-right: 3px solid #8fb6ff;
  }
</style>
