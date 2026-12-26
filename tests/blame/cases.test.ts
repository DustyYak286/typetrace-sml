/**
 * The blame benchmark's cases are themselves checked: each header names a
 * bug that exists in the code, every program parses, SML/NJ rejects it, and
 * SML/NJ accepts it once the intended fix is applied.
 */
import { describe, expect, it } from 'vitest';
import { parse } from '../../packages/engine/src/index.js';
import { smlnjAvailable } from '../../tools/oracle/smlnj.js';
import { HELDOUT_DIR, loadCases } from './cases.js';
import { smlnjMessages } from './smlnj-recheck.js';

const sets = { benchmark: loadCases(), heldout: loadCases(HELDOUT_DIR) };

describe.each(Object.entries(sets))('%s cases', (_set, cases) => {
  it('has headers that name code in the program', () => {
    expect(cases.length).toBeGreaterThan(0);
    for (const c of cases) {
      expect(c.source.slice(c.bug.start, c.bug.end), c.name).toBe(c.bugText);
      expect(c.fix, c.name).not.toBe(c.bugText);
    }
  });

  it('parse without syntax errors', () => {
    for (const c of cases) {
      const r = parse(c.source, `${c.name}.sml`);
      expect(
        r.diagnostics.filter((d) => d.severity === 'error'),
        c.name,
      ).toEqual([]);
    }
  });

  it.runIf(smlnjAvailable())(
    'fail in SML/NJ, and type check once the intended fix is applied',
    () => {
      const before = smlnjMessages(cases.map((c) => c.source));
      const after = smlnjMessages(cases.map((c) => c.fixedSource));
      cases.forEach((c, i) => {
        expect(
          before[i]!.filter((m) => m.severity === 'error').length,
          `${c.name} should fail`,
        ).toBeGreaterThan(0);
        expect(
          after[i]!.filter((m) => m.severity === 'error').map((m) => m.text),
          `${c.name} fixed`,
        ).toEqual([]);
      });
    },
    120_000,
  );
});
