import { Container, Graphics } from 'pixi.js';
import { classifyPattern } from '../draw/parser/patternClassifier.js';
import { compileSpell } from '../draw/compiler/spellBuilder.js';
import { snapTrace } from '../draw/grid/lattice.js';
import { addStroke, removeEdge } from '../draw/grid/merge.js';
import { analyzeComposition, polygonFromLoop, loopContainsNode } from '../draw/parser/composition.js';
import { CONFIG } from '../draw/config.js';

const INK_COLOR = 0xffb74d; // amber - lit nodes + links
const GUIDE_COLOR = 0x5c4a36; // dim - grid lines + unlit dots
const LINK_WIDTH = 4;
const NODE_RADIUS = 11; // px; the dot itself
const NODE_HIT_RADIUS = 22; // px; halo on a lit node
const TIP_RADIUS = 7; // px; marker on the live pointer while dragging, before it snaps
const CAST_MS = 480;

// Projectile (fireball) FX. A directed spell launches an orb from the wrap centre
// along the spell's aim; an undirected spell just does the cast-pulse ring.
const ELEMENT_COLORS = {
  fire: 0xff6a2c,
  water: 0x46a8ff,
  wind: 0x86e6bd,
  earth: 0xc6924a,
  light: 0xffe7a0
};
const PROJECTILE_CORE = 0xfff3d2; // hot near-white core, every element
const PROJECTILE_RADIUS = 13; // px orb radius at effectScale 1
const PROJECTILE_SPEED = 0.85; // px per ms, baseline (scaled by force)
const PROJECTILE_MIN_DIST = 360; // px travelled at range 0
const PROJECTILE_RANGE_DIST = 520; // additional px at range 1
const PROJECTILE_BURST_MS = 220; // fade-out burst when it lands / leaves screen
const PROJECTILE_TRAIL = 16; // comet-tail samples kept

// Cast barrage: the wrap ring stays fully drawn and a progress line traces over
// it, lighting one more segment for each fireball. One bolt launches from the
// sigil per wrap node, every interval, until the progress line closes the ring -
// the sigil + signs stay lit as the engine while drawing is locked.
const CAST_INTERVAL_MS = 1000; // base ms between fireballs - one wrap node each
const CAST_INTERVAL_MIN = 120; // floor after hasten signs stack (x0.5 each)
const CAST_INTERVAL_MAX = 4000; // ceiling after slow signs stack (x2 each)
const CAST_HOLD_MS = 420; // the completed (fully lit) ring lingers this long at full strength
const CAST_FADE_MS = 520; // then the whole seal fades out over this long before it clears
const AREA_INSET = 0.42; // pull an undirected blast in from its wrap node toward centre
const AREA_BLAST_MS = 320; // undirected in-area explosion fade
const AREA_BLAST_SCALE = 2.3; // bigger than a projectile orb - it's an area hit
const NODE_SPARK_MS = 260; // the little flash as a consumed wrap node winks out

const ERASE_RADIUS = 30; // px; RMB eraser reach - removes the single node it touches
const EDGE_ERASE_RADIUS = 16; // px; how near a link the eraser cuts it (when off any node)
const ERASE_MIN_MOVE = 4; // px; resample distance while dragging the eraser

/** Perpendicular distance from point (px, py) to segment (ax, ay)-(bx, by). */
function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
const REVEAL_RADIUS = 312; // px; the grid is only drawn within this of the cursor or a drawn node (~one tile = 112px wider than before)
const REVEAL_LEVELS = 4; // dot-brightness steps for the soft fade toward the reveal edge

// The active drag is tracked in world space (pixels relative to the lattice origin,
// node (c,r) sitting at (c*spacing, r*spacing)) rather than in screen space, so it
// stays pinned to the grid as the camera scrolls under it. Snapping a world point
// therefore uses a zero anchor.
const WORLD_ORIGIN = { x: 0, y: 0 };

/**
 * The brush: a persistent node-graph casting surface (a pattern lock). A fixed
 * grid of dots, centred on screen, is always present. Pressing snaps to the
 * nearest cell; dragging across nodes traces a shape that snaps to the grid.
 *
 * Casting is compositional (wrap-to-cast): the player draws a sigil shape and any
 * sign shapes, then a closed "wrap" of any shape around them to seal and fire.
 * Strokes accumulate until a wrap encloses them; shapes may not overlap.
 *
 *   strokes -> classifyPattern() -> glyphAST -> compileSpell() -> SpellIR
 *
 * - Left button drag: trace one shape; it joins the pending composition. A node
 *   is lit once and an edge drawn once, so a drag that touches an existing shape
 *   merges into it - you can build one shape over several strokes. The stroke that
 *   closes a wrap around the others casts (ADR-0003), then clears.
 * - Right button drag: erase individual nodes from the pending shapes.
 * - `c` / Delete / Backspace: clear the pending composition.
 *
 * Recognition is exact, deterministic, and scale-invariant: the same shape drawn
 * small or large is the same spell, and the sigil's size sets the power.
 */
