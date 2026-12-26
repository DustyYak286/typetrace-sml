/**
 * C1: the explainer must reproduce the shout-error reference diagnostic from
 * the fixture's constraints, solver log and clashes. Blame and fixes are
 * re-checked with SML/NJ here (the engine's own checker is not needed).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as shout from '../../packages/engine/fixtures/shout-error.js';
import { explainClashes } from '../../packages/engine/src/explain/index.js';
import { smlnjAvailable } from '../../tools/oracle/smlnj.js';
import { inputOf } from './helpers.js';
import { smlnjRecheck } from './smlnj-recheck.js';

const snapshot = JSON.parse(
  readFileSync(join(__dirname, '../corpus/public/errors/arg-mismatch.smlnj.json'), 'utf8'),
) as { messages: { text: string }[] };

describe('shout-error fixture', () => {
  const want = shout.result.diagnostics[0]!;

  it('reproduces the headline, evidence, SML/NJ message and trace link', () => {
    const [d] = explainClashes(inputOf(shout.source, shout.result), { recheck: null });
    expect(d).toBeDefined();
    expect(d!.code).toBe(want.code);
    expect(d!.span).toEqual(want.span);
    expect(d!.message).toBe(want.message);
    expect(d!.detail).toBe(want.detail);
    expect(d!.conflict).toEqual(want.conflict);
    expect(d!.traceRef).toEqual(want.traceRef);
    // The fixture's SML/NJ message was written in 110.79's wording; the oracle of record is
    // 110.99.3, so the message is checked against its snapshot of the same program.
    expect(d!.smlnjMessage).toBe(snapshot.messages[0]!.text);
  });

  it.runIf(smlnjAvailable())('reproduces the suspects and verified fixes', () => {
    const [d] = explainClashes(inputOf(shout.source, shout.result), { recheck: smlnjRecheck() });
    // The argument comes first, exactly as in the reference.
    const [first, second] = d!.suspects;
    const [want1, want2] = want.suspects;
    expect([first!.node, first!.span, first!.rationale]).toEqual([
      want1!.node,
      want1!.span,
      want1!.rationale,
    ]);
    // The second is the definition's body, or the precise place in it (x, which a verified fix
    // converts with Int.toString); the reference names the whole body.
    expect(second!.span.start).toBeGreaterThanOrEqual(want2!.span.start);
    expect(second!.span.end).toBeLessThanOrEqual(want2!.span.end);
    expect(second!.rationale).toMatch(
      /^If shout was meant to take an int, .* is what makes it take a string\.$/,
    );
    // Scores are a model output: same order, close to the reference.
    expect(Math.abs(first!.score - want1!.score)).toBeLessThan(0.15);
    expect(first!.score).toBeGreaterThan(second!.score);
    expect(d!.fixes).toEqual(want.fixes);
  });
});
