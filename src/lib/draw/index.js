// Engine-agnostic drawing core, ported from ytnrvdf/wha-spell-simulator.
// Nothing here imports PixiJS or Svelte - it runs unchanged under `node --test`.
//
// Pipeline:  strokes -> classifyDrawing() -> { glyphAST, ring, ... }
//                    -> compileSpell({ glyphAST, config }) -> SpellIR
//
// See ./README.md for the module map and the port notes.

export { classifyDrawing } from './parser/drawingClassifier.js';
export { detectRing } from './parser/ringDetector.js';
export { recognizeCandidates } from './parser/symbolRecognizer.js';
export { compileSpell } from './compiler/spellBuilder.js';
export { loadDictionary } from './dictionary/dictionaryLoader.js';
export { createStrokeStore } from './input/strokeStore.js';
export { CONFIG } from './config.js';
