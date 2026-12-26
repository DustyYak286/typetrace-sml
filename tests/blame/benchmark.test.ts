/**
 * The blame benchmark as a ratchet, with the engine's own checker (fast:
 * about a second for all cases). The floors are the plan's targets (top-1 at
 * least 80%, top-3 at least 95%) raised to just under today's results, so a
 * change that makes blame worse fails here. Raise them when results improve.
 */
import { describe, expect, it } from 'vitest';
import { engineAvailable, runBenchmark } from './benchmark.js';
import { HELDOUT_DIR, loadCases } from './cases.js';

describe.runIf(engineAvailable())('blame benchmark (engine mode)', () => {
  it('benchmark cases: top-1 >= 90%, top-3 >= 98%, intended fix >= 83%, every error classified', () => {
    const s = runBenchmark(loadCases(), 'engine');
    expect(s.cases).toBeGreaterThanOrEqual(100);
    expect(s.top1).toBeGreaterThanOrEqual(90);
    expect(s.top3).toBeGreaterThanOrEqual(98);
    expect(s.intendedFix).toBeGreaterThanOrEqual(83);
    expect(s.other).toBe(0);
  });

  it('held-out cases: top-1 >= 94%, top-3 >= 97%, intended fix >= 80%', () => {
    const s = runBenchmark(loadCases(HELDOUT_DIR), 'engine');
    expect(s.cases).toBeGreaterThanOrEqual(30);
    expect(s.top1).toBeGreaterThanOrEqual(94);
    expect(s.top3).toBeGreaterThanOrEqual(97);
    expect(s.intendedFix).toBeGreaterThanOrEqual(80);
    expect(s.other).toBe(0);
  });
});
