/** Error headlines and name order observed live in SML/NJ 110.99.3. */
import { describe, expect, it } from 'vitest';
import { check } from '../../src/index.js';
const app = 'operator and operand do not agree';
const cases: [string, string[]][] = [
  [
    'fun f (x:aa) = bb | f (y:cc) = dd',
    [
      'unbound type constructor: aa',
      'unbound variable or constructor: bb',
      'unbound type constructor: cc',
      'unbound variable or constructor: dd',
    ],
  ],
  ['val x = (aa : bb)', ['unbound variable or constructor: aa', 'unbound type constructor: bb']],
  ['val x = (1 + true, missing)', ['unbound variable or constructor: missing', app]],
  ['val y = (missing, 1 + true)', ['unbound variable or constructor: missing', app]],
  ['fun f n = if n = 0 then 1 else n * fact (n - 1)', ['unbound variable or constructor: fact']],
  ['fun g (x : int lsit) = x', ['unbound type constructor: lsit']],
  ['val n = List.lenght [1, 2]', ['unbound variable or constructor: lenght in path List.lenght']],
  ['val n = Lst.map (fn x => x) [1,2]', ['unbound structure: Lst in path Lst.map']],
  [
    'fun h (Smoe x) = (x, 1 + true)',
    [
      'non-constructor applied to argument in pattern: Smoe',
      'unbound variable or constructor: x',
      app,
    ],
  ],
  [
    'val x = (missing, absent, 1 + true)',
    ['unbound variable or constructor: absent', 'unbound variable or constructor: missing', app],
  ],
  [
    'val x = let val y = missing in (y + 1, not y) end',
    ['unbound variable or constructor: missing'],
  ],
  [
    'val x = [aa,bb,cc]',
    [
      'unbound variable or constructor: cc',
      'unbound variable or constructor: bb',
      'unbound variable or constructor: aa',
    ],
  ],
  [
    'val x = {a=aa,b=bb,c=cc}',
    [
      'unbound variable or constructor: cc',
      'unbound variable or constructor: bb',
      'unbound variable or constructor: aa',
    ],
  ],
  ['val x = aa bb', ['unbound variable or constructor: aa', 'unbound variable or constructor: bb']],
  [
    'val x = aa + bb',
    ['unbound variable or constructor: bb', 'unbound variable or constructor: aa'],
  ],
  [
    'val x = if aa then bb else cc',
    [
      'unbound variable or constructor: aa',
      'unbound variable or constructor: bb',
      'unbound variable or constructor: cc',
    ],
  ],
  [
    'val x = (aa; bb; cc)',
    [
      'unbound variable or constructor: cc',
      'unbound variable or constructor: bb',
      'unbound variable or constructor: aa',
    ],
  ],
];
describe('SML/NJ name-resolution error order', () => {
  it.each(cases)('%s', (source, headlines) => {
    const r = check(source);
    const errors = r.diagnostics.filter((d) => d.severity === 'error');
    expect(errors.map((d) => d.smlnjMessage?.split('\n')[0]?.replace(/ \[.*$/, ''))).toEqual(
      headlines,
    );
    const t = r.traces[0]!;
    for (const l of t.lines) {
      if (l.fact.kind === 'name-error' || l.fact.kind === 'clash')
        expect(r.diagnostics[l.fact.diagnostic]?.traceRef).toEqual({ dec: t.dec, line: l.index });
    }
    const clash = t.lines.find((l) => l.fact.kind === 'clash');
    if (clash?.fact.kind === 'clash') {
      expect(r.diagnostics[clash.fact.diagnostic]).toBe(errors.find((d) => d.phase === 'type'));
      expect(t.lines.at(-1)).toBe(clash);
    }
  });
  it('an unqualified bare pattern name binds a variable', () => {
    const r = check('fun h Smoe = Smoe');
    expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(r.bindings[0]?.printed).toBe("'a -> 'a");
  });
});

describe('SML/NJ recovery for undefined written types', () => {
  it('does not reject an integer literal against an unknown nullary written type', () => {
    const r = check('val _ = 1234: Int8.int; val _ = 0: Int32.int;');
    expect(r.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code)).toEqual([
      'UNBOUND_STRUCTURE',
    ]);
  });
  it.each([
    ['fun g (x:lsit) = (x+1, not x)', []],
    ['fun g (x:int lsit) = not x', []],
    ['fun g (x:int lsit) = (x+1, not x)', ['x+1']],
    // The engine quotes the source annotation here; SML/NJ prints its recovery type [E].
    ['val x = 1 : int bad', ['1: int bad']],
    ["fun f (x:bad) (y:'a) = if true then x else y", ['if true then x else y']],
  ] as [string, string[]][])('%s', (source, typeErrors) => {
    const r = check(source);
    const ds = r.diagnostics.filter((d) => d.severity === 'error');
    expect(ds[0]?.code).toBe('UNBOUND_TYPE');
    expect(ds.slice(1)).toHaveLength(typeErrors.length);
    for (const [i, text] of typeErrors.entries())
      expect(ds[i + 1]?.smlnjMessage?.replace(/\s/g, '')).toContain(text.replace(/\s/g, ''));
  });
});
