import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parse } from '../../packages/engine/src/parse/index.js';
import { splitTopLevel } from '../oracle/chunk.js';
import { runSmlnj, smlnjAvailable } from '../oracle/smlnj.js';
import { outcome, runPrograms } from './batch.js';
import { generateProgram, programArbitrary } from './generate.js';
import { printProgram, type Program } from './ir.js';
import { shrinkProgram } from './shrink.js';

describe('random program generator', () => {
  it('gives the same program for the same seed', () => {
    expect(printProgram(generateProgram(42, 'p_'))).toBe(printProgram(generateProgram(42, 'p_')));
    expect(printProgram(generateProgram(42, 'p_'))).not.toBe(
      printProgram(generateProgram(43, 'p_')),
    );
  });

  it('prints one declaration per line, each a chunk ending with ;', () => {
    fc.assert(
      fc.property(programArbitrary(), (p) => {
        const src = printProgram(p);
        const lines = src.trimEnd().split('\n');
        expect(lines).toHaveLength(p.decs.length);
        expect(lines.every((l) => l.endsWith(';'))).toBe(true);
        expect(splitTopLevel(src)).toHaveLength(p.decs.length);
      }),
      { numRuns: 200 },
    );
  });

  it('starts every top-level name with the program prefix', () => {
    fc.assert(
      fc.property(programArbitrary(), (p) => {
        for (const d of p.decs) {
          const name = d.k === 'fun' ? d.name : d.pat.k === 'var' ? d.pat.name : '';
          expect(name.startsWith(p.prefix)).toBe(true);
        }
      }),
      { numRuns: 200 },
    );
  });

  it('writes programs the parser accepts', () => {
    fc.assert(
      fc.property(programArbitrary(), (p) => {
        const src = printProgram(p);
        expect(parse(src).diagnostics.map((d) => d.message)).toEqual([]);
      }),
      { numRuns: 300 },
    );
  });

  it('places a deliberate error only in ill mode', () => {
    for (let seed = 1; seed <= 50; seed++) {
      expect(generateProgram(seed, 'w_', { mode: 'well' }).mutated).toBe(false);
      expect(generateProgram(seed, 'i_', { mode: 'ill' }).mutated).toBe(true);
    }
  });
});

describe('shrinking', () => {
  const hasOops = (p: Program) => printProgram(p).includes('"oops"');

  it('keeps the property and makes the program smaller', () => {
    let tried = 0;
    for (let seed = 1; tried < 5 && seed < 500; seed++) {
      const p = generateProgram(seed, 's_', { mode: 'ill' });
      if (!hasOops(p)) continue;
      tried++;
      const { program } = shrinkProgram(p, hasOops, 1000);
      expect(hasOops(program)).toBe(true);
      expect(printProgram(program).length).toBeLessThan(printProgram(p).length);
      expect(program.decs).toHaveLength(1);
    }
    expect(tried).toBe(5);
  });

  it('respects its budget', () => {
    const p = generateProgram(7, 's_', { mode: 'well', decs: [6, 6] });
    let calls = 0;
    const { tries } = shrinkProgram(
      p,
      () => {
        calls++;
        return true;
      },
      10,
    );
    expect(calls).toBe(10);
    expect(tries).toBe(10);
  });
});

describe.runIf(smlnjAvailable())('generated programs in SML/NJ', () => {
  const well = Array.from({ length: 60 }, (_, i) =>
    generateProgram(1000 + i, `w${i}_`, { mode: 'well' }),
  );
  const ill = Array.from({ length: 60 }, (_, i) =>
    generateProgram(2000 + i, `i${i}_`, { mode: 'ill' }),
  );
  const runs = smlnjAvailable() ? runPrograms([...well, ...ill], 50) : [];

  it('accepts every program meant to be well typed', () => {
    const rejected = runs
      .filter((r) => !r.program.mutated && outcome(r.oracle) !== 'accepted')
      .map((r) => r.source);
    expect(rejected).toEqual([]);
  });

  it('rejects at least 90% of the programs meant to be ill typed', () => {
    const rejected = runs.filter((r) => r.program.mutated && outcome(r.oracle) === 'rejected');
    expect(rejected.length).toBeGreaterThanOrEqual(54);
  });

  it('gives each program in a batch what it gives the program alone', () => {
    for (const r of [...runs.slice(0, 4), ...runs.slice(60, 64)])
      expect(r.oracle).toEqual(runSmlnj(r.source));
  });
});
