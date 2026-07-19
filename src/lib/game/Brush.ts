import { Application, Container, Graphics, Ticker, UPDATE_PRIORITY } from 'pixi.js';
import { classifyPattern } from '../draw/parser/patternClassifier.js';
import { compileSpell } from '../draw/compiler/spellBuilder.js';
import { nodesBetween, snapToGrid } from '../draw/grid/lattice.js';
import {
  addStroke,
  canAppendDrawingNode,
  removeEdge,
  removeNodes,
  traceClosesAnyOpenTrace,
  traceDetachesDrawingPointer,
  traceIsClosed,
  uniqueTraceEdges,
  uniqueTraceNodes
} from '../draw/grid/merge.js';
import { findSealedGroups, polygonFromLoop, loopContainsNode } from '../draw/parser/composition.js';
import { CONFIG } from '../draw/config.js';
import { FxLayer } from './fx/FxLayer.js';
import { gameState } from './gameState.svelte.js';
import { floorTraceFromWorldPoints } from './floorTrace.js';
import { activeShapeNodeCount, wouldExceedShapeMana } from './manaBudget.js';
import type { FederatedPointerEvent, StrokeInput, StrokeStyle } from 'pixi.js';
import type { World } from './World.js';
import type { CastHandler, CastUnit, SpellResult } from './types.js';
import type { SealedGroup } from '../draw/parser/composition.js';
import type { Dictionary, Element, GlyphAST, GridNode, Point, SpellIR, Trace } from '../draw/index.js';

/** Brush constructor options. */
interface BrushOptions {
  dictionary: Dictionary;
  onSpell?: (s: SpellResult) => void;
  world?: World | null;
  castHandler?: CastHandler;
}

/** The ink layers a dirty flag can mark for the next render pass. */
type DirtyLayer = 'grid' | 'strokes' | 'casts';
type ManaMode = 'total' | 'shape';

/**
 * One casting seal firing in parallel: its full ring (never shrinks, only the
 * progress line advances over it), the inner engine shapes, and the per-unit
 * launch parameters. Coordinates marked "local" are in the cast-FX frame.
 */
interface Barrage {
  id: number;
  inner: Trace[]; // the engine - stays lit until the ring completes
  wrapNodes: GridNode[]; // the full ring; nodes are never removed, only progressed over
  wrapPoly: GridNode[] | null; // footprint that blocks drawing over it
  fired: number; // how many visual ring segments are lit so far
  resolved: number; // how many gameplay units were emitted so far
  holdElapsed: number; // time the completed ring has lingered, then faded
  centroid: Point; // wrap centre, cast-FX local
  origin: Point; // emitter (sigil), cast-FX local
  aims: Point[]; // per-sign aim vectors (normalized); successive bolts cycle through them
  directed: boolean;
  ir: SpellIR;
  color: number;
  radius: number;
  distance: number;
  speed: number;
  interval: number;
  elapsed: number;
  wholeWrap: boolean;
  persistent: boolean; // a standing trap (waves): re-fires on a recharge instead of fading out
}

interface FireNodeOptions {
  completesCast: boolean;
  completionDelayMs?: number;
  resolveEffect?: boolean;
  showNodeSpark?: boolean;
  aimIndex?: number; // which of the barrage's aims this bolt uses (cycles through them)
}

const INK_COLOR = 0xffb74d; // amber - lit nodes + links
const GUIDE_COLOR = 0x5c4a36; // dim - grid lines + unlit dots
const LINK_WIDTH = 4;
const NODE_RADIUS = 11; // px; the dot itself
const NODE_HIT_RADIUS = 22; // px; halo on a lit node
const TIP_RADIUS = 7; // px; marker on the live pointer while dragging, before it snaps

// Additive bloom for the ink. The World dims the floor (see AMBIENT_*), so the
// cast lines need to read as light sources. Rather than a per-object blur filter
// or a render-target lightmap (both costly), the glow is a few stacked, widening,
// fading passes of the *same* line/node geometry, drawn into an 'add'-blended
// Graphics under the crisp ink. Stacked additively over the dark floor they
// approximate a soft halo that spills light onto the surrounding tiles - no
// filters, no render targets, batched into the existing per-frame ink redraw.
// Tune widths/alphas to taste; alpha may exceed the listed values where passes
// or neighbouring lights overlap (that is the bloom).
const LINK_GLOW_STEPS: ReadonlyArray<{ width: number; alpha: number }> = [
  { width: LINK_WIDTH * 5.5, alpha: 0.045 }, // broad, faint outer wash
  { width: LINK_WIDTH * 3.0, alpha: 0.07 }, // mid halo
  { width: LINK_WIDTH * 1.6, alpha: 0.11 } // tight inner glow hugging the line
];
const NODE_GLOW_STEPS: ReadonlyArray<{ scale: number; alpha: number }> = [
  { scale: 3.2, alpha: 0.05 }, // soft pool of light around a lit dot
  { scale: 2.0, alpha: 0.08 },
  { scale: 1.2, alpha: 0.12 }
];

// Projectile (fireball) FX defaults. A directed spell launches an orb from the
// wrap centre along the spell's aim; an undirected spell detonates in-area.
const ELEMENT_COLORS: Record<Element, number> = {
  fire: 0xff6a2c,
  water: 0x46a8ff,
  wind: 0x86e6bd,
  earth: 0xc6924a,
  light: 0xffe7a0
};
const PROJECTILE_RADIUS = 26; // px orb radius at effectScale 1
const PROJECTILE_SPEED = 1.7; // px per ms, baseline (scaled by force)
// Range scales with the drawn sigil's size (ir.primarySizeNorm, 0..1): a small
// sigil barely reaches, a full-size one carries far. The base is deliberately
// short. A Range sign then adds a FLAT step on top per sign (ir.mods.rangeBoost),
// summed - it does not multiply - so two Range signs add twice the one step.
const PROJECTILE_BASE_DIST = 300; // px a tiny sigil reaches with no Range sign
const PROJECTILE_SIZE_DIST = 930; // extra px at full sigil size (primarySizeNorm 1)
const PROJECTILE_RANGE_STEP = 420; // flat px added per Range sign

// Cast barrage: the wrap ring stays fully drawn and a progress line traces over
// it, lighting one more segment for each unit fired. Usually one unit launches
// per wrap node every interval; wrapBurst resolves gameplay one node per frame
// while the visible wrap still advances on the normal interval.
const CAST_INTERVAL_MS = 1000; // base ms between units - one wrap node each
const CAST_INTERVAL_MIN = 120; // floor after hasten signs stack (flat -0.5 each)
const CAST_INTERVAL_MAX = 4000; // ceiling after slow signs stack (flat +0.5 each)
const CAST_HOLD_MS = 420; // the completed (fully lit) ring lingers this long at full strength
const CAST_FADE_MS = 520; // then the whole seal fades out over this long before it clears
// Standing-trap cadence (waves trapMode): a sealed cast does not fade - it holds
// its ring lit and re-fires its volley forever, until erased. The per-node beat
// is faster than a one-shot cast (a trap is a turret, not a single discharge),
// and it recharges briefly between volleys. Both are tuned in Slice 4 (feel).
const TRAP_INTERVAL_MS = 340; // per-node beat within a standing trap's volley
// A long fixed recharge between volleys makes the volley SIZE (one bolt per wrap
// node) the dominant DPS lever: a bigger wrap fires more bolts per cooldown, so
// node count matters far more than with a short recharge.
const TRAP_RECHARGE_MS = 1800; // a trap holds its ring lit this long between volleys, then re-fires
const AREA_BLAST_MS = 320; // undirected in-area explosion fade
const AREA_BLAST_SCALE = 2.3; // bigger than a projectile orb - it's an area hit
const NODE_SPARK_MS = 260; // the little flash as a consumed wrap node winks out
const CONNECT_FEEDBACK_MS = 240; // pulse when a new stroke touches existing ink
const CONNECT_FEEDBACK_COLOR = 0x86e6bd;
const WRAP_BURST_MOD = 'wrapBurst';
const WRAP_BURST_NODES_PER_FRAME = 1; // spread hidden full-ring cast work across frames
const ARM_BURST_MS = 360; // a flash at each seal as SPACE arms it into a live trap

const ERASE_RADIUS = 30; // px; RMB eraser reach - removes the single node it touches
const EDGE_ERASE_RADIUS = 16; // px; how near a link the eraser cuts it (when off any node)
const ERASE_MIN_MOVE = 4; // px; resample distance while dragging the eraser
const IDLE_REVEAL_MIN_MOVE = 3; // px; idle cursor move below this skips the grid redraw

/** Perpendicular distance from point (px, py) to segment (ax, ay)-(bx, by). */
function distToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
const REVEAL_RADIUS = 312; // px; the grid is only drawn within this of the cursor or a drawn node
const REVEAL_LEVELS = 4; // dot-brightness steps for the soft fade toward the reveal edge

// The active drag is tracked in world space (pixels relative to the lattice origin,
// node (c,r) sitting at (c*spacing, r*spacing)) rather than in screen space, so it
// stays pinned to the grid as the camera scrolls under it. Snapping a world point
// therefore uses a zero anchor.
const WORLD_ORIGIN = { x: 0, y: 0 };

// The casting lattice locks onto the tilemap: one node every NODE_TILE_STRIDE tiles,
// so each node centres on its own floor tile with no empty gap tile between adjacent
// nodes. Both the lattice and the tilemap share the camera offset, so this alignment
// holds at any player position once spacing is a whole number of tiles.
// Without a tilemap the grid falls back to CONFIG.grid.spacingPx (screen-centred).
const NODE_TILE_STRIDE = 1; // one node per tile - the lattice sits on every floor tile, no gaps

