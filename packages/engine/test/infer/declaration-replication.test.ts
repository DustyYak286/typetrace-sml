import { expect, it } from 'vitest';
import { check } from '../../src/index.js';
import { factText } from './helpers.js';

it('explains exception replication as another name for the same exception', () => {
  const r = check('exception TooBig of int; exception Alias = TooBig;');
  expect(r.bindings.find((b) => b.name === 'Alias')?.printed).toBe('exception Alias = TooBig');
  const t = r.traces.at(-1)!;
  expect(
    t.lines.map((l) => ({ fact: factText(t, l), rule: l.rule, note: l.note, from: l.from })),
  ).toEqual([
    {
      fact: 'Alias : int -> exn',
      rule: 'exception',
      note: 'Alias is another name for TooBig',
      from: [],
    },
  ]);
});
