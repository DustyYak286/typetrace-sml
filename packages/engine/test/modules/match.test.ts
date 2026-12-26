import { describe, expect, it } from 'vitest';
import type { SigExp } from '../../src/contracts/ast.js';
import type { SignatureBinding, StructureEnv } from '../../src/contracts/env.js';
import { printScheme } from '../../src/types/print.js';
import { matchSignature, type MatchMode } from '../../src/modules/match.js';
import { elabSigExp, renameSignature } from '../../src/modules/signature.js';
import {
  datatypeSpec,
  eqtypeSpec,
  exceptionSpec,
  includeSpec,
  sharingType,
  sig,
  sigVar,
  structure,
  structureSpec,
  typeSpec,
  valSpec,
  where,
  world,
  type World,
} from './build.js';

function declareSig(w: World, name: string, s: SigExp): SignatureBinding {
  const b = renameSignature(elabSigExp(s, w.scope(), w), name);
  w.env = { ...w.env, signatures: new Map([...w.env.signatures, [name, b]]) };
  return b;
}

function ascribe(w: World, strName: string, str: StructureEnv, s: SigExp, mode: MatchMode) {
  const binding = elabSigExp(s, w.scope(), w);
  return matchSignature({
    str,
    sig: binding,
    mode,
    path: [strName],
    strName,
    sigName: s.kind === 'VarSigExp' ? s.name.name : 'the signature',
    span: { start: 0, end: 0 },
    supply: w.supply,
    diags: w.diags,
  });
}

const valueType = (env: StructureEnv, name: string): string => {
  const v = env.values.get(name);
  if (!v) throw new Error(`no value ${name}`);
  return printScheme(v.scheme);
};

const STACK = sig(
  typeSpec('t', ["'a"]),
  valSpec('empty', "'a t"),
  valSpec('push', "'a * 'a t -> 'a t"),
  valSpec('pop', "'a t -> ('a * 'a t) option"),
);

function listStack(w: World, opts: { withPop?: boolean } = {}): StructureEnv {
  return structure(w, ['ListStack'], {
    types: [['t', ["'a"], "'a list"]],
    values: [
      ['empty', "'a list"],
      ['push', "'a * 'a list -> 'a list"],
      ...(opts.withPop === false
        ? []
        : [['pop', "'a list -> ('a * 'a list) option"] as [string, string]]),
    ],
  });
}