/**
 * The brush: a persistent node-graph casting surface (a pattern lock). A fixed
 * grid of dots, centred on screen, is always present. Pressing snaps to the
 * nearest cell; dragging across nodes traces a shape that snaps to the grid.
 *
 * Casting is compositional (wrap-to-cast): the player draws a sigil shape and any
 * sign shapes, then a closed "wrap" of any shape around them to seal and fire.
 * A wrap seals only the shapes it encloses, so several independent seals can sit
 * on the grid at once - each fires as its own concurrent barrage and shapes
 * outside every wrap stay pending. Shapes may not overlap within a seal.
 *
 *   strokes -> classifyPattern() -> glyphAST -> compileSpell() -> SpellIR
 *
 * - Left button drag: trace one shape; it joins the pending composition. A node
 *   is lit once and an edge drawn once, so a drag that touches an existing shape
 *   merges into it - you can build one shape over several strokes. Closing a wrap
 *   casts the shapes it encloses (ADR-0003) and consumes just those; any other
 *   pending shapes - including a second cluster you are building - are untouched.
 * - Right button drag: erase individual nodes from the pending shapes.
 * - `c` / Delete / Backspace: clear the pending composition.
 *
 * Recognition is exact, deterministic, and scale-invariant: the same shape drawn
 * small or large is the same spell, and the sigil's size sets the power.
 *
 * Rendering is frame-coalesced: pointer/keyboard/camera events only mutate state
 * and raise dirty flags; one render pass per frame (ticker, LOW priority) redraws
 * just the layers whose state changed. Cast/erase visuals run on the pooled
 * vector FxLayer - nothing re-records Graphics geometry per effect frame.
 *
 * Casting is delegated: every fired barrage unit goes to `castHandler(unit)`.
 * The default handler plays the standalone visual effect (projectile or in-area
 * blast); the game swaps in a SpellSystem handler that also spawns gameplay
 * entities - the hook that keeps the engine extensible for new effect types.
 */
export class Brush {
  app: Application;
  dictionary: Dictionary;
  onSpell?: (s: SpellResult) => void;
  /**
   * Fired once each time a sealed group becomes a live cast barrage (see
   * startBarrage) - i.e. "the player activated a spell". Optional, off by
   * default; the waves mode hooks it to summon the next wave on the first cast.
   */
  onCast?: () => void;
  /**
   * The waves "arm" trigger (Space): the player has drawn and sealed their spells
   * during the build phase; this fires every prepared seal into a live trap and
   * (between waves) summons the next wave. Optional; set by the waves director.
   */
  onArm?: () => void;
  world: World | null;
  castHandler: CastHandler;
  /**
   * Pixel position of grid node (0,0). It tracks the camera (plus a half-tile
   * offset, so nodes centre on tiles) and thus lives in world space.
   */
  anchor: Point;
  /** Latest pointer position; the grid reveal follows it. */
  cursorPos: Point | null;
  private _lastRevealPos: Point | null;
  /** Committed shapes of the pending composition. */
  strokes: Trace[];
  /** Latest raw drag sample, world space (the live tip). */
  tip: Point | null;
  /** Snapped nodes of the active drag. */
  visited: GridNode[];
  drawing: boolean;
  erasing: boolean;
  /** Casting seals firing in parallel; each has its own ring + progress. */
  barrages: Barrage[];
  private _nextBarrageId: number;
  lastErase: Point | null;
  /**
   * Mana - the conserved ink budget (ADR-0002). Off by default: with `manaLimited`
   * false the brush draws freely (survivors / playground / editor = infinite mana).
   * A mode calls configureMana() to switch it on. In `total` mode, nodes in the
   * whole pending composition spend capacity. In `shape` mode, each connected
   * shape has its own size cap, so the player may keep many shapes pending but
   * cannot make one huge sign/sigil/wrap.
   */
  manaLimited: boolean;
  manaMode: ManaMode;
  manaStart: number;
  maxMana: number;
  /**
   * Standing-trap mode (waves). When on, a sealed cast persists as a re-firing
   * trap whose ink stays bound (its nodes still count against capacity) until
   * the trap is erased, instead of a one-shot barrage that fades and refunds.
   * Off everywhere else, so survivors/dungeon/playground keep transient casts.
   */
  trapMode: boolean;
  private _dirty: { grid: boolean; strokes: boolean; casts: boolean };
  layer: Container;
  grid: Graphics;
  glowCast: Graphics;
  glowInk: Graphics;
  castLinks: Graphics;
  castNodes: Graphics;
  links: Graphics;
  litNodes: Graphics;
  castFx: Container;
  fxLayer: FxLayer;
  fx: Container;
  cursor: Graphics;
  private _onDown: (e: FederatedPointerEvent) => void;
  private _onMove: (e: FederatedPointerEvent) => void;
  private _onUp: () => void;
  private _onResize: () => void;
  private _onContext: (e: Event) => void;
  private _onLeave: () => void;
  private _onKey: (e: KeyboardEvent) => void;
  private _updateTick: (ticker: Ticker) => void;
  private _renderTick: () => void;

  constructor(app: Application, { dictionary, onSpell, world, castHandler }: BrushOptions) {
    this.app = app;
    this.dictionary = dictionary;
    this.onSpell = onSpell;
    this.world = world ?? null;
    this.castHandler = castHandler ?? ((unit) => this.defaultCastFx(unit));

    this.anchor = this.world
      ? this.cameraAnchor()
      : { x: app.screen.width / 2, y: app.screen.height / 2 };
    this.cursorPos = { ...this.anchor };
    this._lastRevealPos = null; // cursor position of the last grid redraw (idle throttling)
    this.strokes = [];
    this.tip = null;
    this.visited = [];
    this.drawing = false;
    this.erasing = false;
    this.barrages = [];
    this._nextBarrageId = 1;
    this.lastErase = null;
    this.manaLimited = false; // infinite until a mode calls configureMana()
    this.manaMode = 'total';
    this.manaStart = 0;
    this.maxMana = 0;
    this.trapMode = false; // waves turns this on so casts become standing traps

    // Dirty flags: which layers need a redraw on the next render pass.
    this._dirty = { grid: true, strokes: false, casts: false };

    this.layer = new Container();
    this.grid = new Graphics(); // persistent lattice lines + unlit dots
    // Additive bloom, drawn under the crisp ink so each sharp line sits on its own
    // halo. The layer renders between the (dimmed) floor and the actors, so this
    // 'add' blend lights up the dark tiles beneath the lines and casting seals.
    this.glowCast = new Graphics(); // soft light under the casting seals
    this.glowInk = new Graphics(); // soft light under the pending composition
    this.glowCast.blendMode = 'add';
    this.glowInk.blendMode = 'add';
    this.castLinks = new Graphics(); // casting seals: rings + progress lines
    this.castNodes = new Graphics(); // casting seal dots
    this.links = new Graphics(); // pending composition's connecting lines
    this.litNodes = new Graphics(); // pending composition's visited dots, on top
    this.layer.addChild(
      this.grid,
      this.glowCast,
      this.glowInk,
      this.castLinks,
      this.castNodes,
      this.links,
      this.litNodes
    );

    // Cast FX (fireballs, bursts) live in this layer, pinned to the camera origin
    // (see fxOrigin) - the SAME frame the world's actors and the SpellSystem's
    // overlay FX use. Crucially NOT the lattice anchor, which adds a half-tile so
    // nodes centre on tiles: drawing the FX in the anchor frame put every launched
    // effect half a tile off the sigil/wrap nodes (and off the enemies it hit).
    // Effects are world-local in this frame, so a spell stays put in the world -
    // launching from the seal and scrolling with it - not glued to the screen.
    this.castFx = new Container();
    const fxo = this.fxOrigin();
    this.castFx.position.set(fxo.x, fxo.y);
    this.castFx.scale.set(this.world?.zoom ?? 1); // cast FX scale with the camera zoom
    this.fxLayer = new FxLayer(app, this.castFx);

    this.fx = new Container(); // eraser cursor, screen space, on top
    this.cursor = new Graphics() // eraser radius indicator - drawn once, moved per frame
      .circle(0, 0, ERASE_RADIUS)
      .fill({ color: 0xff7a7a, alpha: 0.1 })
      .stroke({ width: 1.5, color: 0xff7a7a, alpha: 0.9 });
    this.cursor.visible = false;
    this.fx.addChild(this.cursor);

    // Slot the ink layer (grid, nodes, links, casting seals) below the world's
    // front layer, so the casting marks render under the actors but over the
    // floor. The cast FX (projectiles/bursts) and the eraser cursor stay on top.
    const front = this.world?.cameraFront;
    if (front && front.parent === app.stage) {
      app.stage.addChildAt(this.layer, app.stage.getChildIndex(front));
    } else {
      app.stage.addChild(this.layer); // no world: ink on top of whatever's there
    }
    app.stage.addChild(this.castFx, this.fx);

    app.stage.eventMode = 'static';
    app.stage.hitArea = app.screen;

    this._onDown = (e) => this.onDown(e);
    this._onMove = (e) => this.onMove(e);
    this._onUp = () => this.onUp();
    app.stage.on('pointerdown', this._onDown);
    app.stage.on('pointermove', this._onMove);
    app.stage.on('pointerup', this._onUp);
    app.stage.on('pointerupoutside', this._onUp);

    this._onResize = () => {
      // World resize runs first and moves the camera, so re-read it here.
      this.anchor = this.world
        ? this.cameraAnchor()
        : { x: this.app.screen.width / 2, y: this.app.screen.height / 2 };
      const o = this.fxOrigin();
      this.castFx.position.set(o.x, o.y);
      this.castFx.scale.set(this.world?.zoom ?? 1);
      this.cursorPos = { x: this.app.screen.width / 2, y: this.app.screen.height / 2 };
      this.markDirty('grid', 'strokes', 'casts');
    };
    app.renderer.on('resize', this._onResize);

    this._onContext = (e) => e.preventDefault(); // RMB is the eraser, not a menu
    app.canvas.addEventListener('contextmenu', this._onContext);

    // When the pointer leaves the canvas the lattice goes dark - the reveal
    // follows the cursor and nothing else, so there's no spotlight off-screen.
    this._onLeave = () => {
      this.cursorPos = null;
      this.markDirty('grid');
    };
    app.canvas.addEventListener('pointerleave', this._onLeave);

    this._onKey = (e) => this.onKey(e);
    window.addEventListener('keydown', this._onKey);

    // Simulation tick (camera follow + barrage timing), then one render pass that
    // flushes the dirty flags. The render must sit in a narrow window: after every
    // NORMAL update (so it bakes the final camera/anchor of the frame) yet before
    // PixiJS's own render (which runs at LOW). The ink layers are screen-space
    // Graphics re-baked from the anchor; if this ran at LOW too it would land after
    // the frame was composited, leaving the lattice one frame stale - it would drift
    // off the tiles while the camera scrolls. LOW + 1 puts it just ahead of Pixi's
    // render, so the dots stay locked to the tilemap during movement.
    this._updateTick = (ticker) => this.update(ticker);
    app.ticker.add(this._updateTick);
    this._renderTick = () => this.render();
    app.ticker.add(this._renderTick, undefined, UPDATE_PRIORITY.LOW + 1);
  }

