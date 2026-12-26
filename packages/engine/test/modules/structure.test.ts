import { describe, expect, it } from 'vitest';
import type { Env, StructureEnv } from '../../src/contracts/env.js';
import { printSchemeIn } from '../../src/modules/display.js';
import { lookupLongValue, scopeOf } from '../../src/modules/env.js';
import {
  elabTopModuleDec,
  type ModuleBinding,
  type ModuleContext,
  type TopModuleDec,
} from '../../src/modules/structure.js';
import {
  app,
  ascribed,
  datatypeDec,
  exceptionDec,
  functorDec,
  localStr,
  longId,
  openDec,
  sig,
  signatureDec,
  sigVar,
  strVar,
  struct,
  structureDec,
  typeDec,
  typeSpec,
  valAnnot,
  valSpec,
  valVar,
  world,
  type World,
} from './build.js';
import { fakeCore } from './fakecore.js';
import { render } from './render.js';

const collapse = (s: string) => s.replace(/\s+/g, ' ').trim();

interface Run {
  w: World;
  env: Env;
  bindings: ModuleBinding[];
  ctx: ModuleContext;
  traces: { title: string; lines: string[] }[];
}

function run(decs: TopModuleDec[], w = world()): Run {
  const ctx: ModuleContext = {
    core: fakeCore(w.supply, w.diags),
    supply: w.supply,
    diags: w.diags,
  };
  let env = w.env;
  const bindings: ModuleBinding[] = [];
  const traces: Run['traces'] = [];
  for (const d of decs) {
    const r = elabTopModuleDec(d, env, ctx);
    env = r.env;
    bindings.push(...r.bindings);
    traces.push({ title: r.title, lines: render(r.lines) });
  }
  return { w, env, bindings, ctx, traces };
}

/** What the REPL prints for `val it = <path>`. */
function typeOf(r: Run, path: string): string {
  const v = lookupLongValue(scopeOf(r.env), longId(path));
  if (!v.ok) throw new Error(`unbound ${path}`);
  return printSchemeIn(r.env, v.value.scheme);
}

function printed(r: Run, name: string): string {
  const b = r.bindings.find((x) => x.name === name);
  if (!b) throw new Error(`no binding ${name}`);
  return collapse(b.printed);
}

const STACK = sig(
  typeSpec('t', ["'a"]),
  valSpec('empty', "'a t"),
  valSpec('push', "'a * 'a t -> 'a t"),
  valSpec('pop', "'a t -> ('a * 'a t) option"),
);
const ORD = sig(typeSpec('t'), valSpec('compare', 't * t -> order'));

describe('the modules corpus program (modules.sml), with bodies replaced by their types', () => {
  const r = run([
    signatureDec('STACK', STACK),
    structureDec(
      'ListStack',
      struct(
        typeDec('t', ["'a"], "'a list"),
        valAnnot('empty', "'a list"),
        valAnnot('push', "'a * 'a list -> 'a list"),
        valAnnot('pop', "'a list -> ('a * 'a list) option"),
      ),
      { opaque: true, sig: sigVar('STACK') },
    ),
    signatureDec('ORD', ORD),
    functorDec(
      'MaxFn',
      { name: 'O', sig: sigVar('ORD') },
      struct(valAnnot('max', 'O.t * O.t -> O.t')),
    ),
    structureDec(
      'IntOrd',
      struct(typeDec('t', [], 'int'), valAnnot('compare', 'int * int -> order')),
      {
        opaque: false,
        sig: sigVar('ORD'),
      },
    ),
    structureDec('IntMax', app('MaxFn', strVar('IntOrd'))),
  ]);

  it('has no errors', () => {
    expect(r.w.diags.list).toEqual([]);
  });

  it('prints what SML/NJ prints for each declaration', () => {
    expect(printed(r, 'STACK')).toBe(
      "signature STACK = sig type 'a t val empty : 'a t val push : 'a * 'a t -> 'a t val pop : 'a t -> ('a * 'a t) option end",
    );
    expect(printed(r, 'ListStack')).toBe('structure ListStack : STACK');
    expect(printed(r, 'ORD')).toBe('signature ORD = sig type t val compare : t * t -> order end');
    expect(printed(r, 'MaxFn')).toBe(
      'functor MaxFn(O: sig type t val compare : t * t -> order end) : sig val max : O.t * O.t -> O.t end',
    );
    expect(printed(r, 'IntOrd')).toBe('structure IntOrd : ORD');
    expect(printed(r, 'IntMax')).toBe('structure IntMax : sig val max : O.t * O.t -> O.t end');
  });

  it('explains each match line by line', () => {
    expect(r.traces.map((t) => t.title)).toEqual([
      'signature STACK',
      'structure ListStack',
      'signature ORD',
      'functor MaxFn',
      'structure IntOrd',
      'structure IntMax',
    ]);
    const trace = (title: string) => r.traces.find((t) => t.title === title)?.lines;
    expect(trace('structure ListStack')?.slice(0, 7)).toEqual([
      "(1) 'a t = 'a list  [signature-type] ListStack defines t",
      "(2) empty : 'b t  [signature-spec] STACK requires empty",
      "(3) empty : 'b list  [substitute] from (1), (2): put in what the abstract types stand for",
      "(4) ListStack.empty : 'b list  [signature-match] from (3): ListStack defines it with the same type",
      "(5) push : 'c * 'c t -> 'c t  [signature-spec] STACK requires push",
      "(6) push : 'c * 'c list -> 'c list  [substitute] from (1), (5): put in what the abstract types stand for",
      "(7) ListStack.push : 'c * 'c list -> 'c list  [signature-match] from (6): ListStack defines it with the same type",
    ]);
    expect(trace('structure ListStack')?.[11]).toBe(
      "(12) ListStack.push : 'c * 'c ListStack.t -> 'c ListStack.t  [opaque] from (5): outside ListStack, only the signature is visible",
    );
    expect(trace('structure IntMax')).toEqual([
      '(1) O.t = int  [signature-type] IntOrd defines t',
      "(2) compare : O.t * O.t -> order  [signature-spec] MaxFn's parameter requires compare",
      '(3) compare : int * int -> order  [substitute] from (1), (2): put in what the abstract types stand for',
      '(4) IntOrd.compare : int * int -> order  [signature-match] from (3): IntOrd defines it with the same type',
      '(5) max : O.t * O.t -> O.t  [environment] max in the body of MaxFn',
      "(6) IntMax.max : IntOrd.t * IntOrd.t -> IntOrd.t  [functor-argument] from (1), (5): the parameter's types become the argument's",
    ]);
  });

  it("types of the structures' values", () => {
    expect(typeOf(r, 'ListStack.push')).toBe("'a * 'a ListStack.t -> 'a ListStack.t");
    expect(typeOf(r, 'IntOrd.compare')).toBe('IntOrd.t * IntOrd.t -> order');
    expect(typeOf(r, 'IntMax.max')).toBe('IntOrd.t * IntOrd.t -> IntOrd.t');
  });
});

