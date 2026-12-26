import { describe, expect, it } from 'vitest';
import { check } from '../../src/index.js';
import { factText } from './helpers.js';

const tree = "datatype 'a tree = Empty | Node of 'a tree * 'a * 'a tree\n";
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
describe('written pattern checks', () => {
  it('chooses the written instance of a nullary constructor once', () => {
    const d = lines(tree + "fun f (Empty : 'a tree) = 0");
    expect(d.slice(0, 3)).toEqual([
      {
        fact: "f : 'b -> 'c",
        rule: 'start-general',
        from: [],
        note: 'start with the most general type',
      },
      {
        fact: "Empty : 'a tree",
        rule: 'annotation',
        from: [],
        note: 'definition of Empty, with the written type',
      },
      { fact: "'b = 'a tree", rule: 'unify', from: [1, 2], note: 'Empty is the input' },
    ]);
    expect(d.filter((l) => l.fact.startsWith('Empty :'))).toHaveLength(1);
  });
});

it.each(['NONE : int option', 'nil : int list', '[] : int list', '0 : int'])(
  'combines the reasons for %s',
  (pattern) => {
    const d = lines(`fun f (${pattern}) = 0`);
    expect(d[1]?.note).toMatch(/written type/);
    expect(d[1]?.note).not.toBe('written type');
    expect(d[1]?.note).not.toMatch(/=>/);
  },
);
it('shows the definition before an incompatible written pattern type', () => {
  const d = lines(tree + 'fun f (Empty : int list) = 0');
  expect(d.slice(1).map((l) => l.fact)).toEqual([
    "Empty : 'c tree",
    'Empty : int list',
    "CLASH int list ~ 'c tree",
  ]);
  expect(d.at(-1)?.from).toEqual([2, 3]);
  expect(d.at(-1)?.note).toMatch(/written as/);
});
it('shows tuple components as patterns', () => {
  const d = lines('fun f ((x,y) : real * real) = x');
  expect(d[1]?.rule).toBe('patterns');
  expect(d[2]?.rule).toBe('patterns');
  expect(d[3]?.rule).toBe('annotation');
});
it('checks an expression before its written type', () => {
  const d = lines('val x = (1 + 2 : real)');
  const annotation = d.findIndex((l) => l.rule === 'annotation');
  expect(d.findIndex((l) => l.fact === '1 + 2 : int')).toBeLessThan(annotation);
  expect(d.at(-1)?.note).toMatch(/written/);
});
it('chooses the written instance of a constructor result', () => {
  const d = lines(tree + "fun f (Empty : 'a tree) : 'a tree = Empty");
  expect(d.filter((l) => l.fact.startsWith('Empty :')).map((l) => l.fact)).toEqual([
    "Empty : 'a tree",
    "Empty : 'a tree",
  ]);
  expect(
    d
      .filter((l) => l.fact.startsWith('Empty :'))
      .every((l) => l.note.includes('definition of Empty')),
  ).toBe(true);
  expect(d.some((l) => l.note.includes('matches the written result type'))).toBe(true);
});
it('links an annotated val answer to the expression that supplies it', () => {
  const d = lines('val p : int list = [1, 2] @ [3]');
  const body = d.findIndex((l) => l.fact === '[1, 2] @ [3] : int list');
  expect(body).toBeGreaterThan(0);
  expect(d.at(-1)?.from).toContain(body + 1);
});
it('links an already known later clause result to its body', () => {
  const d = lines(
    tree +
      "fun mirror (Empty : 'a tree) : 'a tree = Empty | mirror (Node(l,x,r)) = Node(mirror r,x,mirror l)",
  );
  const body = d.findIndex((l) => l.fact.startsWith('Node(mirror r,x,mirror l) :'));
  expect(d.slice(body + 1).some((l) => l.from.includes(body + 1))).toBe(true);
});
it.each(['NONE : int option', 'nil : int list'])(
  'chooses a written expression instance for %s',
  (expression) => {
    const d = lines(`val x = (${expression})`);
    const name = expression.split(' : ')[0]!;
    expect(d.filter((l) => l.fact.startsWith(name + ' :'))).toHaveLength(1);
    expect(d.find((l) => l.fact === expression)?.note).toMatch(/definition.*written type/);
  },
);
it('visits record pattern fields in source order', () => {
  const d = lines('fun f {z = last, a = first} = first');
  expect(d.findIndex((l) => l.fact.startsWith('last :'))).toBeLessThan(
    d.findIndex((l) => l.fact.startsWith('first :')),
  );
});
it('chooses the written element type of an empty-list expression', () => {
  const d = lines('val x = ([] : int list)');
  expect(d.filter((l) => l.fact.startsWith('[] :')).map((l) => l.fact)).toEqual(['[] : int list']);
});
it('explains the check that closes a compound annotated val', () => {
  expect(lines('val p : int list = [1, 2] @ [3]').at(-1)?.note).toBe(
    'the value matches the written type',
  );
});
it('records that an already matching function result was checked', () => {
  expect(
    lines("fun id (x : 'a) : 'a = x").some((l) =>
      l.note.includes('matches the written result type'),
    ),
  ).toBe(true);
});
it('shows a later empty-list pattern against the known input type', () => {
  const d = lines('fun f (x :: xs) = 0 | f [] = 1');
  const empty = d.find((l) => l.fact.startsWith('[] :'));
  expect(empty?.rule).toBe('patterns');
  expect(empty?.from).toContain(1);
  expect(empty?.note).toBe('[] matches the input');
});
it('chooses the written constructor instance in later clauses too', () => {
  const d = lines('fun f true : int option = NONE | f false : int option = NONE');
  const bodies = d.filter((l) => l.fact.startsWith('NONE :'));
  expect(bodies.map((l) => l.fact)).toEqual(['NONE : int option', 'NONE : int option']);
  expect(bodies.every((l) => l.note.includes('definition of NONE'))).toBe(true);
  expect(d.some((l) => l.fact === 'result of f : int option')).toBe(true);
});
