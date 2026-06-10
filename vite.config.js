import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

// Dev-only API for the glyph editor (editor.html). It reads and writes the
// dictionary JSON the game ships with, so the editor edits the real source of
// truth instead of a copy. `apply: 'serve'` keeps it strictly in the dev
// server - it is never part of the production game build.
function dictionaryEditorApi() {
  const dir = fileURLToPath(new URL('./src/lib/draw/dictionary/', import.meta.url));
  const files = { sigils: 'sigils.json', signs: 'signs.json' };

  const readBody = (req) =>
    new Promise((resolve, reject) => {
      let raw = '';
      req.on('data', (chunk) => (raw += chunk));
      req.on('end', () => resolve(raw));
      req.on('error', reject);
    });

  const sendJson = (res, status, body) => {
    res.statusCode = status;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(body));
  };

  // Pretty-print the dictionary the way it is hand-authored: 2-space indent, but
  // each `nodePattern` stays on one line (`[[0, 1], [1, 1], ...]`) instead of
  // exploding every coordinate onto its own row. Keeps editor saves to a minimal
  // diff against the existing files.
  const serialize = (list) => {
    const MARK = '__NODEPATTERN__';
    const inline = [];
    const staged = list.map((entry) => {
      if (!Array.isArray(entry.nodePattern)) return entry;
      inline.push(`[${entry.nodePattern.map(([c, r]) => `[${c}, ${r}]`).join(', ')}]`);
      return { ...entry, nodePattern: `${MARK}${inline.length - 1}` };
    });
    const json = JSON.stringify(staged, null, 2).replace(
      new RegExp(`"${MARK}(\\d+)"`, 'g'),
      (_, i) => inline[Number(i)],
    );
    return json + '\n';
  };

  return {
    name: 'dictionary-editor-api',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__editor/dictionary', async (req, res) => {
        try {
          if (req.method === 'GET') {
            const [sigils, signs] = await Promise.all(
              [files.sigils, files.signs].map((f) => readFile(dir + f, 'utf8')),
            );
            sendJson(res, 200, { sigils: JSON.parse(sigils), signs: JSON.parse(signs) });
            return;
          }
          if (req.method === 'POST') {
            const { sigils, signs } = JSON.parse(await readBody(req));
            if (!Array.isArray(sigils) || !Array.isArray(signs)) {
              throw new Error('Body must be { sigils: [], signs: [] }');
            }
            await Promise.all([
              writeFile(dir + files.sigils, serialize(sigils)),
              writeFile(dir + files.signs, serialize(signs)),
            ]);
            sendJson(res, 200, { ok: true });
            return;
          }
          sendJson(res, 405, { error: `Method ${req.method} not allowed` });
        } catch (err) {
          sendJson(res, 500, { error: String(err?.message ?? err) });
        }
      });
    },
  };
}

// Dev-only API for the map editor (map-editor.html) - same idea as the
// dictionary endpoint: it edits the level JSON the game ships with, in place.
function levelEditorApi() {
  const file = fileURLToPath(new URL('./src/lib/game/levels/arena.json', import.meta.url));

  const readBody = (req) =>
    new Promise((resolve, reject) => {
      let raw = '';
      req.on('data', (chunk) => (raw += chunk));
      req.on('end', () => resolve(raw));
      req.on('error', reject);
    });

  const sendJson = (res, status, body) => {
    res.statusCode = status;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(body));
  };

  return {
    name: 'level-editor-api',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__editor/level', async (req, res) => {
        try {
          if (req.method === 'GET') {
            sendJson(res, 200, JSON.parse(await readFile(file, 'utf8')));
            return;
          }
          if (req.method === 'POST') {
            const level = JSON.parse(await readBody(req));
            if (!Array.isArray(level.rows) || !level.width || !level.height) {
              throw new Error('Body must be a level ({ width, height, rows, ... })');
            }
            await writeFile(file, JSON.stringify(level, null, 2) + '\n');
            sendJson(res, 200, { ok: true });
            return;
          }
          sendJson(res, 405, { error: `Method ${req.method} not allowed` });
        } catch (err) {
          sendJson(res, 500, { error: String(err?.message ?? err) });
        }
      });
    },
  };
}

// The pixel-art packs live in ../hat/assets (the raw source of truth). Runtime
// art the game loads by URL is copied into ./public/assets as the game grows;
// the running skeleton draws placeholders with Graphics so it needs no art.
export default defineConfig(({ command, isPreview }) => ({
  // GitHub Pages serves this repo as a project page under /hat/, so the built
  // site needs that base for every asset and page URL to resolve. `vite
  // preview` previews that same build, so it uses /hat/ too; only the dev
  // server stays at root ('/') - the local workflow and the dev-only editor
  // APIs above are unaffected. `import.meta.env.BASE_URL` tracks this value.
  base: command === 'build' || isPreview ? '/hat/' : '/',
  plugins: [svelte(), dictionaryEditorApi(), levelEditorApi()],
  server: {
    port: 5173,
    host: true,
  },
  build: {
    // PixiJS v8 ships top-level await; Vite's default build target rejects it.
    // esnext lets esbuild emit TLA in the production bundle.
    target: 'esnext',
    rollupOptions: {
      // Every dashboard page is its own HTML entry, so all four ship to Pages -
      // not just index.html (Vite's lone default input).
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        dashboard: fileURLToPath(new URL('./dashboard.html', import.meta.url)),
        editor: fileURLToPath(new URL('./editor.html', import.meta.url)),
        mapEditor: fileURLToPath(new URL('./map-editor.html', import.meta.url)),
      },
    },
  },
}));
