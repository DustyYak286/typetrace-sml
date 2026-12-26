import { describe, expect, it } from 'vitest';
import { check } from '../../src/index.js';
import { Solver } from '../../src/infer/solver.js';
import { arrow, type Type } from '../../src/contracts/types.js';
import { intType } from '../../src/types/builtins.js';

describe('shared types and long programs', () => {
  it('resolves a shared type without expanding its tree or caching stale substitutions', () => {
    const solver = new Solver();
    const variable = solver.fresh(1);
    let shared: Type = variable;
    for (let i = 0; i < 32; i++) shared = arrow(shared, shared);
    const first = solver.resolve(shared);
    expect(first.tag).toBe('arrow');
    if (first.tag === 'arrow') expect(first.from).toBe(first.to);
    expect(solver.unify(variable, intType, 0).ok).toBe(true);
    let resolved = solver.resolve(shared);
    while (resolved.tag === 'arrow') {
      expect(resolved.from).toBe(resolved.to);
      resolved = resolved.to;
    }
    expect(resolved).toEqual(intType);
  });

  it('checks a chain with exponentially shared intermediate types', () => {
    const source = `fun identity x = x; fun through y = ${'identity '.repeat(32)}y;`;
    const start = performance.now();
    const result = check(source, { trace: false });
    expect(result.diagnostics).toEqual([]);
    expect(result.bindings.map((b) => b.printed)).toEqual(["'a -> 'a", "'a -> 'a"]);
    expect(performance.now() - start).toBeLessThan(10_000);
  }, 15_000);

  it('indexes earlier equality aliases once for a long program', () => {
    const source = [
      'val eq = op =;',
      ...Array.from({ length: 600 }, (_, i) => `fun compare${i} x = eq (x, x);`),
    ].join('\n');
    const start = performance.now();
    const result = check(source, { trace: false });
    expect(result.bindings).toHaveLength(601);
    expect(result.diagnostics).toHaveLength(601);
    expect(result.diagnostics.every((d) => d.code === 'POLY_EQUAL')).toBe(true);
    expect(performance.now() - start).toBeLessThan(10_000);
  }, 15_000);
});

it('reports a declaration too long for the stack, and checks the ones around it', () => {
  for (const long of ['1 + '.repeat(20_000) + '1', 'true andalso '.repeat(20_000) + 'true']) {
    const r = check(`val a = 1;\nval x = ${long};\nval b = a;`);
    expect(r.diagnostics.map((d) => d.message)).toEqual([
      'this declaration is too long for TypeTrace to check',
    ]);
    expect(r.bindings.map((b) => b.name)).toEqual(['a', 'b']);
  }
});