export class Brush {
  /**
   * @param {import('pixi.js').Application} app
   * @param {{ dictionary: any, onSpell?: (s: { ast: any, ir: any, cast: boolean }) => void }} opts
   */
  constructor(app, { dictionary, onSpell, world } = {}) {
    this.app = app;
    this.dictionary = dictionary;
    this.onSpell = onSpell;
    this.world = world ?? null;

    /**
     * Pixel position of grid node (0,0). It tracks the camera so the lattice
     * lives in world space: as the player runs, the nodes scroll with the world
     * instead of staying glued under the (screen-centred) character. With no
     * world it falls back to a fixed screen-centre grid.
     * @type {{x:number,y:number}}
     */
    this.anchor = this.world
      ? { x: this.world.camera.x, y: this.world.camera.y }
      : { x: app.screen.width / 2, y: app.screen.height / 2 };
    /** @type {{x:number,y:number}|null} latest pointer position; the grid reveal follows it */
    this.cursorPos = { ...this.anchor };
    /** @type {{c:number,r:number}[][]} committed shapes of the pending composition */
    this.strokes = [];
    /** @type {{x:number,y:number}[]} raw pointer samples of the active drag */
    this.points = [];
    /** @type {{c:number,r:number}[]} snapped nodes of the active drag */
    this.visited = [];
    this.drawing = false;
    this.erasing = false;
    /** @type {object[]} casting seals firing in parallel; each has its own ring + progress */
    this.barrages = [];
    this._castTick = null;
    this._followTick = null;
    this.lastErase = null;

    this.layer = new Container();
    this.grid = new Graphics(); // persistent lattice lines + unlit dots
    this.castLinks = new Graphics(); // casting seals: rings + progress lines
    this.castNodes = new Graphics(); // casting seal dots
    this.links = new Graphics(); // pending composition's connecting lines
    this.litNodes = new Graphics(); // pending composition's visited dots, on top
    this.layer.addChild(this.grid);
    this.layer.addChild(this.castLinks);
    this.layer.addChild(this.castNodes);
    this.layer.addChild(this.links);
    this.layer.addChild(this.litNodes);

    // Cast FX (fireballs, bursts, activation rings) live in this layer, whose origin
    // is kept pinned to the lattice anchor (the camera). Effects are drawn in that
    // world-local frame, so a spell stays put in the world - launching from the seal
    // and scrolling with it - instead of being glued to the screen near the player.
    this.castFx = new Container();
    this.castFx.position.set(this.anchor.x, this.anchor.y);
    this.fx = new Container(); // eraser cursor, screen space, on top
    this.cursor = new Graphics(); // eraser radius indicator
    this.fx.addChild(this.cursor);
    app.stage.addChild(this.layer);
    app.stage.addChild(this.castFx);
    app.stage.addChild(this.fx);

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
        ? { x: this.world.camera.x, y: this.world.camera.y }
        : { x: this.app.screen.width / 2, y: this.app.screen.height / 2 };
      this.castFx.position.set(this.anchor.x, this.anchor.y);
      this.cursorPos = { x: this.app.screen.width / 2, y: this.app.screen.height / 2 };
      this.drawGrid();
      this.drawCasts();
      this.drawStrokes();
    };
    app.renderer.on('resize', this._onResize);

    this._onContext = (e) => e.preventDefault(); // RMB is the eraser, not a menu
    app.canvas.addEventListener('contextmenu', this._onContext);

    // When the pointer leaves the canvas the reveal collapses back to just the
    // drawn nodes (no cursor spotlight follows it off-screen).
    this._onLeave = () => {
      this.cursorPos = null;
      this.drawGrid();
    };
    app.canvas.addEventListener('pointerleave', this._onLeave);

    this._onKey = (e) => this.onKey(e);
    window.addEventListener('keydown', this._onKey);

    // The casting lattice is anchored to the world: follow the camera each frame
    // and redraw only when it moves, so the nodes scroll with the world.
    if (this.world) {
      this._followTick = () => this.followCamera();
      app.ticker.add(this._followTick);
    }