  markDirty(...layers: DirtyLayer[]) {
    for (const l of layers) this._dirty[l] = true;
  }

  /** Per-frame simulation: follow the camera, advance barrages. Render happens later. */
  update(ticker: Ticker) {
    if (this.world) this.followCamera();
    if (this.barrages.length) this.stepCasts(ticker);
  }

  /** Flush dirty flags: at most one redraw of each layer per frame. */
  render() {
    if (this._dirty.grid) {
      this._dirty.grid = false;
      this.drawGrid();
      this._lastRevealPos = this.cursorPos ? { ...this.cursorPos } : null;
    }
    if (this._dirty.strokes) {
      this._dirty.strokes = false;
      this.drawStrokes();
    }
    if (this._dirty.casts) {
      this._dirty.casts = false;
      this.drawCasts();
    }
  }

  /** Track the camera so the lattice stays fixed in world space; redraw on move. */
  followCamera() {
    const a = this.cameraAnchor();
    if (a.x === this.anchor.x && a.y === this.anchor.y) return;
    this.anchor = a;
    const o = this.fxOrigin();
    this.castFx.position.set(o.x, o.y); // keep cast effects pinned to the world (camera frame)
    this.castFx.scale.set(this.world?.zoom ?? 1); // and matching the camera zoom

    // The world just scrolled under a stationary (or slowly-moving) pointer. Keep the
    // active gesture tracking the cursor's *new* world position so a drag or erase
    // continues across the nodes that scroll past it while running - not only on the
    // pointer events the browser happens to fire.
    if (this.drawing && this.cursorPos) {
      this.appendSample(this.cursorPos.x, this.cursorPos.y);
    } else if (this.erasing && this.cursorPos) {
      if (this.erasePointAt(this.cursorPos.x, this.cursorPos.y)) {
        this.lastErase = { ...this.cursorPos };
        this.markDirty('strokes');
      }
    }

    this.markDirty('grid', 'strokes', 'casts');
  }

  get spacing() {
    const t = this.world?.tilemap?.tilePx;
    const base = t ? t * NODE_TILE_STRIDE : CONFIG.grid.spacingPx;
    return base * (this.world?.zoom ?? 1); // screen px between nodes, scaled by camera zoom
  }

  /**
   * Pixel position of grid node (0,0): the camera origin (the tilemap's on-screen
   * origin) plus half a tile, so node (0,0) sits at a tile centre rather than a
   * tile corner. With no tilemap the offset is zero.
   */
  cameraAnchor(): Point {
    const w = this.world;
    // Only ever called when a world exists (constructor/followCamera/resize all
    // guard on this.world); the fallback keeps TS happy and never runs.
    if (!w) return { x: this.app.screen.width / 2, y: this.app.screen.height / 2 };
    const half = ((w.tilemap?.tilePx ?? 0) / 2) * w.zoom; // half a tile in screen px at this zoom
    return { x: w.camera.x + half, y: w.camera.y + half };
  }

  /**
   * Origin of the cast-FX frame: the camera origin itself - NOT the lattice
   * anchor, which is offset half a tile so the dots centre on tiles. The cast
   * handler's coordinates (fxLocal of a node) are world-local in this frame, the
   * same one the world's actors, overlay FX and tilemap share, so a launched
   * effect lines up exactly with the sigil/wrap nodes and the enemies it hits.
   * With no world (editor) it falls back to screen centre, matching the anchor.
   */
  fxOrigin(): Point {
    const w = this.world;
    if (!w) return { x: this.app.screen.width / 2, y: this.app.screen.height / 2 };
    return { x: w.camera.x, y: w.camera.y };
  }

  /** Pixel position of grid node (c, r). */
  nodePx(c: number, r: number): Point {
    return { x: this.anchor.x + c * this.spacing, y: this.anchor.y + r * this.spacing };
  }

  private traceFromWorldPoints(points: readonly Point[]): Trace {
    return floorTraceFromWorldPoints(points, this.spacing);
  }

  /**
   * Seed a floor inscription into the same pending ink graph the player draws.
   * The input points are world/tilemap-local, so they scroll with the room; once
   * converted to grid nodes the trace can be wrapped, cast, erased, and mana
   * counted exactly like hand-drawn strokes.
   */
  addFloorTrace(points: readonly Point[]): boolean {
    if (this.world) this.followCamera();
    const trace = this.traceFromWorldPoints(points);
    if (trace.length < 2) return false;

    for (const node of trace) {
      if (this.barrages.length && this.isBlocked(node)) return false;
      if (!this.nodeOnFloor(node)) return false;
    }
    for (let i = 1; i < trace.length; i += 1) {
      const prev = trace[i - 1];
      const node = trace[i];
      if (!this.linkOnFloor(prev, node)) return false;
    }

    if (this.manaLimited) {
      if (this.manaMode === 'shape' && activeShapeNodeCount(this.strokes, trace) > this.maxMana) return false;
      if (this.manaMode === 'total' && uniqueTraceNodes([...this.strokes, trace]).length > this.maxMana) return false;
    }

    this.strokes = addStroke(this.strokes, trace);
    this.recompute();
    return true;
  }

  /** Screen (global) pointer position -> world-space point, fixed to the lattice as it scrolls. */
  worldPoint(x: number, y: number): Point {
    return { x: x - this.anchor.x, y: y - this.anchor.y };
  }

  /** A screen point -> the cast-FX layer's local frame (which is pinned to the anchor). */
  fxLocal(pt: Point): Point {
    const z = this.world?.zoom ?? 1; // the cast-FX layer is scaled by zoom, so undo it to world coords
    return { x: (pt.x - this.castFx.position.x) / z, y: (pt.y - this.castFx.position.y) / z };
  }

  /**
   * Nodes a new stroke may not light: those on the footprint (interior or boundary)
   * of any seal that is currently casting. You can draw a fresh spell anywhere else
   * while one fires - just not on top of it.
   */
  isBlocked(node: GridNode): boolean {
    return this.barrages.some((b) => b.wrapPoly !== null && loopContainsNode(b.wrapPoly, node));
  }

  /**
   * Is grid node `node` over a walkable floor tile? The casting lattice only
   * lives on the floor - a node may not land on a wall, in the void, or on a
   * raised earth rampart. With no tilemap (editor / screen-centred fallback)
   * there is no such restriction.
   */
  nodeOnFloor(node: GridNode): boolean {
    const w = this.world;
    const tm = w?.tilemap;
    if (!w || !tm) return true;
    const p = this.nodePx(node.c, node.r); // screen px; subtract the camera to reach tilemap-local
    const s = this.spacing; // tilePx * zoom, so screen px / s = tile index
    const tx = Math.floor((p.x - w.camera.x) / s);
    const ty = Math.floor((p.y - w.camera.y) / s);
    return tm.isWalkableTile(tx, ty);
  }

  /**
   * Is the straight link between two floor nodes clear of walls? Both endpoints
   * are floor, but the segment between them can still cross a wall or the void
   * (nodes sit a couple tiles apart, and a fast drag can span several) - so the
   * link is sampled against the tilemap at half-tile steps and rejected if any
   * sample lands off the floor. With no tilemap there's no restriction.
   */
  linkOnFloor(a: GridNode, b: GridNode): boolean {
    const w = this.world;
    const tm = w?.tilemap;
    if (!w || !tm) return true;
    const pa = this.nodePx(a.c, a.r);
    const pb = this.nodePx(b.c, b.r);
    const t = this.spacing; // screen px per tile (tilePx * zoom)
    const steps = Math.max(1, Math.ceil(Math.hypot(pb.x - pa.x, pb.y - pa.y) / (t * 0.5)));
    for (let i = 0; i <= steps; i += 1) {
      const f = i / steps;
      const tx = Math.floor((pa.x + (pb.x - pa.x) * f - w.camera.x) / t);
      const ty = Math.floor((pa.y + (pb.y - pa.y) * f - w.camera.y) / t);
      if (!tm.isWalkableTile(tx, ty)) return false;
    }
    return true;
  }

  private detachDrawingPointer() {
    this.tip = null;
    this.world?.player.setCasting(null);
  }