describe('structures', () => {
  it('a datatype in a structure is printed with its path', () => {
    const r = run([
      structureDec(
        'T',
        struct(
          datatypeDec(
            'd',
            [],
            [
              ['A', null],
              ['B', 'int'],
            ],
          ),
          valVar('z', 'B'),
        ),
      ),
    ]);
    expect(typeOf(r, 'T.B')).toBe('int -> T.d');
    expect(printed(r, 'T')).toBe(
      'structure T : sig datatype d = A | B of int val z : int -> d end',
    );
  });

  it('a structure bound to another keeps the original types (W = V gives V.t)', () => {
    const r = run([
      structureDec('V', struct(typeDec('t', [], 'int'), valAnnot('x', 'int')), {
        opaque: true,
        sig: sig(typeSpec('t'), valSpec('x', 't')),
      }),
      structureDec('W', strVar('V')),
    ]);
    expect(typeOf(r, 'W.x')).toBe('V.t');
    expect(printed(r, 'V')).toBe('structure V : sig type t val x : t end');
  });

  it('abbreviations inside a structure show through', () => {
    const r = run([structureDec('S', struct(typeDec('t', [], 'int'), valAnnot('x', 'int')))]);
    expect(printed(r, 'S')).toBe('structure S : sig type t = int val x : int end');
  });

  it("open brings a structure's contents into scope", () => {
    const r = run([
      structureDec('T', struct(datatypeDec('d', [], [['A', null]]))),
      structureDec('U', struct(openDec('T'), valVar('a', 'A'))),
    ]);
    expect(r.w.diags.list).toEqual([]);
    // U contains everything T has, plus a.
    expect(typeOf(r, 'U.a')).toBe('T.d');
    expect(typeOf(r, 'U.A')).toBe('T.d');
  });

  it('local hides helper structures', () => {
    const r = run([
      localStr(
        [structureDec('Helper', struct(valAnnot('h', 'int')))],
        [structureDec('Pub', struct(valVar('x', 'Helper.h')))],
      ),
    ]);
    expect(r.env.structures.has('Helper')).toBe(false);
    expect(typeOf(r, 'Pub.x')).toBe('int');
  });

  it('nested structures and long paths', () => {
    const r = run([
      structureDec('A', struct(structureDec('B', struct(datatypeDec('e', [], [['C', null]]))))),
      structureDec('X', struct(valVar('c', 'A.B.C'))),
    ]);
    expect(typeOf(r, 'X.c')).toBe('A.B.e');
  });

  it('reports unbound structures and functors like SML/NJ', () => {
    const r = run([structureDec('A', strVar('Foo')), structureDec('B', app('F', struct()))]);
    expect(r.w.diags.list.map((d) => [d.code, d.smlnjMessage])).toEqual([
      ['UNBOUND_STRUCTURE', 'unbound structure: Foo'],
      ['UNBOUND_STRUCTURE', 'unbound functor: F'],
    ]);
  });

  it('exceptions in structures', () => {
    const r = run([structureDec('E', struct(exceptionDec('Bad', 'string')))]);
    expect(printed(r, 'E')).toBe('structure E : sig exception Bad of string end');
  });
});

