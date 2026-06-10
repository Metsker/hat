<script lang="ts">
  // Dev hub, split into two sections: Gamemodes (the game launched at
  // /index.html?mode=<id>) and Editors (the authoring tools, each its own Vite
  // HTML entry). The gamemodes come straight from the shared catalogue, so a
  // new mode shows up here automatically; add an editor by appending one entry.
  import { GAMEMODES } from '../lib/game/modes.js';

  // A card in either section: a title, a target href, and accent/glyph/desc.
  interface Route {
    title: string;
    href: string;
    accent: string;
    glyph: string;
    desc: string;
  }

  // Base-relative so the cards link correctly under the Pages project subpath
  // (BASE_URL is '/hat/' in the deployed build, '/' in dev; always ends in '/').
  const base = import.meta.env.BASE_URL;

  const gamemodes: Route[] = GAMEMODES.map((m) => ({
    title: m.title,
    href: `${base}index.html?mode=${m.id}`,
    accent: m.accent,
    glyph: m.glyph,
    desc: m.desc,
  }));

  const editors: Route[] = [
    {
      title: 'Map Editor',
      href: `${base}map-editor.html`,
      accent: '#4a9d7f',
      glyph: '▦',
      desc: 'Author tile levels - paint floor, wall and void, drop decor, place the spawn.',
    },
    {
      title: 'Spell Editor',
      href: `${base}editor.html`,
      accent: '#8a6ad0',
      glyph: '◈',
      desc: 'Author the casting dictionary - sigil and sign node-graph shapes and their deltas.',
    },
  ];
</script>

{#snippet cards(routes: Route[])}
  <ul class="grid">
    {#each routes as route}
      <li>
        <a class="card" href={route.href} style="--accent: {route.accent}">
          <span class="glyph" aria-hidden="true">{route.glyph}</span>
          <span class="title">{route.title}</span>
          <span class="desc">{route.desc}</span>
        </a>
      </li>
    {/each}
  </ul>
{/snippet}

<main>
  <header>
    <h1>Eyebrush</h1>
    <p class="subtitle">Dev Dashboard</p>
  </header>

  <section>
    <h2>Gamemodes</h2>
    {@render cards(gamemodes)}
  </section>

  <section>
    <h2>Editors</h2>
    {@render cards(editors)}
  </section>

  <footer>
    Dev hub. In the deployed build the editors open read-only - they load the
    bundled data and "Save" downloads JSON to commit by hand. Run
    <code>npm run dev</code> to edit the source files in place.
  </footer>
</main>

<style>
  main {
    max-width: 960px;
    margin: 0 auto;
    padding: 64px 24px 48px;
  }

  header {
    margin-bottom: 40px;
  }

  h1 {
    margin: 0;
    font-size: 44px;
    font-weight: 700;
    letter-spacing: 0.04em;
    color: #f0eaff;
  }

  .subtitle {
    margin: 6px 0 0;
    font-size: 15px;
    letter-spacing: 0.18em;
    text-transform: uppercase;
    color: #6f6688;
  }

  section {
    margin-bottom: 36px;
  }

  h2 {
    margin: 0 0 16px;
    padding-bottom: 8px;
    border-bottom: 1px solid #2a2438;
    font-size: 14px;
    font-weight: 600;
    letter-spacing: 0.16em;
    text-transform: uppercase;
    color: #8a7fb0;
  }

  .grid {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
    gap: 18px;
  }

  .card {
    position: relative;
    display: flex;
    flex-direction: column;
    height: 100%;
    padding: 22px;
    border: 1px solid #2a2438;
    border-left: 3px solid var(--accent);
    border-radius: 10px;
    background: #1c1828;
    color: inherit;
    text-decoration: none;
    transition:
      transform 0.12s ease,
      border-color 0.12s ease,
      background 0.12s ease;
  }

  .card:hover {
    transform: translateY(-3px);
    background: #221d31;
    border-color: var(--accent);
  }

  .card:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  .glyph {
    font-size: 26px;
    line-height: 1;
    color: var(--accent);
  }

  .title {
    margin-top: 14px;
    font-size: 20px;
    font-weight: 600;
    color: #f0eaff;
  }

  .desc {
    margin-top: 8px;
    font-size: 13.5px;
    line-height: 1.5;
    color: #9a90b4;
  }

  footer {
    margin-top: 40px;
    font-size: 12px;
    color: #5b5374;
  }
</style>