  /**
   * Feed one screen-space drag sample into the active stroke. Incremental: only
   * the new sample is snapped (the path so far is already in `visited`), so a
   * long drag costs the same per event as a short one.
   */
  appendSample(x: number, y: number) {
    if (traceDetachesDrawingPointer(this.strokes, this.visited)) {
      this.detachDrawingPointer();
      return;
    }
    const p = this.worldPoint(x, y);
    const { c, r, position } = snapToGrid(p, WORLD_ORIGIN, this.spacing);
    if (Math.hypot(p.x - position.x, p.y - position.y) > CONFIG.grid.snapRadiusPx) {
      this.tip = p;
      return;
    }
    // Rejected snapped nodes still move the free cursor preview. They just do
    // not enter the active trace.
    this.tip = p;
    const last = this.visited[this.visited.length - 1];
    const target = { c, r };
    // A fast drag can jump several cells between events. When that jump is a
    // straight or 45° line, fill in every node it crossed so the whole run
    // connects, instead of leaving one long edge that skips the nodes beneath it.
    const line = last ? [...nodesBetween(last, target), target] : [target];
    for (const node of line) {
      if (!this.tryAppendNode(node)) break; // a blocked/over-mana cell stops the fill there
      if (traceDetachesDrawingPointer(this.strokes, this.visited)) {
        this.detachDrawingPointer();
        return;
      }
    }
  }

  /**
   * Admit one snapped node to the active stroke, applying every drawing rule
   * (dedup, blocked-by-seal, floor-only, no-wall-crossing link, mana). Returns
   * whether the node was appended. `last` is recomputed each call so a filled-in
   * line links node-to-node, not endpoint-to-endpoint.
   */
  private tryAppendNode(node: GridNode): boolean {
    const last = this.visited[this.visited.length - 1];
    if (!canAppendDrawingNode(this.strokes, this.visited, node)) return false;
    if (this.barrages.length && this.isBlocked(node)) return false;
    // Floor tiles only - no drawing on walls or void.
    if (!this.nodeOnFloor(node)) return false;
    // The link to the new node cannot cross a wall.
    if (last && !this.linkOnFloor(last, node)) return false;
    // Mana: total mode caps all pending ink, while shape mode caps the connected
    // shape the active stroke would produce. Closing a loop over an existing node
    // costs nothing in either mode.
    if (this.manaLimited) {
      if (this.manaMode === 'total' && !this.isNodeBound(node.c, node.r) && this.boundNodeCount() >= this.maxMana) return false;
      if (this.manaMode === 'shape' && wouldExceedShapeMana(this.strokes, this.visited, node, this.maxMana)) return false;
    }
    this.visited.push(node);
    return true;
  }

  /**
   * Turn the mana budget on for this run (waves mode). Each drawn node binds one
   * mana; sealing or erasing the shape refunds it. `start` is the starting
   * capacity, rewound to on restart; portal upgrades grow it via addMaxMana.
   */
  configureMana(start: number, { mode = 'total' }: { mode?: ManaMode } = {}) {
    this.manaLimited = true;
    this.manaMode = mode;
    this.manaStart = start;
    this.maxMana = start;
    this.publishMana();
  }

  /** Permanently raise capacity (a collected portal upgrade orb). */
  addMaxMana(amount: number) {
    if (!this.manaLimited) return;
    this.maxMana += amount;
    this.publishMana();
  }

  /** Restart: rewind capacity to the run's starting value (upgrades are per-run). */
  resetMana() {
    if (!this.manaLimited) return;
    this.maxMana = this.manaStart;
    this.publishMana();
  }

  /**
   * Distinct grid nodes currently bound: the pending composition, the live drag,
   * and (in trap mode) every standing trap. A cast trap's strokes leave
   * `this.strokes`, but its nodes stay bound here, so casting a trap does not
   * refund its ink - only erasing the trap does (ADR-0005 amends ADR-0002).
   */
  boundNodeCount(): number {
    const seen = new Set<string>();
    for (const stroke of this.strokes) for (const n of stroke) seen.add(`${n.c},${n.r}`);
    for (const n of this.visited) seen.add(`${n.c},${n.r}`);
    for (const n of this.trapNodes()) seen.add(`${n.c},${n.r}`);
    return seen.size;
  }

  /** Distinct grid nodes held by standing traps (persistent barrages); empty otherwise. */
  private trapNodes(): GridNode[] {
    if (!this.barrages.length) return [];
    const seen = new Set<string>();
    const out: GridNode[] = [];
    const add = (n: GridNode) => {
      const key = `${n.c},${n.r}`;
      if (!seen.has(key)) {
        seen.add(key);
        out.push(n);
      }
    };
    for (const b of this.barrages) {
      if (!b.persistent) continue;
      for (const n of b.wrapNodes) add(n);
      for (const path of b.inner) for (const n of path) add(n);
    }
    return out;
  }

  /** Is node (c, r) already bound - in a pending shape or the live drag? */
  private isNodeBound(c: number, r: number): boolean {
    for (const stroke of this.strokes) for (const n of stroke) if (n.c === c && n.r === r) return true;
    for (const n of this.visited) if (n.c === c && n.r === r) return true;
    return false;
  }

  /** Push available mana (capacity - bound nodes) to the HUD; skipped if unchanged. */
  private publishMana() {
    if (!this.manaLimited) return;
    const spent = this.manaMode === 'shape' ? activeShapeNodeCount(this.strokes, this.visited) : this.boundNodeCount();
    const avail = this.maxMana - spent;
    if (avail !== gameState.mana || this.maxMana !== gameState.maxMana) {
      gameState.setMana(avail, this.maxMana);
    }
  }

  onDown(e: FederatedPointerEvent) {
    const { x, y } = e.global;
    this.cursorPos = { x, y };
    if (e.button === 2) {
      // Right button: erase nodes the cursor sweeps over, or cut the links between.
      this.erasing = true;
      this.lastErase = { x, y };
      this.cursor.visible = true;
      this.cursor.position.set(x, y);
      this.world?.player.setCasting('erase'); // the witch scrubs while erasing
      if (this.erasePointAt(x, y)) this.markDirty('strokes');
      this.markDirty('grid');
      return;
    }
    this.drawing = true;
    this.visited = [];
    this.tip = null;
    this.world?.player.setCasting('draw'); // the witch channels while drawing
    this.appendSample(x, y); // snaps to nearest cell, off casting seals
    this.markDirty('grid', 'strokes');
  }

  onMove(e: FederatedPointerEvent) {
    const { x, y } = e.global;
    this.cursorPos = { x, y };
    if (this.drawing) {
      this.appendSample(x, y);
      this.markDirty('grid', 'strokes');
      return;
    }
    if (this.erasing) {
      this.cursor.position.set(x, y);
      if (this.lastErase && Math.hypot(x - this.lastErase.x, y - this.lastErase.y) < ERASE_MIN_MOVE) {
        this.markDirty('grid'); // small move; keep the reveal tracking the cursor
        return;
      }
      const from = this.lastErase ?? { x, y };
      this.lastErase = { x, y };
      // Scrub the whole swept segment, not just the new endpoint, so a fast drag
      // erases every node/link it crossed (mirrors the draw fill).
      if (this.eraseSweep(from, { x, y })) this.markDirty('strokes');
      this.markDirty('grid');
      return;
    }
    // Idle: the reveal follows the cursor; tiny moves skip the redraw entirely.
    const lp = this._lastRevealPos;
    if (!lp || Math.hypot(x - lp.x, y - lp.y) >= IDLE_REVEAL_MIN_MOVE) {
      this.markDirty('grid');
    }
  }

  onUp() {
    if (this.drawing) {
      this.drawing = false;
      this.tip = null;
      this.world?.player.setCasting(null); // drop the channelling pose
      if (this.visited.length >= 2) {
        const drawn = this.visited;
        const connectionNode = this.connectionFeedbackNode(this.strokes, drawn);
        const closeNode = this.closeFeedbackNode(this.strokes, drawn);
        // Fold the drag into the composition: shapes it touches merge into one,
        // and every node/edge it shares is kept only once (drawn over only once).
        this.strokes = addStroke(this.strokes, drawn);
        const feedbackNode = closeNode ?? connectionNode;
        if (feedbackNode) this.playConnectionFeedback(feedbackNode);
      }
      this.visited = [];
      this.recompute();
    } else if (this.erasing) {
      this.erasing = false;
      this.lastErase = null;
      this.cursor.visible = false;
      this.world?.player.setCasting(null); // drop the scrubbing pose
      this.recompute();
    }
  }

  private gridNodeKey(node: GridNode): string {
    return `${node.c},${node.r}`;
  }

  private strokesContainingNode(strokes: Trace[], node: GridNode): Trace[] {
    const key = this.gridNodeKey(node);
    return strokes.filter((stroke) => stroke.some((n) => this.gridNodeKey(n) === key));
  }

  private connectionFeedbackNode(strokes: Trace[], drawn: Trace): GridNode | null {
    const first = drawn[0];
    const last = drawn[drawn.length - 1];
    if (!first || !last) return null;

    const startStrokes = this.strokesContainingNode(strokes, first);
    const releaseStrokes = this.strokesContainingNode(strokes, last);
    if (!releaseStrokes.length) return null;
    if (!startStrokes.length) return last;

    return releaseStrokes.some((stroke) => !startStrokes.includes(stroke)) ? last : null;
  }

  private closeFeedbackNode(strokes: Trace[], drawn: Trace): GridNode | null {
    const last = drawn[drawn.length - 1];
    if (!last) return null;
    return traceIsClosed(drawn) || traceClosesAnyOpenTrace(strokes, drawn) ? last : null;
  }

  private playConnectionFeedback(node: GridNode) {
    const p = this.fxLocal(this.nodePx(node.c, node.r));
    this.fxLayer.burst({
      x: p.x,
      y: p.y,
      color: CONNECT_FEEDBACK_COLOR,
      radius: NODE_RADIUS * 1.6,
      durationMs: CONNECT_FEEDBACK_MS
    });
  }