    this.drawGrid();
  }

  /** Track the camera so the lattice stays fixed in world space; redraw on move. */
  followCamera() {
    const { x, y } = this.world.camera;
    if (x === this.anchor.x && y === this.anchor.y) return;
    this.anchor = { x, y };
    this.castFx.position.set(x, y); // keep cast effects pinned to the world

    // The world just scrolled under a stationary (or slowly-moving) pointer. Keep the
    // active gesture tracking the cursor's *new* world position so a drag or erase
    // continues across the nodes that scroll past it while running - not only on the
    // pointer events the browser happens to fire.
    if (this.drawing && this.cursorPos) {
      this.points.push(this.worldPoint(this.cursorPos.x, this.cursorPos.y));
      this.visited = this.snapDrawable(this.points);
    } else if (this.erasing && this.cursorPos) {
      if (this.erasePointAt(this.cursorPos.x, this.cursorPos.y)) {
        this.lastErase = { ...this.cursorPos };
      }
    }

    this.drawGrid();
    this.drawStrokes();
    this.drawCasts();
  }

  get spacing() {
    return CONFIG.grid.spacingPx;
  }

  /** Pixel position of grid node (c, r). */
  nodePx(c, r) {
    return { x: this.anchor.x + c * this.spacing, y: this.anchor.y + r * this.spacing };
  }

  /** Screen (global) pointer position -> world-space point, fixed to the lattice as it scrolls. */
  worldPoint(x, y) {
    return { x: x - this.anchor.x, y: y - this.anchor.y };
  }

  /** A screen point -> the cast-FX layer's local frame (which is pinned to the anchor). */
  fxLocal(pt) {
    return { x: pt.x - this.castFx.position.x, y: pt.y - this.castFx.position.y };
  }

  /**
   * Nodes a new stroke may not light: those on the footprint (interior or boundary)
   * of any seal that is currently casting. You can draw a fresh spell anywhere else
   * while one fires - just not on top of it.
   */
  isBlocked(node) {
    return this.barrages.some((b) => b.wrapPoly && loopContainsNode(b.wrapPoly, node));
  }

  /** snapTrace over world-space samples, with nodes lying on an active casting seal dropped. */
  snapDrawable(points) {
    const nodes = snapTrace(points, WORLD_ORIGIN, CONFIG);
    return this.barrages.length ? nodes.filter((n) => !this.isBlocked(n)) : nodes;
  }

  /** @param {import('pixi.js').FederatedPointerEvent} e */
  onDown(e) {
    const { x, y } = e.global;
    this.cursorPos = { x, y };
    if (e.button === 2) {
      // Right button: erase nodes the cursor sweeps over, or cut the links between.
      this.erasing = true;
      this.lastErase = { x, y };
      this.drawCursor(x, y);
      const changed = this.erasePointAt(x, y);
      this.drawGrid();
      if (changed) this.drawStrokes();
      return;
    }
    this.drawing = true;
    this.points = [this.worldPoint(x, y)]; // world space, so the stroke holds its grid as the camera scrolls
    this.visited = this.snapDrawable(this.points); // snaps to nearest cell, off casting seals
    this.drawGrid();
    this.drawStrokes();
  }

  /** @param {import('pixi.js').FederatedPointerEvent} e */
  onMove(e) {
    const { x, y } = e.global;
    this.cursorPos = { x, y };
    if (this.drawing) {
      this.points.push(this.worldPoint(x, y));
      this.visited = this.snapDrawable(this.points);
      this.drawGrid();
      this.drawStrokes();
      return;
    }
    if (this.erasing) {
      this.drawCursor(x, y);
      if (this.lastErase && Math.hypot(x - this.lastErase.x, y - this.lastErase.y) < ERASE_MIN_MOVE) {
        this.drawGrid(); // small move; keep the reveal tracking the cursor
        return;
      }
      this.lastErase = { x, y };
      const changed = this.erasePointAt(x, y);
      this.drawGrid();
      if (changed) this.drawStrokes();
      return;
    }
    // Idle: the reveal simply follows the cursor.
    this.drawGrid();
  }

  onUp() {
    if (this.drawing) {
      this.drawing = false;
      this.points = [];
      if (this.visited.length >= 2) {
        // Fold the drag into the composition: shapes it touches merge into one,
        // and every node/edge it shares is kept only once (drawn over only once).
        this.strokes = addStroke(this.strokes, this.visited);
      }
      this.visited = [];
      this.recompute();
    } else if (this.erasing) {
      this.erasing = false;
      this.lastErase = null;
      this.cursor.clear();
      this.recompute();
    }
  }

  /**
   * Erase under the cursor: a lit node if one is in reach, otherwise the link the
   * cursor hovers between nodes - so you can pull two connected nodes apart without
   * deleting either. Returns whether anything changed.
   */
  erasePointAt(x, y) {
    if (this.eraseAt(x, y)) return true;
    return this.eraseEdgeAt(x, y);
  }

  /**
   * Erase the individual nodes within ERASE_RADIUS of (x, y) from any pending
   * shape, rejoining the rest of the path. A shape left with fewer than two
   * nodes is dropped. Returns whether anything changed.
   */
  eraseAt(x, y) {
    let changed = false;
    const next = [];
    for (const stroke of this.strokes) {
      const kept = stroke.filter((n) => {
        const p = this.nodePx(n.c, n.r);
        return Math.hypot(p.x - x, p.y - y) > ERASE_RADIUS;
      });
      if (kept.length !== stroke.length) changed = true;
      if (kept.length >= 2) next.push(kept);
    }
    if (changed) this.strokes = next;
    return changed;
  }

  /**
   * Cut the link nearest to (x, y), if it's within EDGE_ERASE_RADIUS, detaching the
   * two nodes it joined (both stay lit). The shape splits into whatever pieces are
   * left connected. Returns whether a link was cut.
   */
  eraseEdgeAt(x, y) {
    let bestDist = EDGE_ERASE_RADIUS;
    let hit = null;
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

  drawCursor(x, y) {
    this.cursor.clear();
    this.cursor
      .circle(x, y, ERASE_RADIUS)
      .fill({ color: 0xff7a7a, alpha: 0.1 })
      .stroke({ width: 1.5, color: 0xff7a7a, alpha: 0.9 });
  }

  /** @param {KeyboardEvent} e */
  onKey(e) {
    const el = /** @type {HTMLElement} */ (e.target);
    if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
    if (e.key === 'c' || e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      this.clearAll();
    }
  }

  /** Run the accumulated composition through the pipeline; cast if a wrap sealed it. */
  recompute() {
    if (!this.dictionary) {
      this.drawStrokes();
      return;
    }
    const glyphAST = classifyPattern({
      traces: this.strokes,
      anchor: this.anchor,
      spacing: this.spacing,
      dictionary: this.dictionary,
      config: CONFIG,
    });
    const ir = compileSpell({ glyphAST, config: CONFIG });
    const cast = ir.active;

    this.onSpell?.({ ast: glyphAST, ir, cast });
    if (cast) {
      this.startBarrage(glyphAST, ir); // wrap nodes feed a timed fireball barrage
    } else {
      this.drawStrokes();
    }
  }

  /**
   * Points the grid lights up around: the cursor (when over the canvas) and every
   * node already committed or being dragged. The lattice is only drawn near these.
   */
  revealCenters() {
    const centers = [];
    if (this.cursorPos) centers.push(this.cursorPos);
    for (const stroke of this.strokes) {
      for (const n of stroke) centers.push(this.nodePx(n.c, n.r));
    }
    for (const n of this.visited) centers.push(this.nodePx(n.c, n.r));
    for (const b of this.barrages) {
      for (const stroke of b.inner) {
        for (const n of stroke) centers.push(this.nodePx(n.c, n.r));
      }
      for (const n of b.wrapNodes) centers.push(this.nodePx(n.c, n.r));
    }
    return centers;
  }

  /**
   * Draw the grid only where it's revealed: nodes within REVEAL_RADIUS of the
   * cursor or of an already-drawn node. Dots fade toward the radius and the cells
   * they sit in get a faint frame; everything further out stays dark.
   */
  drawGrid() {
    const g = this.grid;
    g.clear();

    const centers = this.revealCenters();
    if (centers.length === 0) return;

    const { width, height } = this.app.screen;
    const spacing = this.spacing;
    const half = spacing / 2;

    // Only the nodes visible on screen are candidates.
    const cx0 = Math.ceil((0 - this.anchor.x) / spacing);
    const cx1 = Math.floor((width - this.anchor.x) / spacing);
    const cy0 = Math.ceil((0 - this.anchor.y) / spacing);
    const cy1 = Math.floor((height - this.anchor.y) / spacing);

    const dotLevels = new Map(); // brightness step -> [{x,y}] of revealed dots
    const vEdges = new Set(); // "lineIndex|row" - vertical cell-frame segments
    const hEdges = new Set(); // "lineIndex|col" - horizontal cell-frame segments

    for (let r = cy0; r <= cy1; r++) {
      for (let c = cx0; c <= cx1; c++) {
        const p = this.nodePx(c, r);
        let nearest = Infinity;
        for (const ctr of centers) {
          const d = Math.hypot(p.x - ctr.x, p.y - ctr.y);
          if (d < nearest) nearest = d;
        }
        if (nearest > REVEAL_RADIUS) continue;

        // 1 at a centre, fading to 0 at the radius; quantised into a few steps so
        // each brightness is one stroke call.
        const t = 1 - nearest / REVEAL_RADIUS;
        const level = Math.max(1, Math.round(t * REVEAL_LEVELS));
        if (!dotLevels.has(level)) dotLevels.set(level, []);
        dotLevels.get(level).push(p);

        // The four cell edges framing this node (deduped so shared edges between
        // adjacent revealed cells aren't drawn - and brightened - twice).
        vEdges.add(`${c - 1}|${r}`);
        vEdges.add(`${c}|${r}`);
        hEdges.add(`${r - 1}|${c}`);
        hEdges.add(`${r}|${c}`);
      }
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

    // Hollow snap-target dots, brighter the closer to a reveal centre.
    for (const [level, pts] of dotLevels) {
      for (const p of pts) g.circle(p.x, p.y, NODE_RADIUS);
      g.stroke({ width: 2, color: GUIDE_COLOR, alpha: 0.55 * (level / REVEAL_LEVELS) });
    }
  }

  /** Draw every committed shape plus the in-progress drag: links + lit nodes. */
  drawStrokes() {
    const link = this.links;
    const lit = this.litNodes;
    link.clear();
    lit.clear();

    const paths = this.visited.length ? [...this.strokes, this.visited] : this.strokes;
    // Live pointer position while dragging (null when idle/erasing). Stored in world
    // space, so project it back to the screen for drawing.
    const tipWorld = this.drawing && this.points.length ? this.points[this.points.length - 1] : null;
    const tip = tipWorld ? { x: this.anchor.x + tipWorld.x, y: this.anchor.y + tipWorld.y } : null;

    for (const path of paths) {
      if (path.length >= 2) {
        const first = this.nodePx(path[0].c, path[0].r);
        link.moveTo(first.x, first.y);
        for (let i = 1; i < path.length; i++) {
          const p = this.nodePx(path[i].c, path[i].r);
          link.lineTo(p.x, p.y);
        }
      }
    }
    link.stroke({ width: LINK_WIDTH, color: INK_COLOR, cap: 'round', join: 'round', alpha: 0.95 });

    // Leader from the last snapped node out to the live tip, so the tip stays
    // visible in the gap before the pointer snaps onto the next node.
    if (tip && this.visited.length) {
      const tail = this.visited[this.visited.length - 1];
      const a = this.nodePx(tail.c, tail.r);
      link
        .moveTo(a.x, a.y)
        .lineTo(tip.x, tip.y)
        .stroke({ width: LINK_WIDTH, color: INK_COLOR, cap: 'round', alpha: 0.45 });
    }

    for (const path of paths) {
      for (const n of path) {
        const p = this.nodePx(n.c, n.r);
        lit.circle(p.x, p.y, NODE_HIT_RADIUS).fill({ color: INK_COLOR, alpha: 0.16 });
        lit.circle(p.x, p.y, NODE_RADIUS).fill({ color: INK_COLOR, alpha: 0.95 });
      }
    }

    // A marker on the live pointer itself, shown even before it reaches a node.
    if (tip) {
      lit.circle(tip.x, tip.y, TIP_RADIUS).fill({ color: INK_COLOR, alpha: 0.9 });
    }
  }

  /**
   * Begin a cast barrage. The wrap ring stays fully drawn; a progress line traces
   * over it, lighting one more segment for each fireball, until it closes the ring.
   * One bolt launches from the sigil per wrap node, every interval. A directed spell
   * fires projectiles along its aim; an undirected (or aim-cancelled) spell detonates
   * inside the wrap area once per node. Speed signs scale the interval via
   * ir.castIntervalScale. Barrages run in parallel - the player is free to draw a new
   * spell elsewhere (just not over a casting seal), and it casts on its own.
   *
   * @param {{ ring?: object, primarySigil?: { center?: {x:number,y:number} } }} glyphAST
   * @param {{ element?: string, effectScale?: number, range?: number, force?: number,
   *           direction?: { x: number, y: number }, castIntervalScale?: number }} ir
   */
  startBarrage(glyphAST, ir) {
    const comp = analyzeComposition(this.strokes);
    if (!comp.valid || !comp.wrap) {
      // Defensive: a valid cast always has a clean wrap. If not, pulse and drop the
      // pending composition without touching any other seal already casting.
      this.pulseRing(glyphAST.ring);
      this.strokes = [];
      this.drawGrid();
      this.drawStrokes();
      return;
    }

    const wrapNodes = this.uniqueNodes(comp.wrap);
    const aim = { x: ir?.direction?.x ?? 0, y: ir?.direction?.y ?? 0 };
    const interval = Math.min(
      CAST_INTERVAL_MAX,
      Math.max(CAST_INTERVAL_MIN, CAST_INTERVAL_MS * (ir?.castIntervalScale ?? 1))
    );

    this.barrages.push({
      inner: comp.inner, // the engine - stays lit until the ring completes
      wrapNodes, // the full ring; nodes are never removed, only progressed over
      wrapPoly: polygonFromLoop(comp.wrap), // footprint that blocks drawing over it
      fired: 0, // how many bolts (= ring segments lit) so far
      holdElapsed: 0, // time the completed ring has lingered, then faded
      // Emitter + wrap centre in the cast-FX local frame, so the barrage launches
      // from - and stays pinned to - its spot in the world as the player runs.
      centroid: this.fxLocal(this.centroidPx(wrapNodes)),
      origin: this.fxLocal(glyphAST.primarySigil?.center ?? glyphAST.ring?.center ?? this.anchor),
      aim,
      directed: Math.hypot(aim.x, aim.y) >= 1e-3,
      color: ELEMENT_COLORS[ir.element] ?? ELEMENT_COLORS.fire,
      radius: PROJECTILE_RADIUS * (ir.effectScale ?? 1),
      distance: PROJECTILE_MIN_DIST + (ir.range ?? 0) * PROJECTILE_RANGE_DIST,
      speed: PROJECTILE_SPEED * (0.7 + (ir.force ?? 0) * 0.6),
      interval,
      elapsed: interval // fire the first node immediately
    });

    // The sealed composition becomes a barrage; the pending draw area is freed.
    this.strokes = [];
    this.onSpell?.({ ast: null, ir: null, cast: false }); // ready to draw the next spell
    this.pulseRing(glyphAST.ring);
    this.drawGrid();
    this.drawStrokes();
    this.drawCasts();

    if (!this._castTick) {
      this._castTick = (ticker) => this.stepCasts(ticker);
      this.app.ticker.add(this._castTick);
    }
  }

  /** Advance every active barrage; fire a node each interval; retire completed ones. */
  stepCasts(ticker) {
    if (!this.barrages.length) return;
    let changed = false;
    const survivors = [];
    for (const b of this.barrages) {
      b.elapsed += ticker.deltaMS;
      while (b.fired < b.wrapNodes.length && b.elapsed >= b.interval) {
        b.elapsed -= b.interval;
        this.fireNode(b, b.wrapNodes[b.fired]);
        b.fired += 1;
        changed = true;
      }
      if (b.fired >= b.wrapNodes.length) {
        b.holdElapsed += ticker.deltaMS; // hold, then fade the completed seal out
        changed = true; // keep redrawing so the fade animates
        if (b.holdElapsed >= CAST_HOLD_MS + CAST_FADE_MS) {
          continue; // fully faded; drop it (do not keep in survivors)
        }
      }
      survivors.push(b);
    }
    if (survivors.length !== this.barrages.length) this.barrages = survivors;
    if (changed) {
      this.drawGrid();
      this.drawCasts();
    }
    if (!this.barrages.length) {
      this.app.ticker.remove(this._castTick);
      this._castTick = null;
    }
  }

  /** Fire one wrap node: launch its fireball from the sigil (or an in-area blast). */
  fireNode(b, node) {
    const at = this.fxLocal(this.nodePx(node.c, node.r)); // node's spot in the cast-FX frame
    if (b.directed) {
      const mag = Math.hypot(b.aim.x, b.aim.y) || 1;
      this.flyProjectile(b.origin, b.aim.x / mag, b.aim.y / mag, b.color, b.radius, b.distance, b.speed);
      this.burstFx(b.origin, b.color, b.radius * 0.9, NODE_SPARK_MS); // muzzle flash at the sigil
    } else {
      // No aim: detonate inside the wrap, tied to this node but pulled inward.
      const inside = {
        x: at.x + (b.centroid.x - at.x) * AREA_INSET,
        y: at.y + (b.centroid.y - at.y) * AREA_INSET
      };
      this.burstFx(inside, b.color, b.radius * AREA_BLAST_SCALE, AREA_BLAST_MS);
    }
    this.burstFx(at, b.color, b.radius * 0.7, NODE_SPARK_MS); // a pulse on the node the line reaches
  }

  /** Distinct nodes of a (possibly closed) wrap loop, kept in draw order. */
  uniqueNodes(stroke) {
    const seen = new Set();
    const out = [];
    for (const n of stroke) {
      const key = `${n.c},${n.r}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ c: n.c, r: n.r });
    }
    return out;
  }

  /** Pixel centroid of a node list. */
  centroidPx(nodes) {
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
   * Draw every active casting seal: the engine (inner shapes), the full wrap ring as
   * a dim intact track, and a bright element-coloured progress line traced over the
   * ring - one segment per bolt fired - until it closes.
   */
  drawCasts() {
    const link = this.castLinks;
    const lit = this.castNodes;
    link.clear();
    lit.clear();
    if (!this.barrages.length) return;

    const polyline = (path, close, opts) => {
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

    for (const b of this.barrages) {
      const N = b.wrapNodes.length;
      const ink = { width: LINK_WIDTH, color: INK_COLOR, cap: 'round', join: 'round' };
      // Once the ring closes the seal holds briefly, then this fades 1 -> 0 so the
      // completed spell dissolves instead of vanishing in a single frame.
      const fade =
        b.fired >= N ? Math.max(0, 1 - Math.max(0, b.holdElapsed - CAST_HOLD_MS) / CAST_FADE_MS) : 1;

      // Engine: the sigil + signs, full ink.
      for (const path of b.inner) polyline(path, false, { ...ink, alpha: 0.95 * fade });
      // The ring: a full, intact, dim track for the whole cast.
      polyline(b.wrapNodes, true, { ...ink, alpha: 0.4 * fade });
      // Progress: a bright line over the ring, advancing one segment per bolt.
      if (b.fired > 0) {
        const pts = [];
        for (let i = 0; i <= b.fired; i += 1) pts.push(b.wrapNodes[i % N]);
        polyline(pts, false, { width: LINK_WIDTH + 2, color: b.color, cap: 'round', join: 'round', alpha: 0.95 * fade });
      }

      // Engine dots.
      for (const path of b.inner) {
        for (const n of path) {
          const p = this.nodePx(n.c, n.r);
          lit.circle(p.x, p.y, NODE_HIT_RADIUS).fill({ color: INK_COLOR, alpha: 0.16 * fade });
          lit.circle(p.x, p.y, NODE_RADIUS).fill({ color: INK_COLOR, alpha: 0.95 * fade });
        }
      }
      // Ring dots: fired nodes glow in the element colour, pending stay amber.
      for (let i = 0; i < N; i += 1) {
        const p = this.nodePx(b.wrapNodes[i].c, b.wrapNodes[i].r);
        const done = i < b.fired;
        lit.circle(p.x, p.y, NODE_RADIUS).fill({ color: done ? b.color : INK_COLOR, alpha: (done ? 1 : 0.85) * fade });
      }
    }
  }

  /** Stop all casting seals and clear their display (does not touch the pending draw). */
  cancelAllCasts() {
    if (this._castTick) {
      this.app.ticker.remove(this._castTick);
      this._castTick = null;
    }
    this.barrages = [];
    this.castLinks.clear();
    this.castNodes.clear();
  }

  /** A one-shot activation ring at the seal centre (purely visual). */
  pulseRing(ring) {
    const center = this.fxLocal(ring?.center ?? this.anchor); // world-local, scrolls with the seal
    const baseRadius = ring?.radius ?? this.spacing;
    const g = new Graphics();
    this.castFx.addChild(g);
    let elapsed = 0;
    const tick = (ticker) => {
      elapsed += ticker.deltaMS;
      const k = Math.min(1, elapsed / CAST_MS);
      const r = baseRadius * (1 + k * 0.7);
      g.clear();
      g.circle(center.x, center.y, r).fill({ color: INK_COLOR, alpha: 0.28 * (1 - k) });
      g.circle(center.x, center.y, r).stroke({ width: 5 * (1 - k) + 1, color: 0xffe2ad, alpha: 1 - k });
      if (k >= 1) {
        this.app.ticker.remove(tick);
        g.destroy();
      }
    };
    this.app.ticker.add(tick);
  }

  /**
   * Fly one projectile (a fireball) from origin along a unit vector (ux, uy). Origin
   * and the path are in the cast-FX local frame, so the bolt launches from the seal's
   * world spot and scrolls with it. It advances at `speed` px/ms, leaves a comet tail,
   * and bursts on reaching `distance` or leaving the screen. Fire-and-forget.
   */
  flyProjectile(origin, ux, uy, color, radius, distance, speed) {
    const { width, height } = this.app.screen;
    // The path is local; test the on-screen position (local + the layer's anchor).
    const offscreen = (x, y) => {
      const sx = this.castFx.position.x + x;
      const sy = this.castFx.position.y + y;
      return sx < -80 || sx > width + 80 || sy < -80 || sy > height + 80;
    };
    const g = new Graphics();
    this.castFx.addChild(g);
    const trail = [];
    let traveled = 0;
    let burst = -1; // -1 while flying; >= 0 once it lands
    const tick = (ticker) => {
      if (burst < 0) {
        traveled += speed * ticker.deltaMS;
        const x = origin.x + ux * traveled;
        const y = origin.y + uy * traveled;
        trail.push({ x, y });
        if (trail.length > PROJECTILE_TRAIL) trail.shift();
        this.drawProjectile(g, trail, radius, color);
        if (traveled >= distance || offscreen(x, y)) burst = 0;
        return;
      }
      burst += ticker.deltaMS;
      const k = Math.min(1, burst / PROJECTILE_BURST_MS);
      this.drawBurst(g, trail[trail.length - 1] ?? origin, radius, color, k);
      if (k >= 1) {
        this.app.ticker.remove(tick);
        g.destroy();
      }
    };
    this.app.ticker.add(tick);
  }

  /** A standalone expanding burst at `at` (cast-FX-local: consumed-node spark or in-area blast). */
  burstFx(at, color, radius, durationMs) {
    const g = new Graphics();
    this.castFx.addChild(g);
    let elapsed = 0;
    const tick = (ticker) => {
      elapsed += ticker.deltaMS;
      const k = Math.min(1, elapsed / durationMs);
      this.drawBurst(g, at, radius, color, k);
      if (k >= 1) {
        this.app.ticker.remove(tick);
        g.destroy();
      }
    };
    this.app.ticker.add(tick);
  }

  /** The flying orb: a fading comet tail, a soft glow halo, and a hot core. */
  drawProjectile(g, trail, radius, color) {
    g.clear();
    for (let i = 0; i < trail.length - 1; i += 1) {
      const t = i / trail.length; // 0 oldest -> ~1 newest
      const p = trail[i];
      g.circle(p.x, p.y, radius * (0.25 + t * 0.6)).fill({ color, alpha: 0.04 + t * 0.18 });
    }
    const head = trail[trail.length - 1];
    g.circle(head.x, head.y, radius * 1.8).fill({ color, alpha: 0.22 });
    g.circle(head.x, head.y, radius * 1.15).fill({ color, alpha: 0.5 });
    g.circle(head.x, head.y, radius * 0.6).fill({ color: PROJECTILE_CORE, alpha: 0.95 });
  }

  /** The impact burst when the projectile lands or leaves the screen. */
  drawBurst(g, at, radius, color, k) {
    g.clear();
    const r = radius * (1.2 + k * 2.4);
    g.circle(at.x, at.y, r).fill({ color, alpha: 0.3 * (1 - k) });
    g.circle(at.x, at.y, r * 0.6).fill({ color: PROJECTILE_CORE, alpha: 0.6 * (1 - k) });
    g.circle(at.x, at.y, r).stroke({ width: 3 * (1 - k) + 1, color: PROJECTILE_CORE, alpha: 1 - k });
  }

  /** Clear the pending composition and abort any casting seals; the grid stays. */
  clearAll() {
    this.cancelAllCasts(); // 'c'/Delete also aborts seals mid-cast
    this.strokes = [];
    this.points = [];
    this.visited = [];
    this.drawGrid(); // drawn nodes are gone; reveal collapses back to the cursor
    this.drawStrokes();
    this.onSpell?.({ ast: null, ir: null, cast: false });
  }

  destroy() {
    this.cancelAllCasts();
    if (this._followTick) this.app.ticker.remove(this._followTick);
    this.app.stage.off('pointerdown', this._onDown);
    this.app.stage.off('pointermove', this._onMove);
    this.app.stage.off('pointerup', this._onUp);
    this.app.stage.off('pointerupoutside', this._onUp);
    this.app.renderer.off('resize', this._onResize);
    this.app.canvas.removeEventListener('contextmenu', this._onContext);
    this.app.canvas.removeEventListener('pointerleave', this._onLeave);
    window.removeEventListener('keydown', this._onKey);
    this.fx.destroy({ children: true });
    this.castFx.destroy({ children: true });
    this.layer.destroy({ children: true });
  }
}
