<script lang="ts">
  // Player-facing recognition feedback. Translates the live GlyphAST + SpellIR
  // (emitted by Brush after each stroke) into plain language: is there a ring?
  // is the sigil recognized? is it ready to cast? and if not, why - including a
  // "looks like X (55%)" best-guess hint so the player knows how close they are.
  import type { GlyphAST } from '../draw/index.js';
  import type { SpellResult } from '../game/types.js';

  // The compiler stamps unknowns as { candidateId, radiusNorm } today; the
  // best-guess hint is read defensively for a future richer unknown shape.
  type BestGuess = { id: string; confidence: number };
  type UnknownGuess = GlyphAST['unknowns'][number] & { bestGuess?: BestGuess };

  // What derive() returns: the banner's tone + the two lines of copy.
  type Feedback = { tone: 'idle' | 'good' | 'warn' | 'cast'; title: string; detail: string };

  interface Props {
    spell?: SpellResult | null;
    // Drop the banner below the top-centre wave status (waves mode) so the two
    // don't stack on the same spot.
    offset?: boolean;
    // Waves: a sealed spell stands as ink until SPACE arms it, so the banner says
    // "press SPACE" rather than implying it has already fired.
    armable?: boolean;
  }

  let { spell = null, offset = false, armable = false }: Props = $props();

  let flash = $state<{ element: string } | null>(null); // shown briefly on a successful cast
  let flashTimer: ReturnType<typeof setTimeout> | undefined;

  $effect(() => {
    // Re-runs on every spell change; only (re)arm the flash on a fresh cast.
    // Deliberately no cleanup return: a later non-cast update must NOT cancel
    // the pending "flash off", or the banner would stay stuck on the cast.
    if (spell?.cast) {
      flash = { element: spell.ir?.element ?? 'spell' };
      clearTimeout(flashTimer);
      flashTimer = setTimeout(() => (flash = null), 1300);
    }
  });

  $effect(() => () => clearTimeout(flashTimer)); // clear the timer on unmount

  function pretty(s: string | null | undefined): string {
    if (!s) return '';
    return String(s)
      .split('-')
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
  }
  const pct = (x: number | undefined): string => `${Math.round((x ?? 0) * 100)}%`;

  function bestGuess(ast: GlyphAST | null | undefined): BestGuess | null {
    const unknowns = (ast?.unknowns ?? []) as UnknownGuess[];
    const guesses = unknowns.map((u) => u.bestGuess).filter((g): g is BestGuess => Boolean(g));
    if (!guesses.length) return null;
    return guesses.reduce((a, b) => (b.confidence > a.confidence ? b : a));
  }

  function derive(spell: SpellResult | null): Feedback {
    // ast and ir are coupled at the source (Brush emits both or neither), so
    // requiring ir here narrows it without changing the runtime branch taken.
    if (!spell || !spell.ast || !spell.ir) {
      return { tone: 'idle', title: 'Draw a spell', detail: 'Draw a sigil (and signs), then wrap them to cast.' };
    }
    const { ast, ir } = spell;
    const ring = ast.ring;

    if (!ring || !ring.found) {
      return { tone: 'idle', title: 'Not sealed', detail: 'Wrap your sigil and signs in any closed shape to cast.' };
    }
    // A valid spell means the sigil was recognized. `prepared` = the ring is
    // still open (close it to cast); otherwise it is sealed - already firing in
    // the transient modes, or standing as a trap awaiting SPACE in waves. Either
    // way recognition succeeded, so never fall through to the "unclear" warnings.
    if (ir.valid) {
      if (ir.prepared) {
        return {
          tone: 'good',
          title: `${pretty(ir.element)} prepared`,
          detail: `Close the ring to cast - ${pct(ir.elementConfidence)} confident.`,
        };
      }
      return {
        tone: 'good',
        title: `${pretty(ir.element)} sealed`,
        detail: armable
          ? `${pct(ir.elementConfidence)} confident - press SPACE to arm.`
          : `Sealed and casting - ${pct(ir.elementConfidence)} confident.`,
      };
    }
    // Wrapped but the spell is not valid - explain why.
    const ringPart = 'Wrapped';
    if ((ast.warnings ?? []).includes('shapes-overlap')) {
      return { tone: 'warn', title: 'Shapes overlap', detail: 'Keep the sigil, signs, and wrap from touching.' };
    }
    if (ir.status === 'Multiple rings detected') {
      return { tone: 'warn', title: 'Too many wraps', detail: 'Use a single wrap.' };
    }
    if (ir.status === 'Multiple sigils detected') {
      return { tone: 'warn', title: 'Too many sigils', detail: 'Keep just one sigil inside the wrap.' };
    }
    if (ast.primarySigil) {
      return {
        tone: 'warn',
        title: `${pretty(ast.primarySigil.element ?? ast.primarySigil.id)}?`,
        detail: `${ringPart}, but the sigil is unclear (${pct(ast.primarySigil.confidence)}). Draw it cleaner.`,
      };
    }
    const guess = bestGuess(ast);
    if (guess) {
      return {
        tone: 'warn',
        title: `Looks like ${pretty(guess.id)}?`,
        detail: `${ringPart}. Too rough to cast (${pct(guess.confidence)}). Draw it cleaner.`,
      };
    }
    return { tone: 'warn', title: 'No sigil recognized', detail: `${ringPart}. Draw a known sigil inside the wrap.` };
  }

  const fb: Feedback = $derived(
    flash
      ? { tone: 'cast', title: `Cast: ${pretty(flash.element)}!`, detail: 'The seal unleashes a barrage - one bolt per wrap node.' }
      : derive(spell),
  );
</script>

<div class="banner {fb.tone}" class:offset role="status" aria-live="polite">
  <div class="title">{fb.title}</div>
  <div class="detail">{fb.detail}</div>
</div>

<style>
  .banner {
    position: absolute;
    top: 18px;
    left: 50%;
    transform: translateX(-50%);
    min-width: 240px;
    max-width: 70vw;
    padding: 10px 18px;
    border-radius: 10px;
    border: 1px solid;
    text-align: center;
    pointer-events: none;
    user-select: none;
    font-family: system-ui, sans-serif;
    background: #1b1830ee;
    transition: border-color 120ms, background 120ms;
  }
  /* In waves mode the wave status owns the top-centre slot; sit below it. */
  .banner.offset {
    top: 82px;
  }
  .title {
    font-size: 15px;
    font-weight: 700;
    letter-spacing: 0.01em;
  }
  .detail {
    margin-top: 2px;
    font-size: 12px;
    opacity: 0.85;
  }
  .idle {
    border-color: #4a4368;
    color: #b8b0d0;
  }
  .good {
    border-color: #6f8fff;
    color: #cdd7ff;
    box-shadow: 0 0 16px #4a5bdf55;
  }
  .warn {
    border-color: #d9a441;
    color: #f2d9a6;
  }
  .cast {
    border-color: #5fd38a;
    color: #d6ffe6;
    background: #1c3326f2;
    box-shadow: 0 0 22px #4fcf8a66;
  }
</style>