  /**
   * Erase under the cursor: a lit node if one is in reach, otherwise the link the
   * cursor hovers between nodes - so you can pull two connected nodes apart without
   * deleting either. Returns whether anything changed.
   */
  erasePointAt(x: number, y: number): boolean {
    if (this.eraseTrapAt(x, y)) return true; // a standing trap takes precedence over pending ink
    if (this.eraseAt(x, y)) return true;
    return this.eraseEdgeAt(x, y);
  }

  /**
   * Erase continuously along the segment from `from` to `to`, sampling every
   * ERASE_MIN_MOVE px so a fast drag scrubs out every node and link it swept over
   * rather than only the points the browser happened to fire events at. The
   * eraser's mirror of the draw fill, which connects every node a quick
   * straight/45° stroke crosses. `from` is assumed already erased (the previous
   * sample), so sampling starts one step in. Returns whether anything was removed.
   */
  eraseSweep(from: Point, to: Point): boolean {
    const dist = Math.hypot(to.x - from.x, to.y - from.y);
    const steps = Math.max(1, Math.ceil(dist / ERASE_MIN_MOVE));
    let changed = false;
    for (let i = 1; i <= steps; i += 1) {
      const t = i / steps;
      if (this.erasePointAt(from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t)) {
        changed = true;
      }
    }
    return changed;
  }

  /**
   * In trap mode, remove the standing trap whose ink the eraser touches and free
   * its bound mana. Locked while a wave is on the field: armed spells can't be
   * torn down mid-wave - the layout is only editable between waves (when traps
   * have deactivated back into erasable ink). Returns whether a trap was removed.
   */
  private eraseTrapAt(x: number, y: number): boolean {
    if (!this.trapMode || gameState.waveActive) return false;
    for (let i = 0; i < this.barrages.length; i += 1) {
      const b = this.barrages[i];
      if (!b.persistent) continue;
      const onNode = (n: GridNode) => {
        const p = this.nodePx(n.c, n.r);
        return Math.hypot(p.x - x, p.y - y) <= ERASE_RADIUS;
      };
      if (b.wrapNodes.some(onNode) || b.inner.some((path) => path.some(onNode))) {
        this.barrages.splice(i, 1);
        // 'strokes' republishes mana (trapNodes shrank); 'casts' redraws without it;
        // 'grid' so the reveal/footprint frees up.
        this.markDirty('grid', 'strokes', 'casts');
        return true;
      }
    }
    return false;
  }

  /**
   * Erase the individual nodes within ERASE_RADIUS of (x, y) from any pending
   * shape. The hole severs the shape rather than bridging across it: erasing a
   * mid-line node leaves the two runs either side as separate pieces, and a piece
   * left with fewer than two nodes is dropped. Returns whether anything changed.
   */
  eraseAt(x: number, y: number): boolean {
    let changed = false;
    const next: Trace[] = [];
    for (const stroke of this.strokes) {
      const victims = stroke.filter((n) => {
        const p = this.nodePx(n.c, n.r);
        return Math.hypot(p.x - x, p.y - y) <= ERASE_RADIUS;
      });
      if (victims.length === 0) {
        next.push(stroke);
        continue;
      }
      changed = true;
      next.push(...removeNodes([stroke], victims));
    }
    if (changed) this.strokes = next;
    return changed;
  }

  /**
   * Cut the link nearest to (x, y), if it's within EDGE_ERASE_RADIUS, detaching the
   * two nodes it joined (both stay lit). The shape splits into whatever pieces are
   * left connected. Returns whether a link was cut.
   */
  eraseEdgeAt(x: number, y: number): boolean {
    let bestDist = EDGE_ERASE_RADIUS;
    let hit: { si: number; i: number } | null = null;
    for (let si = 0; si < this.strokes.length; si += 1) {
      const stroke = this.strokes[si];
      for (let i = 1; i < stroke.length; i += 1) {
        const a = this.nodePx(stroke[i - 1].c, stroke[i - 1].r);
        const b = this.nodePx(stroke[i].c, stroke[i].r);
        const d = distToSegment(x, y, a.x, a.y, b.x, b.y);
        if (d <= bestDist) {
          bestDist = d;
          hit = { si, i };
        }
      }
    }
    if (!hit) return false;
    const stroke = this.strokes[hit.si];
    const pieces = removeEdge([stroke], stroke[hit.i - 1], stroke[hit.i]);
    this.strokes = [
      ...this.strokes.slice(0, hit.si),
      ...this.strokes.slice(hit.si + 1),
      ...pieces
    ];
    return true;
  }

  onKey(e: KeyboardEvent) {
    const el = e.target instanceof HTMLElement ? e.target : null;
    if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
    if (e.key === 'c' || e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      this.clearAll();
    } else if (e.code === 'Space') {
      // Waves: SPACE arms every prepared (sealed) spell into a live trap and, only
      // if at least one armed, summons the wave - you can't start a wave undefended.
      // No-op outside waves, where sealing already fires.
      if (!this.trapMode) return;
      e.preventDefault();
      if (this.arm() > 0) {
        this.world?.player.castPulse(); // the witch throws a release flourish
        this.onArm?.();
      }
    }
  }

  /**
   * Run the accumulated strokes through the pipeline and fire every sealed group.
   * Wrap-to-cast is per-seal: each closed wrap fires only the shapes it encloses
   * (ADR-0003), so several independent spells can be sealed on the grid at once
   * and run as concurrent barrages. The fired groups' strokes are consumed;
   * anything outside every wrap stays pending for the next seal.
   */
  recompute() {
    if (!this.dictionary) {
      this.markDirty('strokes');
      return;
    }

    // Transient modes (survivors / dungeon / playground) fire a seal the instant
    // the wrap closes. Waves (trapMode) does NOT: a sealed spell stays as editable
    // ink - a *prepared* trap - until SPACE arms it (see arm()), so the player can
    // build and edit a whole layout during the calm phase, then commit it at once.
    if (!this.trapMode) {
      const consumed = new Set<Trace>();
      for (const group of findSealedGroups(this.strokes)) {
        const glyphAST = this.classify([group.wrap, ...group.inner]);
        const ir = compileSpell({ glyphAST, config: CONFIG });
        if (!ir.active) continue; // sealed but not castable (e.g. no sigil) - leave pending
        this.startBarrage(glyphAST, ir, group); // wrap nodes feed a timed barrage
        consumed.add(group.wrap);
        for (const s of group.inner) consumed.add(s);
      }
      if (consumed.size) {
        this.strokes = this.strokes.filter((s) => !consumed.has(s));
      }
    }

    // Diagnostics/preview for the pending composition. In waves this includes the
    // sealed-but-unarmed spells (they only fire on SPACE).
    const pending = this.classify(this.strokes);
    this.onSpell?.({ ast: pending, ir: compileSpell({ glyphAST: pending, config: CONFIG }), cast: false });
    this.markDirty('grid', 'strokes', 'casts');
  }

  /**
   * Waves arm (SPACE): fire every sealed, castable group into a live standing
   * trap (earth seals raise their walls), with a flash at each. The armed seals'
   * strokes leave the pending composition (their ink stays bound as the trap).
   * Returns how many seals armed. The director summons the wave via onArm.
   */
  arm(): number {
    if (!this.dictionary) return 0;
    const consumed = new Set<Trace>();
    let armed = 0;
    for (const group of findSealedGroups(this.strokes)) {
      const glyphAST = this.classify([group.wrap, ...group.inner]);
      const ir = compileSpell({ glyphAST, config: CONFIG });
      if (!ir.active) continue;
      this.startBarrage(glyphAST, ir, group);
      consumed.add(group.wrap);
      for (const s of group.inner) consumed.add(s);
      const c = this.fxLocal(this.centroidPx(this.uniqueNodes(group.wrap)));
      this.fxLayer.burst({
        x: c.x,
        y: c.y,
        color: ELEMENT_COLORS[ir.element ?? 'fire'],
        radius: NODE_RADIUS * 3.4,
        durationMs: ARM_BURST_MS
      });
      armed += 1;
    }
    if (consumed.size) this.strokes = this.strokes.filter((s) => !consumed.has(s));
    this.markDirty('grid', 'strokes', 'casts');
    this.publishMana();
    return armed;
  }

  /**
   * Waves deactivate (a wave cleared): turn every standing trap back into editable
   * ink so the player can revise the layout before re-arming. The closed wrap and
   * its inner shapes return to the pending composition, and any earth wall the
   * trap raised is lowered. recompute() then re-recognises them as prepared spells.
   */
  deactivateCasts() {
    if (!this.barrages.some((b) => b.persistent)) return;
    for (const b of this.barrages) {
      if (!b.persistent) continue;
      const wrapLoop = b.wrapNodes.length ? [...b.wrapNodes, b.wrapNodes[0]] : b.wrapNodes;
      this.strokes.push(wrapLoop, ...b.inner.map((s) => s.slice()));
      this.world?.tilemap?.lowerRampartsForOwner(b.id); // drop any earth wall it stood up
    }
    this.barrages = this.barrages.filter((b) => !b.persistent);
    this.recompute(); // re-recognise the restored seals as prepared (no auto-fire in trapMode)
  }

  /** Classify a set of strokes into a GlyphAST against the current grid + vocab. */
  classify(traces: Trace[]): GlyphAST {
    return classifyPattern({
      traces,
      anchor: this.anchor,
      spacing: this.spacing,
      dictionary: this.dictionary,
      config: CONFIG,
    });
  }

  /**
   * Points the grid lattice lights up around: just the cursor, while it's over
   * the canvas. Drawn nodes and casting seals no longer reveal the lattice -
   * their own ink (lit dots + links) is drawn regardless of the reveal, so the
   * committed shape stays fully visible while only the cursor carries the
   * background grid. With the pointer off the canvas the lattice goes dark.
   */
  revealCenters(): Point[] {
    return this.cursorPos ? [this.cursorPos] : [];
  }