describe('functors', () => {
  const MaxFn = functorDec(
    'MaxFn',
    { name: 'O', sig: sigVar('ORD') },
    struct(valAnnot('max', 'O.t * O.t -> O.t')),
  );

  it('reports an argument that does not match the parameter', () => {
    const r = run([
      signatureDec('ORD', ORD),
      MaxFn,
      structureDec('C', app('MaxFn', struct(typeDec('t', [], 'int')))),
      structureDec(
        'D',
        app('MaxFn', struct(typeDec('t', [], 'string'), valAnnot('compare', 'int * int -> order'))),
      ),
    ]);
    expect(r.w.diags.list.map((d) => [d.code, d.smlnjMessage])).toEqual([
      ['SIG_MISSING_VALUE', 'unmatched value specification: compare'],
      [
        'SIG_VALUE_TYPE',
        'value type in structure does not match signature spec\n    name: compare\n  spec:   string * string -> order\n  actual: int * int -> order',
      ],
    ]);
    expect(r.w.diags.list[0]?.message).toBe(
      "the argument of MaxFn does not define compare, which MaxFn's parameter requires",
    );
  });

  it('an anonymous argument puts its types in', () => {
    const r = run([
      signatureDec('ORD', ORD),
      functorDec(
        'F',
        { name: 'A', sig: sigVar('ORD') },
        struct(valVar('c', 'A.compare'), typeDec('u', [], 'A.t * A.t')),
      ),
      structureDec(
        'FJ',
        app(
          'F',
          struct(typeDec('t', [], 'string'), valAnnot('compare', 'string * string -> order')),
        ),
      ),
    ]);
    expect(r.w.diags.list).toEqual([]);
    expect(typeOf(r, 'FJ.c')).toBe('string * string -> order');
    expect(printed(r, 'FJ')).toBe(
      'structure FJ : sig val c : A.t * A.t -> order type u = string * string end',
    );
  });

  it('datatypes in a functor body are new at each application', () => {
    const K = functorDec(
      'K',
      { name: 'X', sig: sig(typeSpec('t')) },
      struct(
        datatypeDec('d', [], [['D', 'X.t']]),
        typeDec('u', [], 'X.t list'),
        valAnnot('z', 'u'),
      ),
    );
    const intArg = () => struct(typeDec('t', [], 'int'));
    const r = run([
      K,
      structureDec('K1', app('K', intArg())),
      structureDec('K2', app('K', intArg())),
    ]);
    expect(r.w.diags.list).toEqual([]);
    expect(typeOf(r, 'K1.D')).toBe('int -> K1.d');
    expect(typeOf(r, 'K2.D')).toBe('int -> K2.d');
    expect(typeOf(r, 'K1.z')).toBe('K1.u');
    const d1 = (r.env.structures.get('K1') as StructureEnv).types.get('d')?.tycon?.stamp;
    const d2 = (r.env.structures.get('K2') as StructureEnv).types.get('d')?.tycon?.stamp;
    expect(d1).not.toBe(d2);
  });

  it("types from a named argument show by the argument's name (x : IntElem.t)", () => {
    const r = run([
      functorDec('Box', { name: 'E', sig: sig(typeSpec('t')) }, struct(valAnnot('x', 'E.t'))),
      structureDec('IntElem', struct(typeDec('t', [], 'int'))),
      structureDec('IntBox', app('Box', strVar('IntElem'))),
      structureDec('Anon', app('Box', struct(typeDec('t', [], 'int')))),
    ]);
    expect(typeOf(r, 'IntBox.x')).toBe('IntElem.t');
    expect(typeOf(r, 'Anon.x')).toBe('int');
  });

  it('the opened parameter form: functor G (type t val x : t)', () => {
    const r = run([
      functorDec('G', [typeSpec('t'), valSpec('x', 't')], struct(valVar('y', 'x'))),
      structureDec('H', app('G', struct(typeDec('t', [], 'int'), valAnnot('x', 'int')))),
    ]);
    expect(r.w.diags.list).toEqual([]);
    expect(typeOf(r, 'H.y')).toBe('int');
  });

  it('opaque result signature: abstract types are new at each application', () => {
    const r = run([
      signatureDec('ORD', ORD),
      functorDec(
        'Wrap',
        { name: 'X', sig: sigVar('ORD') },
        struct(typeDec('t', [], 'X.t'), valVar('compare', 'X.compare')),
        { opaque: true, sig: sigVar('ORD') },
      ),
      structureDec(
        'W1',
        app(
          'Wrap',
          ascribed(
            struct(typeDec('t', [], 'int'), valAnnot('compare', 'int * int -> order')),
            sigVar('ORD'),
            false,
          ),
        ),
      ),
    ]);
    expect(r.w.diags.list).toEqual([]);
    expect(typeOf(r, 'W1.compare')).toBe('W1.t * W1.t -> order');
  });
});
