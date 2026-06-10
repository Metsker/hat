<script lang="ts">
  // Standalone authoring tool for the casting dictionary. Pick a sigil or sign,
  // redraw its node-graph shape on the grid, tune its semantic deltas, and watch
  // the recognizer's collision check live (every glyph must stay >= 2 edges from
  // all others). "Save to game" writes straight back to the JSON the game ships
  // with, via the dev-only /__editor/dictionary endpoint (see vite.config.js).
  import { onMount } from 'svelte';
  import GridEditor from './GridEditor.svelte';
  import {
    canonicalPattern,
    patternToPath,
    edgeSetOf,
    analyzeGlyph,
    parseValue,
  } from './dictionaryTools.js';
  import type { GlyphKind, GlyphPath, SemanticValue } from './dictionaryTools.js';
  import type { Dictionary } from '../lib/draw/index.js';
  import type { SigilSemantic, SignSemantic } from '../lib/draw/types.js';

  // The editor works on an open, free-text copy of each entry: `element` is a
  // bare string and `semantic` an open key/value bag while authoring (the user
  // adds arbitrary fields and types an element name), only narrowed to the
  // dictionary's closed types when saved. The loaded JSON entries are a subset
  // of these, so the typed fetch flows straight in. A value is a scalar from
  // parseValue, or the nested numeric `mods` object some signs carry.
  type SemanticEntryValue = SemanticValue | Record<string, number>;
  type SemanticBag = Record<string, SemanticEntryValue>;

  // Copy a loaded entry's semantic block into the open editor bag, dropping any
  // absent (undefined) optional fields so the bag holds only present values.
  function toBag(semantic: SigilSemantic | SignSemantic): SemanticBag {
    const out: SemanticBag = {};
    for (const [k, v] of Object.entries(semantic)) {
      if (v !== undefined) out[k] = v;
    }
    return out;
  }

  interface EditorSigil {
    id: string;
    displayName: string;
    element: string;
    nodePattern: number[][];
    semantic: SemanticBag;
  }

  interface EditorSign {
    id: string;
    displayName: string;
    nodePattern: number[][];
    semantic: SemanticBag;
  }

  type EditorGlyph = EditorSigil | EditorSign;
  type SaveState = 'idle' | 'saving' | 'saved' | 'error';

  // The list snippet renders either category, so it reads the union's shape:
  // `element` is sigil-only (absent on signs), the rest are shared.
  type GlyphListItem = {
    id: string;
    displayName: string;
    element?: string;
    nodePattern: number[][];
    semantic: SemanticBag;
  };

  const COLS = 9;
  const ROWS = 9;
  const ELEMENTS = ['fire', 'water', 'wind', 'earth', 'light'];
  const SUGGESTED: Record<GlyphKind, string[]> = {
    sigil: ['force', 'focus', 'spread', 'range', 'lifetimeBias'],
    sign: [
      'manifestation',
      'directionMode',
      'directionAngleDeg',
      'force',
      'focus',
      'spread',
      'range',
      'lifetimeBias',
      'castIntervalScale',
    ],
  };

  let loading = $state(true);
  let error = $state<string | null>(null);
  let sigils = $state<EditorSigil[]>([]);
  let signs = $state<EditorSign[]>([]);

  // Selection is tracked by (kind, index) rather than an object reference, so we
  // never compare $state proxies with `===` (which Svelte warns about). `selected`
  // is derived but still the live array element, so editing it mutates the doc.
  let selKind = $state<GlyphKind | null>(null);
  let selIndex = $state(-1);
  let editPath = $state<GlyphPath>({ nodes: [], closed: false });

  let dirty = $state(false);
  let saveState = $state<SaveState>('idle');
  let newKey = $state('');
  let newVal = $state('');

  const allGlyphs = $derived<EditorGlyph[]>([...sigils, ...signs]);
  const selectedKind = $derived(selKind);
  const selected = $derived.by<EditorGlyph | null>(() => {
    const list = selKind === 'sigil' ? sigils : selKind === 'sign' ? signs : null;
    return list ? (list[selIndex] ?? null) : null;
  });
  // The selection as a sigil when it is one - lets the element field read its
  // sigil-only `element` without re-narrowing the union in the markup. The cast
  // is guarded by the `selectedKind === 'sigil'` runtime check (sigils live only
  // in the `sigils` array), which TS can't infer across two separate deriveds.
  const selectedSigil = $derived<EditorSigil | null>(
    selectedKind === 'sigil' && selected ? (selected as EditorSigil) : null,
  );

  onMount(async () => {
    try {
      // Dev edits the real sigils.json/signs.json in place through the dev
      // server. The deployed (static) build has no server, so it reads the two
      // bundled files - Vite rewrites these new URLs to hashed assets - and
      // opens read-only.
      let data: Dictionary;
      if (import.meta.env.DEV) {
        const res = await fetch('/__editor/dictionary');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        data = (await res.json()) as Dictionary; // untyped fetch JSON boundary
      } else {
        const [sg, sn] = await Promise.all([
          fetch(new URL('../lib/draw/dictionary/sigils.json', import.meta.url)).then(
            (r) => r.json() as Promise<Dictionary['sigils']>, // untyped fetch JSON boundary
          ),
          fetch(new URL('../lib/draw/dictionary/signs.json', import.meta.url)).then(
            (r) => r.json() as Promise<Dictionary['signs']>, // untyped fetch JSON boundary
          ),
        ]);
        data = { sigils: sg, signs: sn };
      }
      sigils = (data.sigils ?? []).map((s) => ({
        id: s.id,
        displayName: s.displayName,
        element: s.element ?? '',
        nodePattern: s.nodePattern ?? [],
        semantic: toBag(s.semantic),
      }));
      signs = (data.signs ?? []).map((s) => ({
        id: s.id,
        displayName: s.displayName,
        nodePattern: s.nodePattern ?? [],
        semantic: toBag(s.semantic),
      }));
    } catch (e) {
      error =
        `Could not load the dictionary (${e instanceof Error ? e.message : e}). ` +
        `Run the dev server with \`npm run dev\` and open /editor.html.`;
    } finally {
      loading = false;
    }
  });

  function markDirty() {
    dirty = true;
    if (saveState === 'saved') saveState = 'idle';
  }

  // --- selection ---------------------------------------------------------
  function centerPath(path: GlyphPath): GlyphPath {
    if (!path.nodes.length) return path;
    let minC = Infinity;
    let minR = Infinity;
    let maxC = -Infinity;
    let maxR = -Infinity;
    for (const n of path.nodes) {
      if (n.c < minC) minC = n.c;
      if (n.r < minR) minR = n.r;
      if (n.c > maxC) maxC = n.c;
      if (n.r > maxR) maxR = n.r;
    }
    const dc = Math.round((COLS - 1) / 2 - (minC + maxC) / 2);
    const dr = Math.round((ROWS - 1) / 2 - (minR + maxR) / 2);
    return { nodes: path.nodes.map((n) => ({ c: n.c + dc, r: n.r + dr })), closed: path.closed };
  }

  function select(kind: GlyphKind, index: number) {
    selKind = kind;
    selIndex = index;
    const entry = (kind === 'sigil' ? sigils : signs)[index];
    editPath = entry ? centerPath(patternToPath(entry.nodePattern)) : { nodes: [], closed: false };
  }

  // --- shape editing -----------------------------------------------------
  // Commit the working path into the entry as a canonical lowest-terms
  // nodePattern - exactly what gets saved and what the recognizer compares.
  function commitShape() {
    if (!selected) return;
    selected.nodePattern = canonicalPattern(editPath.nodes, editPath.closed);
    markDirty();
  }

  function onVisit(c: number, r: number) {
    if (!selected || editPath.closed) return;
    const nodes = editPath.nodes;
    const last = nodes[nodes.length - 1];
    if (last && last.c === c && last.r === r) return; // ignore a repeat
    if (nodes.length >= 3 && nodes[0].c === c && nodes[0].r === r) {
      editPath = { nodes, closed: true }; // clicked the start -> seal the loop
    } else {
      editPath = { nodes: [...nodes, { c, r }], closed: false };
    }
    commitShape();
  }

  function undo() {
    if (!selected) return;
    if (editPath.closed) {
      editPath = { nodes: editPath.nodes, closed: false };
    } else {
      editPath = { nodes: editPath.nodes.slice(0, -1), closed: false };
    }
    commitShape();
  }

  function clearShape() {
    if (!selected) return;
    editPath = { nodes: [], closed: false };
    commitShape();
  }

  function toggleClosed() {
    if (!selected) return;
    if (editPath.closed) {
      editPath = { nodes: editPath.nodes, closed: false };
    } else if (editPath.nodes.length >= 3) {
      editPath = { nodes: editPath.nodes, closed: true };
    }
    commitShape();
  }

  // --- metadata ----------------------------------------------------------
  function setField(key: 'id' | 'displayName' | 'element', value: string) {
    if (!selected) return;
    if (key === 'element') {
      // `element` exists only on sigils; the markup gates this branch to them.
      if (selectedSigil) selectedSigil.element = value;
    } else {
      selected[key] = value;
    }
    markDirty();
  }

  function setSemantic(key: string, rawValue: unknown) {
    if (!selected) return;
    selected.semantic = { ...(selected.semantic ?? {}), [key]: parseValue(rawValue) };
    markDirty();
  }

  function renameSemantic(oldKey: string, rawKey: string) {
    if (!selected) return;
    const next = String(rawKey).trim();
    if (!next || next === oldKey) return;
    const out: SemanticBag = {};
    for (const [k, v] of Object.entries(selected.semantic ?? {})) {
      out[k === oldKey ? next : k] = v;
    }
    selected.semantic = out;
    markDirty();
  }

  function removeSemantic(key: string) {
    if (!selected) return;
    const { [key]: _drop, ...rest } = selected.semantic ?? {};
    selected.semantic = rest;
    markDirty();
  }

  function addSemantic() {
    const key = newKey.trim();
    if (!key) return;
    setSemantic(key, newVal);
    newKey = '';
    newVal = '';
  }

  function addSuggested(key: string) {
    const def = key === 'manifestation' ? 'projectile' : key === 'directionMode' ? 'none' : 0;
    setSemantic(key, def);
  }

  // --- add / remove glyphs ----------------------------------------------
  function uniqueId(base: string): string {
    const ids = new Set(allGlyphs.map((g) => g.id));
    if (!ids.has(base)) return base;
    let i = 2;
    while (ids.has(`${base}-${i}`)) i += 1;
    return `${base}-${i}`;
  }

  function addSigil() {
    const entry: EditorSigil = {
      id: uniqueId('new-sigil'),
      displayName: 'New Sigil',
      element: '',
      nodePattern: [],
      semantic: { force: 0, focus: 0, spread: 0, range: 0, lifetimeBias: 0 },
    };
    sigils.push(entry);
    markDirty();
    select('sigil', sigils.length - 1);
  }

  function addSign() {
    const entry: EditorSign = {
      id: uniqueId('new-sign'),
      displayName: 'New Sign',
      nodePattern: [],
      semantic: { manifestation: 'projectile', directionMode: 'none' },
    };
    signs.push(entry);
    markDirty();
    select('sign', signs.length - 1);
  }

  function remove() {
    if (!selKind || selIndex < 0) return;
    const list = selKind === 'sigil' ? sigils : signs;
    list.splice(selIndex, 1);
    selKind = null;
    selIndex = -1;
    editPath = { nodes: [], closed: false };
    markDirty();
  }

  // --- persistence -------------------------------------------------------
  interface CleanedGlyph {
    id: string;
    displayName: string;
    element?: string;
    nodePattern: number[][];
    semantic: SemanticBag;
  }

  interface DictionaryPayload {
    sigils: CleanedGlyph[];
    signs: CleanedGlyph[];
  }

  function clean(entry: EditorGlyph, kind: GlyphKind): CleanedGlyph {
    const out: CleanedGlyph = {
      id: entry.id,
      displayName: entry.displayName,
      nodePattern: (entry.nodePattern ?? []).map(([c, r]) => [c, r]),
      semantic: { ...(entry.semantic ?? {}) },
    };
    if (kind === 'sigil') out.element = (entry as EditorSigil).element ?? '';
    return out;
  }

  function payload(): DictionaryPayload {
    return {
      sigils: sigils.map((e) => clean(e, 'sigil')),
      signs: signs.map((e) => clean(e, 'sign')),
    };
  }

  async function save() {
    // No dev server on the static deploy, so "Save" downloads the two
    // dictionary files to commit back by hand instead of writing them in place.
    if (!import.meta.env.DEV) {
      const data = payload();
      download('sigils.json', data.sigils);
      download('signs.json', data.signs);
      dirty = false;
      saveState = 'saved';
      return;
    }
    saveState = 'saving';
    try {
      const res = await fetch('/__editor/dictionary', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload()),
      });
      if (!res.ok) {
        const info = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(info.error ?? `HTTP ${res.status}`);
      }
      dirty = false;
      saveState = 'saved';
    } catch (e) {
      saveState = 'error';
      error = `Save failed: ${e instanceof Error ? e.message : e}`;
    }
  }

  function download(name: string, data: unknown) {
    const blob = new Blob([JSON.stringify(data, null, 2) + '\n'], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement('a'), { href: url, download: name });
    a.click();
    URL.revokeObjectURL(url);
  }

  async function copyJson() {
    await navigator.clipboard?.writeText(JSON.stringify(payload(), null, 2));
  }

  // --- derived previews / analysis --------------------------------------
  interface MiniPreview {
    d: string;
    nodes: { x: number; y: number }[];
  }

  function miniPreview(nodePattern: number[][] | undefined): MiniPreview {
    if (!Array.isArray(nodePattern) || nodePattern.length < 2) return { d: '', nodes: [] };
    const pts = nodePattern.map(([c, r]) => ({ x: c, y: r }));
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const p of pts) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
    const w = maxX - minX || 1;
    const h = maxY - minY || 1;
    const PAD = 0.18;
    const span = 1 - 2 * PAD;
    const s = span / Math.max(w, h);
    const ox = PAD + (span - w * s) / 2;
    const oy = PAD + (span - h * s) / 2;
    const fit = pts.map((p) => ({ x: ox + (p.x - minX) * s, y: oy + (p.y - minY) * s }));
    const d = fit.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(3)} ${p.y.toFixed(3)}`).join(' ');
    const seen = new Set<string>();
    const dots: { x: number; y: number }[] = [];
    for (const p of fit) {
      const k = `${p.x.toFixed(2)},${p.y.toFixed(2)}`;
      if (seen.has(k)) continue;
      seen.add(k);
      dots.push(p);
    }
    return { d, nodes: dots };
  }

  const pattern = $derived(selected?.nodePattern ?? []);
  const edgeSet = $derived(edgeSetOf(pattern));
  const analysis = $derived(
    selected && selectedKind
      ? analyzeGlyph(pattern, selectedKind, sigils, signs, selected.id)
      : null,
  );
  const shapeValid = $derived(pattern.length >= 2);

  const idValid = $derived.by(() => {
    if (!selected) return true;
    const id = (selected.id ?? '').trim();
    if (!/^[a-z0-9-]+$/.test(id)) return false;
    return allGlyphs.filter((g) => g.id === id).length === 1;
  });

  const semanticEntries = $derived(Object.entries(selected?.semantic ?? {}));
  const missingSuggested = $derived.by(() => {
    if (!selected || !selectedKind) return [];
    const have = new Set(Object.keys(selected.semantic ?? {}));
    return (SUGGESTED[selectedKind] ?? []).filter((k) => !have.has(k));
  });

  const ok = $derived(shapeValid && idValid && analysis && analysis.issues.length === 0);
</script>

<div class="app">
  <header>
    <div class="title">
      <strong>Glyph Editor</strong>
      <span class="muted">sigils &amp; signs - shapes + semantics</span>
    </div>
    <div class="actions">
      {#if dirty}<span class="badge dirty">unsaved</span>{/if}
      {#if saveState === 'saved' && !dirty}<span class="badge saved">saved</span>{/if}
      <button class="ghost" onclick={() => download('sigils.json', payload().sigils)}>
        ⬇ sigils
      </button>
      <button class="ghost" onclick={() => download('signs.json', payload().signs)}>⬇ signs</button>
      <button class="ghost" onclick={copyJson}>Copy JSON</button>
      <button class="primary" onclick={save} disabled={!dirty || saveState === 'saving'}>
        {saveState === 'saving' ? 'Saving...' : 'Save to game'}
      </button>
    </div>
  </header>

  {#if error}
    <div class="error">{error}</div>
  {/if}

  {#if loading}
    <p class="loading">Loading dictionary...</p>
  {:else}
    <div class="body">
      <!-- LEFT: glyph lists -->
      <nav class="list">
        {#snippet group(title: string, glyphs: GlyphListItem[], kind: GlyphKind)}
          <div class="section">
            <div class="section-head">
              <h3>{title} <span class="muted">({glyphs.length})</span></h3>
              <button class="add" onclick={kind === 'sigil' ? addSigil : addSign}>+ add</button>
            </div>
            {#each glyphs as g, i (i)}
              {@const p = miniPreview(g.nodePattern)}
              <button
                class="item"
                class:active={selKind === kind && selIndex === i}
                onclick={() => select(kind, i)}
              >
                <svg class="thumb" viewBox="0 0 1 1" aria-hidden="true">
                  {#if p.d}
                    <path d={p.d} />
                    {#each p.nodes as n}<circle cx={n.x} cy={n.y} r="0.05" />{/each}
                  {:else}
                    <text x="0.5" y="0.5" text-anchor="middle" dominant-baseline="central">∅</text>
                  {/if}
                </svg>
                <span class="item-text">
                  <span class="item-name">{g.displayName || g.id}</span>
                  <span class="item-sub">
                    {kind === 'sigil' ? g.element || '-' : g.semantic?.manifestation || 'modifier'}
                  </span>
                </span>
              </button>
            {/each}
          </div>
        {/snippet}
        {@render group('Sigils', sigils, 'sigil')}
        {@render group('Signs', signs, 'sign')}
      </nav>

      <!-- CENTER: shape grid -->
      <section class="canvas">
        {#if selected}
          <div class="canvas-wrap">
            <GridEditor
              nodes={editPath.nodes}
              closed={editPath.closed}
              cols={COLS}
              rows={ROWS}
              {onVisit}
            />
          </div>
          <div class="tools">
            <button onclick={undo} disabled={!editPath.nodes.length}>Undo</button>
            <button onclick={toggleClosed} disabled={editPath.nodes.length < 3}>
              {editPath.closed ? 'Open loop' : 'Close loop'}
            </button>
            <button onclick={clearShape} disabled={!editPath.nodes.length}>Clear</button>
            <span class="hint">
              Click dots to place corners in order · drag to draw · click the
              <span class="kbd">start</span> dot to close
            </span>
          </div>
        {:else}
          <div class="empty">Select a glyph on the left, or add a new one, to edit its shape.</div>
        {/if}
      </section>

      <!-- RIGHT: metadata + analysis -->
      <aside class="meta">
        {#if selected}
          <label class="field">
            <span>id</span>
            <input
              class:invalid={!idValid}
              value={selected.id}
              oninput={(e) => setField('id', e.currentTarget.value)}
            />
          </label>
          {#if !idValid}
            <p class="warn">id must be unique and kebab-case ([a-z0-9-]).</p>
          {/if}

          <label class="field">
            <span>display name</span>
            <input
              value={selected.displayName}
              oninput={(e) => setField('displayName', e.currentTarget.value)}
            />
          </label>

          {#if selectedKind === 'sigil'}
            <label class="field">
              <span>element</span>
              <input
                list="elements"
                value={selectedSigil?.element ?? ''}
                oninput={(e) => setField('element', e.currentTarget.value)}
              />
              <datalist id="elements">
                {#each ELEMENTS as el}<option value={el}></option>{/each}
              </datalist>
            </label>
          {/if}

          <div class="sub-head">semantic</div>
          <div class="semantic">
            {#each semanticEntries as [key, value] (key)}
              <div class="sem-row">
                <input
                  class="sem-key"
                  value={key}
                  onchange={(e) => renameSemantic(key, e.currentTarget.value)}
                />
                <input
                  class="sem-val"
                  value={value}
                  onchange={(e) => setSemantic(key, e.currentTarget.value)}
                />
                <button class="x" title="remove" onclick={() => removeSemantic(key)}>×</button>
              </div>
            {/each}
            <div class="sem-row add">
              <input class="sem-key" placeholder="field" bind:value={newKey} />
              <input class="sem-val" placeholder="value" bind:value={newVal} />
              <button class="x add-btn" onclick={addSemantic}>+</button>
            </div>
            {#if missingSuggested.length}
              <div class="suggest">
                {#each missingSuggested as k}
                  <button class="chip" onclick={() => addSuggested(k)}>+ {k}</button>
                {/each}
              </div>
            {/if}
          </div>

          <div class="sub-head">
            shape analysis
            {#if ok}<span class="ok">✓ ok</span>{/if}
          </div>
          <div class="analysis">
            {#if !shapeValid}
              <p class="warn">Draw at least one edge (two connected dots).</p>
            {:else}
              <div class="row"><span class="muted">edges</span><span>{edgeSet.length}</span></div>
              <div class="row">
                <span class="muted">loop</span><span>{editPath.closed ? 'closed' : 'open'}</span>
              </div>
              <div class="row">
                <span class="muted">nearest glyph</span>
                <span>
                  {#if analysis?.nearest}
                    {analysis.nearest.id} · {analysis.nearest.dist} edge{analysis.nearest.dist === 1
                      ? ''
                      : 's'}
                  {:else}
                    (none)
                  {/if}
                </span>
              </div>
              {#if analysis?.issues.length}
                <p class="warn">
                  Recognizer collision:
                  {#each analysis.issues as it, i}
                    {i ? '; ' : ''}<strong>{it.id}</strong> ({it.reason})
                  {/each}. Change the shape so it stays distinct.
                </p>
              {:else}
                <p class="good-note">Distinct - the recognizer can tell it apart from every glyph.</p>
              {/if}
              <div class="sub-head small">stored nodePattern</div>
              <pre class="json">{JSON.stringify(pattern)}</pre>
            {/if}
          </div>

          <div class="danger">
            <button class="delete" onclick={remove}> Delete {selectedKind} </button>
          </div>
        {:else}
          <p class="empty small">No glyph selected.</p>
        {/if}
      </aside>
    </div>
  {/if}
</div>

<style>
  .app {
    display: flex;
    flex-direction: column;
    height: 100%;
    font-size: 13px;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 10px 16px;
    border-bottom: 1px solid #322c4c;
    background: #1b1830;
  }
  .title strong {
    font-size: 15px;
  }
  .muted {
    color: #9a8fc0;
  }
  .title .muted {
    margin-left: 8px;
    font-size: 12px;
  }
  .actions {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  button {
    font: inherit;
    cursor: pointer;
    border-radius: 6px;
    border: 1px solid #4a4368;
    background: #221d36;
    color: #cfc6e6;
    padding: 6px 10px;
  }
  button:disabled {
    opacity: 0.4;
    cursor: default;
  }
  button.primary {
    background: #4a3a82;
    border-color: #6a59b0;
    color: #fff;
    font-weight: 600;
  }
  button.ghost {
    background: transparent;
  }
  .badge {
    font-size: 11px;
    padding: 3px 8px;
    border-radius: 999px;
  }
  .badge.dirty {
    background: #4a3a1a;
    color: #ffb74d;
  }
  .badge.saved {
    background: #1f3a26;
    color: #6ee787;
  }
  .error {
    margin: 8px 16px 0;
    padding: 8px 12px;
    border: 1px solid #6a2a3a;
    border-radius: 6px;
    background: #2a1622;
    color: #ff9aa9;
  }
  .loading {
    padding: 24px;
    color: #9a8fc0;
  }
  .body {
    flex: 1;
    display: grid;
    grid-template-columns: 250px 1fr 320px;
    min-height: 0;
  }

  /* LEFT list */
  .list {
    overflow: auto;
    border-right: 1px solid #322c4c;
    padding: 8px;
  }
  .section {
    margin-bottom: 14px;
  }
  .section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 4px 6px;
  }
  h3 {
    margin: 0;
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: #9a8fc0;
  }
  .add {
    padding: 2px 8px;
    font-size: 11px;
  }
  .item {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    text-align: left;
    padding: 6px;
    margin-bottom: 4px;
    border: 1px solid transparent;
    background: transparent;
  }
  .item:hover {
    background: #221d36;
  }
  .item.active {
    border-color: #6a59b0;
    background: #2a2444;
  }
  .thumb {
    width: 34px;
    height: 34px;
    flex: none;
    border: 1px solid #322c4c;
    border-radius: 6px;
    background: #151227;
  }
  .thumb path {
    fill: none;
    stroke: #ffb74d;
    stroke-width: 0.05;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .thumb circle {
    fill: #ffb74d;
  }
  .thumb text {
    fill: #4a4368;
    font-size: 0.4px;
  }
  .item-text {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .item-name {
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .item-sub {
    font-size: 11px;
    color: #9a8fc0;
  }

  /* CENTER canvas */
  .canvas {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 16px;
    min-height: 0;
  }
  .canvas-wrap {
    width: min(100%, 62vh);
    aspect-ratio: 1;
    background: #151227;
    border: 1px solid #322c4c;
    border-radius: 10px;
  }
  .tools {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 12px;
  }
  .hint {
    color: #9a8fc0;
    font-size: 12px;
  }
  .kbd {
    color: #6ee787;
  }
  .empty {
    color: #9a8fc0;
    text-align: center;
    max-width: 320px;
  }
  .empty.small {
    font-size: 12px;
  }

  /* RIGHT meta */
  .meta {
    overflow: auto;
    border-left: 1px solid #322c4c;
    padding: 14px;
  }
  .field {
    display: block;
    margin-bottom: 10px;
  }
  .field span {
    display: block;
    font-size: 11px;
    color: #9a8fc0;
    margin-bottom: 3px;
  }
  input {
    width: 100%;
    font: inherit;
    padding: 6px 8px;
    border-radius: 6px;
    border: 1px solid #4a4368;
    background: #151227;
    color: #cfc6e6;
  }
  input.invalid {
    border-color: #b04a5a;
  }
  .warn {
    margin: 4px 0 10px;
    font-size: 11px;
    color: #ff9aa9;
  }
  .good-note {
    margin: 6px 0 4px;
    font-size: 11px;
    color: #6ee787;
  }
  .sub-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin: 14px 0 8px;
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: #9a8fc0;
    border-top: 1px solid #2a2440;
    padding-top: 10px;
  }
  .sub-head.small {
    text-transform: none;
    letter-spacing: 0;
    border-top: none;
    margin: 10px 0 4px;
    padding-top: 0;
  }
  .ok {
    color: #6ee787;
  }
  .sem-row {
    display: grid;
    grid-template-columns: 1fr 1fr auto;
    gap: 6px;
    margin-bottom: 6px;
  }
  .sem-row input {
    padding: 5px 7px;
  }
  .sem-key {
    color: #9a8fc0;
  }
  .x {
    padding: 0 10px;
    line-height: 1;
  }
  .suggest {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 4px;
  }
  .chip {
    font-size: 11px;
    padding: 3px 8px;
    color: #9a8fc0;
  }
  .analysis .row {
    display: flex;
    justify-content: space-between;
    padding: 3px 0;
  }
  .json {
    margin: 4px 0 0;
    padding: 8px;
    border-radius: 6px;
    background: #151227;
    border: 1px solid #2a2440;
    color: #b9aee0;
    font-size: 11px;
    white-space: pre-wrap;
    word-break: break-all;
  }
  .danger {
    margin-top: 18px;
    border-top: 1px solid #2a2440;
    padding-top: 12px;
  }
  .delete {
    border-color: #6a2a3a;
    color: #ff9aa9;
    background: #2a1622;
  }
</style>