  /**
   * Draw the grid only where it's revealed: nodes within REVEAL_RADIUS of the
   * cursor. Dots fade toward the radius and the cells they sit in get a faint
   * frame; everything further out stays dark.
   *
   * Cost scales with the revealed area, not the screen: the reveal centre only
   * visits the few grid cells inside its own radius window (squared distances,
   * no sqrt), instead of testing every on-screen node.
   */
  drawGrid() {
    const g = this.grid;
    g.clear();

    const centers = this.revealCenters();
    if (centers.length === 0) return;

    const { width, height } = this.app.screen;
    const spacing = this.spacing;
    const half = spacing / 2;
    const r2 = REVEAL_RADIUS * REVEAL_RADIUS;
    const win = Math.ceil(REVEAL_RADIUS / spacing);

    // Only the nodes visible on screen are candidates.
    const cx0 = Math.ceil((0 - this.anchor.x) / spacing);
    const cx1 = Math.floor((width - this.anchor.x) / spacing);
    const cy0 = Math.ceil((0 - this.anchor.y) / spacing);
    const cy1 = Math.floor((height - this.anchor.y) / spacing);

    // The lattice only exists on the floor: nodes over a wall or the void are
    // skipped entirely (no dot, no cell frame), so the reveal reads exactly
    // where a spell can be drawn. Camera offset maps screen px -> tilemap-local.
    const tm = this.world?.tilemap;
    const camX = this.world?.camera.x ?? 0;
    const camY = this.world?.camera.y ?? 0;

    const best = new Map<string, number>(); // "c,r" -> nearest-centre distance^2 (revealed nodes only)
    for (const ctr of centers) {
      const cc = Math.round((ctr.x - this.anchor.x) / spacing);
      const cr = Math.round((ctr.y - this.anchor.y) / spacing);
      const c0 = Math.max(cx0, cc - win);
      const c1 = Math.min(cx1, cc + win);
      const r0 = Math.max(cy0, cr - win);
      const r1 = Math.min(cy1, cr + win);
      for (let r = r0; r <= r1; r++) {
        const py = this.anchor.y + r * spacing;
        const dy2 = (py - ctr.y) * (py - ctr.y);
        for (let c = c0; c <= c1; c++) {
          const px = this.anchor.x + c * spacing;
          const d2 = (px - ctr.x) * (px - ctr.x) + dy2;
          if (d2 > r2) continue;
          if (tm && !tm.isWalkableTile(Math.floor((px - camX) / spacing), Math.floor((py - camY) / spacing))) {
            continue; // off the floor - don't light this cell (spacing = tilePx * zoom)
          }
          const key = `${c},${r}`;
          const prev = best.get(key);
          if (prev === undefined || d2 < prev) best.set(key, d2);
        }
      }
    }

    const dotLevels = new Map<number, Point[]>(); // brightness step -> [{x,y}] of revealed dots
    const vEdges = new Set<string>(); // "lineIndex|row" - vertical cell-frame segments
    const hEdges = new Set<string>(); // "lineIndex|col" - horizontal cell-frame segments

    for (const [key, d2] of best) {
      const sep = key.indexOf(',');
      const c = Number(key.slice(0, sep));
      const r = Number(key.slice(sep + 1));

      // 1 at a centre, fading to 0 at the radius; quantised into a few steps so
      // each brightness is one stroke call.
      const t = 1 - Math.sqrt(d2) / REVEAL_RADIUS;
      const level = Math.max(1, Math.round(t * REVEAL_LEVELS));
      let bucket = dotLevels.get(level);
      if (!bucket) {
        bucket = [];
        dotLevels.set(level, bucket);
      }
      bucket.push(this.nodePx(c, r));

      // The four cell edges framing this node (deduped so shared edges between
      // adjacent revealed cells aren't drawn - and brightened - twice).
      vEdges.add(`${c - 1}|${r}`);
      vEdges.add(`${c}|${r}`);
      hEdges.add(`${r - 1}|${c}`);
      hEdges.add(`${r}|${c}`);
    }

    // Faint frames around the revealed cells.
    for (const key of vEdges) {
      const [k, r] = key.split('|').map(Number);
      const x = this.anchor.x + k * spacing + half;
      const yc = this.anchor.y + r * spacing;
      g.moveTo(x, yc - half).lineTo(x, yc + half);
    }
    for (const key of hEdges) {
      const [k, c] = key.split('|').map(Number);
      const y = this.anchor.y + k * spacing + half;
      const xc = this.anchor.x + c * spacing;
      g.moveTo(xc - half, y).lineTo(xc + half, y);
    }
    g.stroke({ width: 1, color: GUIDE_COLOR, alpha: 0.16 });

    // Hollow snap-target dots, brighter the closer to a reveal centre. Radius
    // shrinks with the camera zoom so the lattice stays proportional to the tiles.
    const z = this.world?.zoom ?? 1;
    for (const [level, pts] of dotLevels) {
      for (const p of pts) g.circle(p.x, p.y, NODE_RADIUS * z);
      g.stroke({ width: 2 * z, color: GUIDE_COLOR, alpha: 0.55 * (level / REVEAL_LEVELS) });
    }
  }

  /**
   * Stroke a set of polylines several times - widening and fading each pass - into
   * an additive Graphics, building a soft glow that spills onto the dark floor. A
   * single-node path lights nothing (a line needs two ends); closed rings repeat
   * the first node. `alphaScale` fades the whole glow (e.g. a seal dissolving).
   */
  private glowPolylines(g: Graphics, paths: GridNode[][], color: number, close: boolean, alphaScale: number) {
    if (alphaScale <= 0) return;
    const z = this.world?.zoom ?? 1; // shrink stroke widths with the camera zoom
    for (const step of LINK_GLOW_STEPS) {
      let drew = false;
      for (const path of paths) {
        if (path.length < 2) continue;
        const first = this.nodePx(path[0].c, path[0].r);
        g.moveTo(first.x, first.y);
        for (let i = 1; i < path.length; i += 1) {
          const p = this.nodePx(path[i].c, path[i].r);
          g.lineTo(p.x, p.y);
        }
        if (close) g.lineTo(first.x, first.y);
        drew = true;
      }
      if (drew) {
        g.stroke({ width: step.width * z, color, cap: 'round', join: 'round', alpha: step.alpha * alphaScale });
      }
    }
  }

  /** Soft additive halo discs under a set of lit nodes - a pool of light per dot. */
  private glowNodes(g: Graphics, nodes: GridNode[], color: number, alphaScale: number) {
    if (alphaScale <= 0 || !nodes.length) return;
    const z = this.world?.zoom ?? 1; // shrink halo radii with the camera zoom
    for (const step of NODE_GLOW_STEPS) {
      for (const n of nodes) {
        const p = this.nodePx(n.c, n.r);
        g.circle(p.x, p.y, NODE_RADIUS * step.scale * z);
      }
      g.fill({ color, alpha: step.alpha * alphaScale });
    }
  }

  /** Draw every committed shape plus the in-progress drag: links + lit nodes. */
  drawStrokes() {
    const link = this.links;
    const lit = this.litNodes;
    const glow = this.glowInk;
    link.clear();
    lit.clear();
    glow.clear();
    const z = this.world?.zoom ?? 1; // ink line widths + dot radii shrink with the camera zoom

    const paths = this.visited.length ? [...this.strokes, this.visited] : this.strokes;
    const nodes = uniqueTraceNodes(paths);
    const edges = uniqueTraceEdges(paths);
    const edgePaths = edges.map(({ a, b }) => [a, b]);

    // Bloom first, beneath the crisp ink: every link and lit node emits soft light.
    this.glowPolylines(glow, edgePaths, INK_COLOR, false, 1);
    this.glowNodes(glow, nodes, INK_COLOR, 1);
    // Live pointer position while dragging (null when idle/erasing). Stored in world
    // space, so project it back to the screen for drawing.
    const tip =
      this.drawing && this.tip
        ? { x: this.anchor.x + this.tip.x, y: this.anchor.y + this.tip.y }
        : null;

    for (const { a, b } of edges) {
      const pa = this.nodePx(a.c, a.r);
      const pb = this.nodePx(b.c, b.r);
      link.moveTo(pa.x, pa.y).lineTo(pb.x, pb.y);
    }
    if (edges.length) {
      link.stroke({ width: LINK_WIDTH * z, color: INK_COLOR, cap: 'round', join: 'round', alpha: 0.95 });
    }

    // Leader from the last snapped node out to the live tip, so the tip stays
    // visible in the gap before the pointer snaps onto the next node.
    if (tip && this.visited.length) {
      const tail = this.visited[this.visited.length - 1];
      const a = this.nodePx(tail.c, tail.r);
      link
        .moveTo(a.x, a.y)
        .lineTo(tip.x, tip.y)
        .stroke({ width: LINK_WIDTH * z, color: INK_COLOR, cap: 'round', alpha: 0.45 });
    }

    for (const n of nodes) {
      const p = this.nodePx(n.c, n.r);
      lit.circle(p.x, p.y, NODE_HIT_RADIUS * z).fill({ color: INK_COLOR, alpha: 0.16 });
      lit.circle(p.x, p.y, NODE_RADIUS * z).fill({ color: INK_COLOR, alpha: 0.95 });
    }

    // A marker on the live pointer itself, shown even before it reaches a node.
    if (tip) {
      lit.circle(tip.x, tip.y, TIP_RADIUS * z).fill({ color: INK_COLOR, alpha: 0.9 });
    }

    // Every change to the pending composition flows through here (draw, erase,
    // cast-consume, clear all raise the 'strokes' dirty flag), so it's the one
    // place to refresh the HUD's available mana from the new bound-node count.
    this.publishMana();
  }

