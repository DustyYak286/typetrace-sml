import { expect, it } from 'vitest';
import { check } from '../../src/index.js';
import { factText } from './helpers.js';

function lines(source: string) {
  const r = check(source + '\n');
  const trace = r.traces.at(-1)!;
  return trace.lines.map((l) => ({
    fact: factText(trace, l),
    rule: l.rule,
    from: l.from,
    note: l.note,
  }));
}
it('states the result constraint before the body and checks the body afterwards', () => {
  const d = lines('fun f x : int option = SOME x');
  const own = d.findIndex((l) => l.rule === 'known-types' && l.fact.startsWith('SOME x :'));
  const written = d.findIndex((l) => l.note === 'written result type');
  expect(own).toBeGreaterThan(0);
  expect(written).toBeLessThan(own);
  expect(d.findIndex((l) => l.note === 'the body matches the written result type')).toBeGreaterThan(
    own,
  );
});

it('keeps the written result in error explanations', () => {
  const r = check('fun f x : int list = [true]');
  expect(r.diagnostics.find((d) => d.severity === 'error')?.message).toBe(
    'f is declared to return an int list, but its body [true] is a bool list',
  );
});
it('preserves written aliases inside result types', () => {
  const r = check('type pair = int * int; fun f x : pair list = [(x,x)];');
  expect(r.bindings.find((b) => b.name === 'f')?.printed).toBe('int -> pair list');
});
it('preserves the first SML/NJ conflict for an annotated recursive result', () => {
  const r = check('fun f x : bool option = SOME (f x);');
  const error = r.diagnostics.find((d) => d.severity === 'error');
  expect(error?.code).toBe('ANNOTATION_MISMATCH');
  expect(error?.smlnjMessage).toContain('expression:  bool option option');
  expect(error?.smlnjMessage).toContain('result type:  bool option');
});