describe('signature elaboration', () => {
  it('makes abstract types flexible and quantifies each val spec', () => {
    const w = world();
    const s = declareSig(w, 'STACK', STACK);
    expect(s.flexible).toHaveLength(1);
    expect(valueType(s.body, 'push')).toBe("'a * 'a t -> 'a t");
    expect(valueType(s.body, 'pop')).toBe("'a t -> ('a * 'a t) option");
    expect(w.diags.list).toEqual([]);
  });

  it('reports unbound types and arity errors like SML/NJ', () => {
    const w = world();
    elabSigExp(sig(valSpec('x', 'foo')), w.scope(), w);
    elabSigExp(sig(valSpec('x', 'M.t')), w.scope(), w);
    elabSigExp(sig(valSpec('x', 'int list list option int')), w.scope(), w);
    elabSigExp(sig(typeSpec('t', [], "'a list")), w.scope(), w);
    expect(w.diags.list.map((d) => [d.code, d.smlnjMessage])).toEqual([
      ['UNBOUND_TYPE', 'unbound type constructor: foo'],
      ['UNBOUND_STRUCTURE', 'unbound structure: M in path M.t'],
      ['TYPE_ARITY', 'type constructor int given 1 arguments, wants 0'],
      ['UNBOUND_TYPE', "unbound type variable in type declaration: 'a"],
    ]);
  });

  it('rejects duplicate specs', () => {
    const w = world();
    elabSigExp(sig(valSpec('x', 'int'), valSpec('x', 'bool')), w.scope(), w);
    expect(w.diags.list.map((d) => d.smlnjMessage)).toEqual([
      'duplicate specifications for variable or constructor x in signature',
    ]);
  });

  it('elaborates datatype specs with constructors and equality', () => {
    const w = world();
    const s = elabSigExp(
      sig(
        datatypeSpec(
          'tree',
          ["'a"],
          [
            ['Leaf', null],
            ['Node', "'a tree * 'a * 'a tree"],
          ],
        ),
      ),
      w.scope(),
      w,
    );
    expect(valueType(s.body, 'Node')).toBe("'a tree * 'a * 'a tree -> 'a tree");
    expect(s.body.values.get('Leaf')?.status).toBe('con');
    expect(s.body.types.get('tree')?.constructors).toEqual(['Leaf', 'Node']);
    expect(s.body.types.get('tree')?.tycon?.equality).toBe('ifArgs');
    const f = elabSigExp(sig(datatypeSpec('f', [], [['F', 'int -> int']])), w.scope(), w);
    expect(f.body.types.get('f')?.tycon?.equality).toBe('never');
  });

  it('keeps definitional specs and shows later specs in their terms', () => {
    const w = world();
    const s = elabSigExp(
      sig(typeSpec('t', ["'a"], "'a list"), valSpec('x', 'int t')),
      w.scope(),
      w,
    );
    expect(s.flexible).toEqual([]);
    expect(valueType(s.body, 'x')).toBe('int t');
    expect(s.body.types.get('t')?.tycon).toBeNull();
  });

  it('where type defines an abstract type', () => {
    const w = world();
    declareSig(w, 'ORD', sig(typeSpec('t'), valSpec('compare', 't * t -> order')));
    const s = elabSigExp(where(sigVar('ORD'), [[], 't', 'int']), w.scope(), w);
    expect(s.flexible).toEqual([]);
    expect(w.diags.list).toEqual([]);
    // The named signature itself is unchanged.
    expect(w.env.signatures.get('ORD')?.flexible).toHaveLength(1);
  });

  it('where type errors', () => {
    const w = world();
    elabSigExp(where(sig(typeSpec('t')), [[], 'u', 'int']), w.scope(), w);
    elabSigExp(where(sig(typeSpec('t', [], 'int')), [[], 't', 'string']), w.scope(), w);
    elabSigExp(where(sig(typeSpec('t', ["'a"])), [[], 't', 'int']), w.scope(), w);
    expect(w.diags.list.map((d) => d.smlnjMessage)).toEqual([
      'unbound left hand side in where type: u',
      'where type defn applied to definitional spec: t',
      'where type definition has wrong arity: t',
    ]);
  });

  it('sharing type makes two abstract types one', () => {
    const w = world();
    const s = elabSigExp(
      sig(typeSpec('t'), typeSpec('s'), sharingType('t', 's'), valSpec('f', 's -> t')),
      w.scope(),
      w,
    );
    expect(s.flexible).toHaveLength(1);
    expect(valueType(s.body, 'f')).toBe('t -> t');
  });

  it('sharing type rejects definitional specs', () => {
    const w = world();
    elabSigExp(sig(typeSpec('t', [], 'int'), typeSpec('s'), sharingType('t', 's')), w.scope(), w);
    expect(w.diags.list.map((d) => d.smlnjMessage)).toEqual([
      'type definition spec inside of sharing at: t',
    ]);
  });

  it('include and nested structure specs', () => {
    const w = world();
    declareSig(w, 'A2', sig(typeSpec('t'), valSpec('x', 't')));
    const s = elabSigExp(
      sig(
        includeSpec(sigVar('A2')),
        valSpec('y', 't'),
        structureSpec('Q', sig(typeSpec('u'), valSpec('z', 'u'))),
      ),
      w.scope(),
      w,
    );
    expect(s.flexible).toHaveLength(2);
    expect(valueType(s.body, 'y')).toBe('t');
    const q = s.body.structures.get('Q');
    expect(q && valueType(q, 'z')).toBe('Q.u');
  });
});

