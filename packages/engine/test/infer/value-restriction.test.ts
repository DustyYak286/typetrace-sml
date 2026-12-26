/**
 * The value restriction at top level, as SML/NJ 110.99.3 applies it: every
 * type variable a top-level value is left with becomes a dummy type. The
 * dummies are numbered from ?.X1 for each name, and a dummy never admits
 * equality.
 */
import { describe, expect, it } from 'vitest';
import { check } from '../../src/index.js';
import { printType } from '../../src/types/print.js';
import { errorCount, pipelineAvailable, typesOf } from './helpers.js';

const CASES: readonly { src: string; types: Record<string, string>; errors: number }[] = [
  // Through `local`: x = r is a value, but r's type was never generalized.
  {
    src: 'local val r = ref [] in val x = r end\nval y = x := [1]',
    types: { x: '?.X1 list ref' },
    errors: 1,
  },
  {
    src: 'local val r = ref [] in val f = r and x = !r end',
    types: { f: '?.X1 list ref', x: '?.X1 list' },
    errors: 0,
  },
  {
    src: 'structure S = struct local val r = ref [] in val x = r end end\nval y = S.x := [true]',
    types: {},
    errors: 1,
  },
  // Numbering starts again at ?.X1 for each name.
  {
    src: 'val r = ref [] and s = ref []',
    types: { r: '?.X1 list ref', s: '?.X1 list ref' },
    errors: 0,
  },
  {
    src: 'val (r, s) = (ref [], ref [])',
    types: { r: '?.X1 list ref', s: '?.X1 list ref' },
    errors: 0,
  },
  { src: 'val p = (ref [], ref [])', types: { p: '?.X1 list ref * ?.X2 list ref' }, errors: 0 },
  {
    src: 'local val r = ref [] in val a = r and b = (r, ref []) end',
    types: { a: '?.X1 list ref', b: '?.X1 list ref * ?.X1 list ref' },
    errors: 0,
  },
  // ?.X1 and ?.X2 are different types.
  {
    src: 'val p = (ref [], ref [])\nval q = (#1 p) := !(#2 p)',
    types: { p: '?.X1 list ref * ?.X2 list ref' },
    errors: 1,
  },
  // A dummy is not an equality type, even in place of ''a.
  {
    src: 'val h = (fn (x, y) => x = y) o (fn z => (z, z))\nval g = fn x => (h x, x = x)',
    types: { h: '?.X1 -> bool' },
    errors: 1,
  },
  { src: 'val r = ref []\nval b = (!r) = (!r)', types: { r: '?.X1 list ref' }, errors: 1 },
  // SML/NJ has one ?.Xn per number for the whole session: ?.X1 of one
  // declaration is ?.X1 of every other (110.99.3).
  {
    src: 'val r = ref [] val s = ref [] val same = r := !s',
    types: { r: '?.X1 list ref', s: '?.X1 list ref', same: 'unit' },
    errors: 0,
  },
  {
    src: 'val r = ref [] and s = ref []\nval same = r := !s',
    types: { r: '?.X1 list ref', s: '?.X1 list ref', same: 'unit' },
    errors: 0,
  },
  {
    src: 'val f = (fn x => x) (fn y => y)\nval r = ref []\nval z = f (hd (!r))',
    types: { f: '?.X1 -> ?.X1', r: '?.X1 list ref', z: '?.X1' },
    errors: 0,
  },
  // ... but ?.X1 and ?.X2 stay different, from one declaration or two.
  {
    src: 'val u = (ref [], ref NONE)\nval w = (#1 u) := (case !(#2 u) of SOME x => [x] | NONE => [])',
    types: { u: '?.X1 list ref * ?.X2 option ref' },
    errors: 1,
  },
  {
    src: 'val u = (ref [], ref [])\nval r = ref []\nval w = (#2 u) := !r',
    types: { u: '?.X1 list ref * ?.X2 list ref', r: '?.X1 list ref' },
    errors: 1,
  },
  // A variable already given a dummy keeps it in the next name's type.
  {
    src: 'val (p, q) = let val x = ref [] val y = ref NONE in ((x, y), (y, x)) end',
    types: { p: '?.X1 list ref * ?.X2 option ref', q: '?.X2 option ref * ?.X1 list ref' },
    errors: 0,
  },
];

describe.runIf(pipelineAvailable())('value restriction at top level', () => {
  for (const c of CASES)
    it(c.src.replace(/\n/g, ' / '), () => {
      const r = check(`${c.src}\n`);
      expect(typesOf(r)).toEqual(c.types);
      expect(errorCount(r)).toBe(c.errors);
    });

  it('gives hover the same types the bindings print', () => {
    const r = check('local val r = ref [] in val f = r and x = !r end\n');
    const hover = [...r.nodeSchemes.values()].map((s) => printType(s.body));
    expect(r.bindings.map((b) => b.printed)).toEqual(['?.X1 list ref', '?.X1 list']);
    expect(hover).toContain('?.X1 list ref');
    expect(hover).toContain('?.X1 list');
    expect(hover.filter((h) => h.includes("'"))).toEqual([]);
  });
});
