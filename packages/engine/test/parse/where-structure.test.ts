/**
 * SML/NJ's `SIG where S = T` (structure definitions)
 * writes them: `functor F (Item : ITEM) :> VEC where E = Item`.
 */
import { describe, expect, it } from 'vitest';
import type { FunctorDec, SigExp, SignatureDec, StructureDec } from '../../src/contracts/ast.js';
import { parse } from '../../src/parse/index.js';
import { invariantViolations } from './helpers.js';

function parsed(src: string) {
  const r = parse(src, 't.sml');
  expect(r.diagnostics).toEqual([]);
  if (!r.program) throw new Error('no program');
  expect(invariantViolations(src, r)).toEqual([]);
  return r.program;
}

/** The where definitions of a signature expression, outermost `where` first. */
function wheres(s: SigExp): string[][] {
  if (s.kind !== 'WhereSigExp') return [];
  const text = (q: readonly string[], n: string) => [...q, n].join('.');
  return [
    [
      ...s.constraints.map((c) => `type ${text(c.name.qualifiers, c.name.name)}`),
      ...(s.structures ?? []).map(
        (d) =>
          `${text(d.name.qualifiers, d.name.name)} = ${text(d.target.qualifiers, d.target.name)}`,
      ),
    ],
    ...wheres(s.sig),
  ];
}

describe('where S = T', () => {
  it('in a functor result and a structure ascription', () => {
    const p = parsed(`functor ListImpl (Item : ITEM) :> VEC where E = Item = struct end
structure Vec : VEC where E = E = ListImpl (E)`);
    const f = p.decs[0]?.dec as FunctorDec;
    const asc = f.bindings[0]?.ascription;
    expect(asc && wheres(asc.sig)).toEqual([['E = Item']]);
    const s = p.decs[1]?.dec as StructureDec;
    const b = s.bindings[0];
    expect(b?.ascription && wheres(b.ascription.sig)).toEqual([['E = E']]);
    expect(b?.str.kind).toBe('FunctorAppStrExp');
  });

  it('mixed with where type, qualified names, and chained', () => {
    const p = parsed(
      'signature S = T where A.B = P.Q and type t = int and C = D where type u = bool',
    );
    const sig = (p.decs[0]?.dec as SignatureDec).bindings[0]?.sig as SigExp;
    expect(wheres(sig)).toEqual([['type u'], ['type t', 'A.B = P.Q', 'C = D']]);
    // A where type alone has no structure definitions.
    const q = parsed('signature S = T where type t = int');
    const w = (q.decs[0]?.dec as SignatureDec).bindings[0]?.sig;
    expect(w?.kind === 'WhereSigExp' && w.structures).toBeUndefined();
  });

  it('the span covers the last definition', () => {
    const src = 'signature S = T where E = Item';
    const sig = (parsed(src).decs[0]?.dec as SignatureDec).bindings[0]?.sig as SigExp;
    expect(src.slice(sig.span.start, sig.span.end)).toBe('T where E = Item');
  });

  it('and before another signature binding still starts it', () => {
    const p = parsed('signature S = T where E = Item and U = sig end');
    expect((p.decs[0]?.dec as SignatureDec).bindings.map((b) => b.name.name)).toEqual(['S', 'U']);
  });
});
