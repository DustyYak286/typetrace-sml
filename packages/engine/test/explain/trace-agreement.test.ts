import { describe, expect, it } from 'vitest';
import { check } from '../../src/index.js';
import { printType, TypeNamer } from '../../src/types/print.js';

describe('error card and derivation agree', () => {
  for (const source of [
    'fun f x = x x',
    "val f : 'a -> 'a = fn x => x + 1",
    'fun flatten [] = [] | flatten (x :: xs) = x :: flatten x',
    'fun len [] = 0 | len (x :: xs) = len x',
    'fun k (SOME x) = x | k 1 = 0',
  ])
    it(source, () => {
      const r = check(source);
      const t = r.traces.find((t) => t.lines.some((l) => l.fact.kind === 'clash'))!;
      const l = t.lines.find((l) => l.fact.kind === 'clash')!;
      if (l.fact.kind !== 'clash') throw new Error('expected a clash');
      const d = r.diagnostics[l.fact.diagnostic]!;
      const namer = new TypeNamer(t.varNames);
      const pair = [l.fact.left, l.fact.right].map((type) => printType(type, { namer }));
      expect(
        [d.conflict!.expected, d.conflict!.actual].map((type) => printType(type, { namer })),
      ).toEqual(pair);
      for (const variable of pair.join(' ').match(/''?[a-z][a-z0-9]*/g) ?? [])
        expect(d.message).toContain(variable);
    });
});

it('keeps every explicit corpus conflict pair in trace order and names', async () => {
  const { readFileSync } = await import('node:fs');
  const { corpusFiles, rel } = await import('../../../../tools/oracle/corpus.js');
  const problems: string[] = [];
  for (const file of corpusFiles()) {
    const r = check(readFileSync(file, 'utf8'));
    for (const t of r.traces)
      for (const l of t.lines) {
        if (l.fact.kind !== 'clash') continue;
        const conflict = r.diagnostics[l.fact.diagnostic]?.conflict;
        if (!conflict) continue;
        const namer = new TypeNamer(t.varNames);
        const show = (type: Parameters<typeof printType>[0]) => printType(type, { namer });
        if (
          show(l.fact.left) !== show(conflict.expected) ||
          show(l.fact.right) !== show(conflict.actual)
        )
          problems.push(`${rel(file)}: ${t.title} (${l.index})`);
      }
  }
  expect(problems).toEqual([]);
});
