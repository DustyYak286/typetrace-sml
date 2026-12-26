/**
 * The engine's types for small programs, against what SML/NJ says (recorded in
 * programs.ts), and the shape every derivation must have.
 */
import { describe, expect, it } from 'vitest';
import { check } from '../../src/index.js';
import type { DecTrace } from '../../src/contracts/trace.js';
import { errorCount, pipelineAvailable, typesOf } from './helpers.js';
import { PROGRAMS } from './programs.js';

/** Lines are numbered 1..n, cite only earlier lines, and a clash ends the derivation. */
function checkTraceShape(t: DecTrace): void {
  t.lines.forEach((l, i) => {
    expect(l.index).toBe(i + 1);
    for (const f of l.from) {
      expect(f).toBeGreaterThanOrEqual(1);
      expect(f).toBeLessThan(l.index);
    }
    if (l.fact.kind === 'clash') expect(i).toBe(t.lines.length - 1);
  });
}

describe.runIf(pipelineAvailable())('types agree with SML/NJ', () => {
  for (const p of PROGRAMS) {
    it(p.src.replace(/\n/g, ' / '), () => {
      const r = check(`${p.src}\n`);
      expect(typesOf(r)).toEqual(p.types);
      expect(errorCount(r) === 0).toBe(p.ok);
      for (const t of r.traces) checkTraceShape(t);
    });
  }
});
