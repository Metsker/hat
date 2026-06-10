// Engine-agnostic drawing core, ported from ytnrvdf/wha-spell-simulator.
// Nothing here imports PixiJS or Svelte - it runs unchanged under `node --test`.
//
// Pipeline:  strokes -> classifyDrawing() -> { glyphAST, ring, ... }
//                    -> compileSpell({ glyphAST, config }) -> SpellIR
//
// See ./README.md for the module map and the port notes.

// Node-graph (pattern-lock) front-end - the current recognizer.
export { classifyPattern } from './parser/patternClassifier.js';
export { matchShape } from './parser/patternRecognizer.js';
export { normalizedEdgeSet, corners } from './parser/shapeNormalizer.js';
export { snapTrace, snapToGrid, nodePosition, gridBounds } from './grid/lattice.js';

// Compiler + dictionary + config (unchanged across the pivot).
export { compileSpell } from './compiler/spellBuilder.js';
export { loadDictionary } from './dictionary/dictionaryLoader.js';
export { CONFIG } from './config.js';

// Core domain types - the data shapes flowing through the pipeline. Type-only
// re-exports (verbatimModuleSyntax requires `export type` for these).
export type { Config } from './config.js';
export type {
  Dictionary,
  Element,
  GlyphAST,
  GridNode,
  Manifestation,
  Point,
  SigilEntry,
  SignEntry,
  SpellDirection,
  SpellIR,
  Trace
} from './types.js';