  /**
   * Begin a cast barrage. The wrap ring stays fully drawn; a progress line traces
   * over it, lighting one more segment for each unit, until it closes the ring.
   * One unit fires from the sigil per wrap node, every interval. Speed signs scale
   * the interval via ir.castIntervalScale. The wrapBurst sign resolves gameplay
   * work one node per frame immediately, but the visible line still fills at this
   * same interval and remains the cast's clock. Barrages run in parallel - the
   * player is free to draw a new spell elsewhere (just not over a casting seal).
   *
   * @param glyphAST the parsed glyph (its ring/sigil centre seed the emitter)
   * @param ir the compiled spell driving the barrage
   * @param group the sealed wrap + the shapes it encloses (the engine)
   */
  startBarrage(glyphAST: GlyphAST, ir: SpellIR, group: SealedGroup) {
    const wrapNodes = this.uniqueNodes(group.wrap);
    // One aim per direction sign (normalized); successive bolts cycle through them,
    // so left + right signs alternate left/right shots instead of cancelling. Falls
    // back to the aggregate direction if the compiler gave no per-sign list.
    const aims = (ir.directions ?? []).map((d) => {
      const m = Math.hypot(d.x, d.y) || 1;
      return { x: d.x / m, y: d.y / m };
    });
    if (aims.length === 0) {
      const dx = ir?.direction?.x ?? 0;
      const dy = ir?.direction?.y ?? 0;
      const m = Math.hypot(dx, dy);
      if (m >= 1e-3) aims.push({ x: dx / m, y: dy / m });
    }
    const wholeWrap = (ir.mods?.[WRAP_BURST_MOD] ?? 0) > 0;
    // A standing trap beats faster than a one-shot cast (it is a turret, not a
    // single discharge); both honour the spell's hasten/slow signs.
    const baseInterval = this.trapMode ? TRAP_INTERVAL_MS : CAST_INTERVAL_MS;
    const interval = Math.min(
      CAST_INTERVAL_MAX,
      Math.max(CAST_INTERVAL_MIN, baseInterval * (ir?.castIntervalScale ?? 1))
    );

    this.barrages.push({
      id: this._nextBarrageId,
      inner: group.inner, // the engine - stays lit until the ring completes
      wrapNodes, // the full ring; nodes are never removed, only progressed over
      wrapPoly: polygonFromLoop(group.wrap), // footprint that blocks drawing over it
      fired: 0, // how many visual ring segments are lit so far
      resolved: 0, // how many gameplay units were emitted so far
      holdElapsed: 0, // time the completed ring has lingered, then faded
      // Emitter + wrap centre in the cast-FX local frame, so the barrage launches
      // from - and stays pinned to - its spot in the world as the player runs.
      centroid: this.fxLocal(this.centroidPx(wrapNodes)),
      origin: this.fxLocal(glyphAST.primarySigil?.center ?? glyphAST.ring?.center ?? this.anchor),
      aims,
      directed: aims.length > 0,
      ir,
      color: ELEMENT_COLORS[ir.element ?? 'fire'],
      radius: PROJECTILE_RADIUS * (ir.effectScale ?? 1),
      distance:
        PROJECTILE_BASE_DIST +
        (ir.primarySizeNorm ?? 0) * PROJECTILE_SIZE_DIST +
        (ir.mods?.rangeBoost ?? 0) * PROJECTILE_RANGE_STEP,
      speed: PROJECTILE_SPEED * (0.7 + (ir.force ?? 0) * 0.6),
      interval,
      elapsed: interval, // fire/fill the first visual node immediately
      wholeWrap,
      persistent: this.trapMode // waves: this seal becomes a standing trap, not a one-shot
    });
    this._nextBarrageId += 1;

    // The sealed group becomes a barrage; the caller frees its strokes.
    this.onCast?.(); // "a spell was activated" - the waves director summons the wave on the first
  }

  /** Advance every active barrage; fire due nodes; recharge traps; retire one-shots. */
  stepCasts(ticker: Ticker) {
    let changed = false;
    const survivors: Barrage[] = [];
    for (const b of this.barrages) {
      b.elapsed += ticker.deltaMS;
      while (b.fired < b.wrapNodes.length && b.elapsed >= b.interval) {
        b.elapsed -= b.interval;
        this.fireNode(b, b.wrapNodes[b.fired], {
          // A standing trap never "completes" - it loops - so it must not run the
          // end-of-cast terrain cleanup, or an earth wall would drop every volley.
          completesCast: !b.persistent && !b.wholeWrap && b.fired === b.wrapNodes.length - 1,
          resolveEffect: !b.wholeWrap,
          showNodeSpark: true,
          aimIndex: b.fired // cycle the aim per bolt
        });
        b.fired += 1;
        changed = true;
      }
      if (b.wholeWrap && b.resolved < b.wrapNodes.length) {
        const count = Math.min(WRAP_BURST_NODES_PER_FRAME, b.wrapNodes.length - b.resolved);
        for (let i = 0; i < count; i += 1) {
          const completesCast = !b.persistent && b.resolved === b.wrapNodes.length - 1;
          const completionDelayMs = completesCast ? this.remainingVisualMs(b) : 0;
          this.fireNode(b, b.wrapNodes[b.resolved], {
            completesCast,
            completionDelayMs,
            resolveEffect: true,
            showNodeSpark: false,
            aimIndex: b.resolved // cycle the aim per bolt
          });
          b.resolved += 1;
          changed = true;
        }
      }
      if (b.fired >= b.wrapNodes.length) {
        if (b.persistent) {
          // Trap: the volley is spent. Hold the ring lit, recharge, then re-fire.
          b.holdElapsed += ticker.deltaMS;
          changed = true;
          if (b.holdElapsed >= TRAP_RECHARGE_MS) {
            b.fired = 0;
            b.resolved = 0;
            b.holdElapsed = 0;
            b.elapsed = b.interval; // first bolt of the next volley fires at once
          }
          survivors.push(b);
          continue;
        }
        b.holdElapsed += ticker.deltaMS; // hold, then fade the completed seal out
        changed = true; // keep redrawing so the fade animates
        if (b.holdElapsed >= CAST_HOLD_MS + CAST_FADE_MS) {
          continue; // fully faded; drop it (do not keep in survivors)
        }
      } else {
        changed = true; // still filling - redraw every frame so the progress line creeps smoothly
      }
      survivors.push(b);
    }
    if (survivors.length !== this.barrages.length) {
      this.barrages = survivors;
      this.markDirty('grid'); // reveal area shrinks with the retired seal
    }
    if (changed) this.markDirty('casts');
  }

  /** Time until the normal visible wrap progress reaches its final node. */
  remainingVisualMs(b: Barrage): number {
    const remainingNodes = b.wrapNodes.length - b.fired;
    if (remainingNodes <= 0) return 0;
    const untilNextNode = Math.max(0, b.interval - b.elapsed);
    return untilNextNode + Math.max(0, remainingNodes - 1) * b.interval;
  }

  /**
   * Fire one wrap node: hand a cast unit to the handler. Coordinates are in the
   * cast-FX / world-local frame (node (0,0) at the world origin).
   */
  fireNode(
    b: Barrage,
    node: GridNode,
    { completesCast, completionDelayMs = 0, resolveEffect = true, showNodeSpark = true, aimIndex = 0 }: FireNodeOptions
  ) {
    const at = this.fxLocal(this.nodePx(node.c, node.r)); // node's spot in the cast-FX frame
    // Cycle through the per-sign aims so successive bolts alternate between them.
    const aim = b.aims.length ? b.aims[aimIndex % b.aims.length] : { x: 0, y: 0 };
    const unit: CastUnit = {
      directed: b.directed,
      castId: b.id,
      completesCast,
      completionDelayMs,
      resolveEffect,
      showNodeSpark,
      originKind: 'sigil',
      origin: b.origin, // the sigil - where a projectile launches from
      at, // the wrap node this unit consumed (drives the wrap's purely-visual spark)
      // Undirected damage emanates from the sigil itself, not the wrap: every
      // unit detonates on the sigil centre, so the wrap ring is just animation.
      inside: { x: b.origin.x, y: b.origin.y },
      aim: { x: aim.x, y: aim.y },
      ir: b.ir,
      element: b.ir?.element ?? 'fire',
      color: b.color,
      radius: b.radius,
      distance: b.distance,
      speed: b.speed
    };
    this.castHandler(unit);
  }

  /** The standalone visual cast (no gameplay attached): projectile or in-area blast. */
  defaultCastFx(unit: CastUnit) {
    if (unit.resolveEffect ?? true) {
      if (unit.directed) {
        const { width, height } = this.app.screen;
        this.fxLayer.projectile({
          x: unit.origin.x,
          y: unit.origin.y,
          ux: unit.aim.x,
          uy: unit.aim.y,
          speed: unit.speed,
          distance: unit.distance,
          color: unit.color,
          radius: unit.radius,
          // The path is local; test the on-screen position (local + the layer's anchor).
          shouldStop: (x, y) => {
            const sx = this.castFx.position.x + x;
            const sy = this.castFx.position.y + y;
            return sx < -80 || sx > width + 80 || sy < -80 || sy > height + 80;
          }
        });
        this.fxLayer.burst({
          x: unit.origin.x,
          y: unit.origin.y,
          color: unit.color,
          radius: unit.radius * 0.9,
          durationMs: NODE_SPARK_MS
        }); // muzzle flash at the sigil
      } else {
        // No aim: detonate on the sigil centre (unit.inside), not around the wrap.
        this.fxLayer.burst({
          x: unit.inside.x,
          y: unit.inside.y,
          color: unit.color,
          radius: unit.radius * AREA_BLAST_SCALE,
          durationMs: AREA_BLAST_MS
        });
      }
    }
    if (unit.showNodeSpark ?? true) {
      this.fxLayer.burst({
        x: unit.at.x,
        y: unit.at.y,
        color: unit.color,
        radius: unit.radius * 0.7,
        durationMs: NODE_SPARK_MS
      }); // a pulse on the node the line reaches
    }
  }