describe('signature matching', () => {
  it('opaque ascription hides the representation', () => {
    const w = world();
    const r = ascribe(w, 'ListStack', listStack(w), STACK, 'opaque');
    expect(w.diags.list).toEqual([]);
    expect(r.ok).toBe(true);
    expect(valueType(r.view, 'push')).toBe("'a * 'a ListStack.t -> 'a ListStack.t");
    expect(valueType(r.view, 'empty')).toBe("'a ListStack.t");
    const t = r.view.types.get('t');
    expect(t?.tycon?.path).toEqual(['ListStack']);
    expect(t?.tycon?.equality).toBe('never');
  });

  it('transparent ascription keeps the type equal, displayed by its new name', () => {
    const w = world();
    const ord = sig(typeSpec('t'), valSpec('compare', 't * t -> order'));
    const intOrd = structure(w, ['IntOrd'], {
      types: [['t', [], 'int']],
      values: [['compare', 'int * int -> order']],
    });
    const r = ascribe(w, 'IntOrd', intOrd, ord, 'transparent');
    expect(r.ok).toBe(true);
    expect(valueType(r.view, 'compare')).toBe('IntOrd.t * IntOrd.t -> order');
    // Still int underneath.
    const cmp = r.view.values.get('compare')?.scheme.body;
    expect(
      cmp?.tag === 'arrow' &&
        cmp.from.tag === 'record' &&
        cmp.from.fields[0]?.type.tag === 'con' &&
        cmp.from.fields[0].type.con.name,
    ).toBe('int');
  });

  it('a value may be more general than its spec', () => {
    const w = world();
    const id = structure(w, ['Id'], { values: [['id', "'a -> 'a"]] });
    const r = ascribe(w, 'Id', id, sig(valSpec('id', 'int -> int')), 'transparent');
    expect(r.ok).toBe(true);
    expect(valueType(r.view, 'id')).toBe('int -> int');
  });

  it('reports a missing value', () => {
    const w = world();
    const r = ascribe(w, 'S1', listStack(w, { withPop: false }), STACK, 'opaque');
    expect(r.ok).toBe(false);
    expect(w.diags.list.map((d) => [d.code, d.smlnjMessage])).toEqual([
      ['SIG_MISSING_VALUE', 'unmatched value specification: pop'],
    ]);
    expect(w.diags.list[0]?.message).toBe('S1 does not define pop, which the signature requires');
  });

  it('suggests a likely misspelling of a missing value', () => {
    const w = world();
    const s = structure(w, ['S'], {
      types: [['t', ["'a"], "'a list"]],
      values: [
        ['empty', "'a list"],
        ['push', "'a * 'a list -> 'a list"],
        ['popp', "'a list -> ('a * 'a list) option"],
      ],
    });
    ascribe(w, 'S', s, STACK, 'opaque');
    expect(w.diags.list[0]?.detail).toContain('It defines popp; possibly a misspelling of pop.');
  });

  it('a value type mismatch states both types', () => {
    const w = world();
    const h1 = structure(w, ['H1'], { values: [['f', 'int -> int']] });
    ascribe(w, 'H1', h1, sig(valSpec('f', "'a -> 'a")), 'transparent');
    const c = w.diags.list[0]?.conflict;
    expect(c && printScheme({ quantified: [], body: c.expected })).toBe("'a -> 'a");
    expect(c && printScheme({ quantified: [], body: c.actual })).toBe('int -> int');
    expect(c?.actualEvidence.summary).toBe('H1 defines f : int -> int');
  });

  it('reports a missing type once, not every value that mentions it', () => {
    const w = world();
    const s3 = structure(w, ['S3'], {
      values: [
        ['empty', "'a list"],
        ['push', "'a * 'a list -> 'a list"],
        ['pop', "'a list -> ('a * 'a list) option"],
      ],
    });
    ascribe(w, 'S3', s3, STACK, 'opaque');
    expect(w.diags.list.map((d) => [d.code, d.smlnjMessage])).toEqual([
      ['SIG_MISSING_TYPE', 'unmatched type specification: t'],
    ]);
  });

  it('reports a type with the wrong number of parameters', () => {
    const w = world();
    const s4 = structure(w, ['S4'], { types: [['t', [], 'int list']], values: [] });
    ascribe(w, 'S4', s4, STACK, 'opaque');
    // SML/NJ goes on to check the values (here: missing).
    expect(w.diags.list.map((d) => d.smlnjMessage)).toEqual([
      'tycon arity for t does not match specified arity',
      'unmatched value specification: empty',
      'unmatched value specification: push',
      'unmatched value specification: pop',
    ]);
  });

  it('reports a value that is less general than its spec', () => {
    const w = world();
    const h1 = structure(w, ['H1'], { values: [['f', 'int -> int']] });
    ascribe(w, 'H1', h1, sig(valSpec('f', "'a -> 'a")), 'transparent');
    expect(w.diags.list.map((d) => [d.code, d.smlnjMessage])).toEqual([
      [
        'SIG_VALUE_TYPE',
        "value type in structure does not match signature spec\n    name: f\n  spec:   'a -> 'a\n  actual: int -> int",
      ],
    ]);
  });

  it('equality type variables', () => {
    const w = world();
    // A value for any type matches a spec for equality types only...
    const any = structure(w, ['I1'], { values: [['f', "'a -> bool"]] });
    expect(ascribe(w, 'I1', any, sig(valSpec('f', "''a -> bool")), 'transparent').ok).toBe(true);
    // ...but not the other way round.
    const eqOnly = structure(w, ['I2'], { values: [['f', "''a -> bool"]] });
    expect(ascribe(w, 'I2', eqOnly, sig(valSpec('f', "'a -> bool")), 'transparent').ok).toBe(false);
    expect(w.diags.list.map((d) => d.code)).toEqual(['SIG_VALUE_TYPE']);
  });

  it('eqtype needs an equality type', () => {
    const w = world();
    const e1 = structure(w, ['E1'], { types: [['t', [], 'real']] });
    ascribe(w, 'E1', e1, sig(eqtypeSpec('t')), 'transparent');
    const e2 = structure(w, ['E2'], { types: [['t', [], 'int * string']] });
    ascribe(w, 'E2', e2, sig(eqtypeSpec('t')), 'transparent');
    expect(w.diags.list.map((d) => d.smlnjMessage)).toEqual(['type t must be an equality type']);
  });

  it('definitional specs must agree', () => {
    const w = world();
    const f1 = structure(w, ['F1'], { types: [['t', [], 'string']] });
    ascribe(w, 'F1', f1, sig(typeSpec('t', [], 'int')), 'transparent');
    expect(w.diags.list.map((d) => d.smlnjMessage)).toEqual([
      'type t does not match definitional specification',
    ]);
    const p = structure(w, ['P'], { types: [['t', [], 'int']], values: [['x', 'int']] });
    const r = ascribe(w, 'P', p, sig(typeSpec('t', [], 'int'), valSpec('x', 't')), 'opaque');
    expect(r.ok).toBe(true);
    expect(valueType(r.view, 'x')).toBe('P.t');
  });

  it('where type: the defined type shows through even with :>', () => {
    const w = world();
    declareSig(w, 'ORD', sig(typeSpec('t'), valSpec('compare', 't * t -> order')));
    const io = structure(w, ['IO2'], {
      types: [['t', [], 'int']],
      values: [['compare', 'int * int -> order']],
    });
    const r = ascribe(w, 'IO2', io, where(sigVar('ORD'), [[], 't', 'int']), 'opaque');
    expect(r.ok).toBe(true);
    expect(valueType(r.view, 'compare')).toBe('IO2.t * IO2.t -> order');
  });

  it('datatype specs', () => {
    const w = world();
    const D = sig(
      datatypeSpec(
        't',
        [],
        [
          ['A', null],
          ['B', 'int'],
        ],
      ),
    );
    ascribe(w, 'D1', structure(w, ['D1'], { types: [['t', [], 'int']] }), D, 'transparent');
    ascribe(
      w,
      'D2',
      structure(w, ['D2'], {
        datatypes: [
          [
            't',
            [],
            [
              ['A', null],
              ['C', 'int'],
            ],
          ],
        ],
      }),
      D,
      'transparent',
    );
    ascribe(
      w,
      'D3',
      structure(w, ['D3'], {
        datatypes: [
          [
            't',
            [],
            [
              ['A', null],
              ['B', 'string'],
            ],
          ],
        ],
      }),
      D,
      'transparent',
    );
    expect(w.diags.list.map((d) => d.smlnjMessage?.split('\n')[0])).toEqual([
      'type t must be a datatype',
      'unmatched constructor specification: A',
      'unmatched constructor specification: B',
      'datatype t does not match specification',
      'unmatched constructor specification: B',
      'value type in structure does not match signature spec',
    ]);
  });

  it('a datatype seen through : is the same type; through :> a new one', () => {
    const w = world();
    const m = structure(w, ['M'], { datatypes: [['t', [], [['A', null]]]] });
    const spec = sig(datatypeSpec('t', [], [['A', null]]));
    const same = ascribe(w, 'N2', m, spec, 'transparent');
    const fresh = ascribe(w, 'N', m, spec, 'opaque');
    expect(valueType(same.view, 'A')).toBe('M.t');
    expect(valueType(fresh.view, 'A')).toBe('N.t');
    expect(fresh.view.values.get('A')?.status).toBe('con');
  });

  it('exceptions and substructures', () => {
    const w = world();
    const G = sig(exceptionSpec('X', 'int'), structureSpec('Q', sig(valSpec('y', 'int'))));
    ascribe(
      w,
      'G1',
      structure(w, ['G1'], {
        exns: [['X', 'string']],
        structures: [['Q', structure(w, ['G1', 'Q'], {})]],
      }),
      G,
      'transparent',
    );
    ascribe(w, 'G2', structure(w, ['G2'], { values: [['X', 'int']] }), G, 'transparent');
    expect(w.diags.list.map((d) => d.smlnjMessage?.split('\n')[0])).toEqual([
      'value type in structure does not match signature spec',
      'unmatched value specification: y',
      'unmatched exception specification: X',
      'unmatched structure specification: Q',
    ]);
  });

  it("returns the realisation of the signature's own abstract types (for functors)", () => {
    const w = world();
    const s = declareSig(w, 'ORD', sig(typeSpec('t'), valSpec('compare', 't * t -> order')));
    const intOrd = structure(w, ['IntOrd'], {
      types: [['t', [], 'int']],
      values: [['compare', 'int * int -> order']],
    });
    const r = matchSignature({
      str: intOrd,
      sig: s,
      mode: 'transparent',
      path: [],
      strName: 'IntOrd',
      sigName: 'ORD',
      span: { start: 0, end: 0 },
      supply: w.supply,
      diags: w.diags,
    });
    const stamp = s.flexible[0] as number;
    const fn = r.realisation.get(stamp);
    expect(fn?.body.tag === 'con' && fn.body.con.name).toBe('int');
  });

  it('records a step per spec for the trace', () => {
    const w = world();
    const r = ascribe(w, 'ListStack', listStack(w), STACK, 'opaque');
    expect(r.steps.map((s) => `${s.kind} ${s.name} ${s.ok}`)).toEqual([
      'type t true',
      'value empty true',
      'value push true',
      'value pop true',
    ]);
    const push = r.steps[2];
    expect(push?.kind === 'value' && printScheme(push.realised)).toBe("'a * 'a list -> 'a list");
  });
});