  /** Distinct nodes of a (possibly closed) wrap loop, kept in draw order. */
  uniqueNodes(stroke: Trace): GridNode[] {
    const seen = new Set<string>();
    const out: GridNode[] = [];
    for (const n of stroke) {
      const key = `${n.c},${n.r}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ c: n.c, r: n.r });
    }
    return out;
  }

  /** Pixel centroid of a node list. */
  centroidPx(nodes: GridNode[]): Point {
    if (!nodes.length) return { ...this.anchor };
    let x = 0;
    let y = 0;
    for (const n of nodes) {
      const p = this.nodePx(n.c, n.r);
      x += p.x;
      y += p.y;
    }
    return { x: x / nodes.length, y: y / nodes.length };
  }

  /**
   * Screen-px points tracing the closed wrap ring from node 0 to a fractional
   * progress `prog` in [0, N] (whole part = nodes fully passed, fraction = how far
   * along the next segment). The last point is interpolated, so the progress line
   * can end mid-segment and creep smoothly rather than snapping node to node.
   */
  ringProgressPx(wrapNodes: GridNode[], prog: number): Point[] {
    const N = wrapNodes.length;
    if (N === 0 || prog <= 0) return [];
    const pts: Point[] = [];
    const whole = Math.min(N, Math.floor(prog));
    for (let i = 0; i <= whole; i += 1) {
      const n = wrapNodes[i % N];
      pts.push(this.nodePx(n.c, n.r));
    }
    const t = prog - whole;
    if (t > 1e-3 && whole < N) {
      const a = this.nodePx(wrapNodes[whole % N].c, wrapNodes[whole % N].r);
      const b = this.nodePx(wrapNodes[(whole + 1) % N].c, wrapNodes[(whole + 1) % N].r);
      pts.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
    return pts;
  }

  /**
   * Draw every active casting seal: the engine (inner shapes), the full wrap ring as
   * a dim intact track, and a bright element-coloured progress line traced over the
   * ring - one segment per unit fired - until it closes.
   */
  drawCasts() {
    const link = this.castLinks;
    const lit = this.castNodes;
    const glow = this.glowCast;
    link.clear();
    lit.clear();
    glow.clear();
    if (!this.barrages.length) return;
    const z = this.world?.zoom ?? 1; // seal line widths + dot radii shrink with the camera zoom

    const polyline = (path: GridNode[], close: boolean, opts: StrokeInput) => {
      if (!path.length || (path.length < 2 && !close)) return;
      const first = this.nodePx(path[0].c, path[0].r);
      link.moveTo(first.x, first.y);
      for (let i = 1; i < path.length; i += 1) {
        const p = this.nodePx(path[i].c, path[i].r);
        link.lineTo(p.x, p.y);
      }
      if (close) link.lineTo(first.x, first.y);
      link.stroke(opts);
    };

    // The progress line ends on an interpolated point (a partial segment), so it
    // is stroked from raw pixel points rather than grid nodes - one crisp pass and
    // one widening additive-glow pass, mirroring polyline()/glowPolylines().
    const polylinePx = (pts: Point[], opts: StrokeInput) => {
      if (pts.length < 2) return;
      link.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i += 1) link.lineTo(pts[i].x, pts[i].y);
      link.stroke(opts);
    };
    const glowPolylinePx = (pts: Point[], color: number, alphaScale: number) => {
      if (alphaScale <= 0 || pts.length < 2) return;
      for (const step of LINK_GLOW_STEPS) {
        glow.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i += 1) glow.lineTo(pts[i].x, pts[i].y);
        glow.stroke({ width: step.width * z, color, cap: 'round', join: 'round', alpha: step.alpha * alphaScale });
      }
    };

    for (const b of this.barrages) {
      const N = b.wrapNodes.length;
      const ink: StrokeStyle = { width: LINK_WIDTH * z, color: INK_COLOR, cap: 'round', join: 'round' };
      // Once the ring closes the seal holds briefly, then this fades 1 -> 0 so the
      // completed spell dissolves instead of vanishing in a single frame. A standing
      // trap never fades - it stays fully lit and re-traces its progress each volley.
      const fade = b.persistent
        ? 1
        : b.fired >= N
          ? Math.max(0, 1 - Math.max(0, b.holdElapsed - CAST_HOLD_MS) / CAST_FADE_MS)
          : 1;

      // Fractional progress: the tip TRAILS at the last-fired node (fired-1) and
      // creeps toward the next, so it stays in lockstep with that node's spark and
      // bolt (a unit fires from node[j] exactly as the tip sits on node[j]). frac
      // is how far the current interval has elapsed - forced to 1 once the ring has
      // closed, so the final closing segment draws full. prog is the tip's
      // parametric position along the ring in [0, N].
      const frac = b.fired < N ? Math.min(1, b.elapsed / b.interval) : 1;
      const prog = Math.max(0, Math.min(N, b.fired - 1 + frac));
      const progPts = this.ringProgressPx(b.wrapNodes, prog);

      // Bloom under this seal (additive, beneath the crisp lines): the engine and
      // the full ring glow faintly in amber; the bright progress line and the fired
      // wrap nodes glow stronger in the element colour - light tracing the cast.
      this.glowPolylines(glow, b.inner, INK_COLOR, false, 0.9 * fade);
      this.glowPolylines(glow, [b.wrapNodes], INK_COLOR, true, 0.45 * fade);
      this.glowNodes(glow, b.inner.flat(), INK_COLOR, 0.85 * fade);
      this.glowNodes(glow, b.wrapNodes.slice(b.fired), INK_COLOR, 0.7 * fade); // pending: amber
      glowPolylinePx(progPts, b.color, 1.1 * fade);
      this.glowNodes(glow, b.wrapNodes.slice(0, b.fired), b.color, fade); // fired: element colour

      // Engine: the sigil + signs, full ink.
      for (const path of b.inner) polyline(path, false, { ...ink, alpha: 0.95 * fade });
      // The ring: a full, intact, dim track for the whole cast.
      polyline(b.wrapNodes, true, { ...ink, alpha: 0.4 * fade });
      // Progress: a bright line over the ring, creeping smoothly to the fractional tip.
      polylinePx(progPts, { width: (LINK_WIDTH + 2) * z, color: b.color, cap: 'round', join: 'round', alpha: 0.95 * fade });

      // Engine dots.
      for (const path of b.inner) {
        for (const n of path) {
          const p = this.nodePx(n.c, n.r);
          lit.circle(p.x, p.y, NODE_HIT_RADIUS * z).fill({ color: INK_COLOR, alpha: 0.16 * fade });
          lit.circle(p.x, p.y, NODE_RADIUS * z).fill({ color: INK_COLOR, alpha: 0.95 * fade });
        }
      }
      // Ring dots: a node lights (element colour) exactly when the visible cast
      // reaches it, and stays amber until then.
      for (let i = 0; i < N; i += 1) {
        const p = this.nodePx(b.wrapNodes[i].c, b.wrapNodes[i].r);
        const done = i < b.fired;
        lit.circle(p.x, p.y, NODE_RADIUS * z).fill({ color: done ? b.color : INK_COLOR, alpha: (done ? 1 : 0.85) * fade });
      }
    }
  }

  /** Stop all casting seals and clear their display (does not touch the pending draw). */
  cancelAllCasts() {
    this.barrages = [];
    this.castLinks.clear();
    this.castNodes.clear();
    this.glowCast.clear();
  }

  /**
   * Gracefully retire every active casting seal: stop it firing and drop it into
   * the completed-seal fade so it dissolves over CAST_FADE_MS instead of being
   * cut dead. Used when a wave is cleared - the player's in-flight spells wind
   * down with a fade. stepCasts then advances the fade and removes each seal.
   */
  fadeOutCasts() {
    for (const b of this.barrages) {
      if (b.persistent) continue; // standing traps outlive a wave clear - they are the network
      b.fired = b.wrapNodes.length; // mark visual complete
      b.resolved = b.wrapNodes.length; // stop pending hidden wrap-burst work
      b.holdElapsed = Math.max(b.holdElapsed, CAST_HOLD_MS); // skip the hold, fade now
    }
    this.markDirty('casts');
  }

  /** Clear the pending composition and abort any casting seals; the grid stays. */
  clearAll() {
    this.cancelAllCasts(); // 'c'/Delete also aborts seals mid-cast
    this.world?.tilemap?.clearRamparts(); // and tears down any standing earth walls
    this.strokes = [];
    this.tip = null;
    this.visited = [];
    this.markDirty('grid', 'strokes'); // drawn nodes are gone; reveal collapses back to the cursor
    this.onSpell?.({ ast: null, ir: null, cast: false });
  }

  destroy() {
    this.app.ticker.remove(this._updateTick);
    this.app.ticker.remove(this._renderTick);
    this.app.stage.off('pointerdown', this._onDown);
    this.app.stage.off('pointermove', this._onMove);
    this.app.stage.off('pointerup', this._onUp);
    this.app.stage.off('pointerupoutside', this._onUp);
    this.app.renderer.off('resize', this._onResize);
    this.app.canvas.removeEventListener('contextmenu', this._onContext);
    this.app.canvas.removeEventListener('pointerleave', this._onLeave);
    window.removeEventListener('keydown', this._onKey);
    this.fxLayer.destroy();
    this.fx.destroy({ children: true });
    this.castFx.destroy({ children: true });
    this.layer.destroy({ children: true });
  }
}
