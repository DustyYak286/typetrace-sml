/**
 * Test helpers: build module ASTs and environments by hand (the parser for
 * modules is separate; these tests do not depend on it).
 */
import type {
  Dec,
  FunctorDec,
  Ident,
  LocalStrDec,
  LongId,
  Pat,
  SigExp,
  SignatureDec,
  Spec,
  StrDec,
  StrExp,
  StructureDec,
  TyExp,
  TyVarExp,
} from '../../src/contracts/ast.js';
import type { Env, StructureEnv, TypeBinding, ValueBinding } from '../../src/contracts/env.js';
import { emptyEnv } from '../../src/contracts/env.js';
import { con, unitType, type Scheme, type TyCon } from '../../src/contracts/types.js';
import { TYCONS } from '../../src/types/builtins.js';
import { parseTypeTerm, type TypeTerm } from '../../src/types/term.js';
import { Diagnostics } from '../../src/modules/diag.js';
import { EnvBuilder, scopeOf, type Scope } from '../../src/modules/env.js';
import { counterSupply, type Supply } from '../../src/modules/supply.js';
import { elabTy, implicitTyVars } from '../../src/modules/tyexp.js';
import { tyconFn } from '../../src/modules/semantics.js';

let nextId = 0;
const sp = { start: 0, end: 0 };
const node = () => ({ id: nextId++, span: sp });

export const ident = (name: string): Ident => ({ kind: 'Ident', name, ...node() });

export function longId(text: string): LongId {
  const parts = text.split('.');
  return {
    kind: 'LongId',
    qualifiers: parts.slice(0, -1),
    name: parts[parts.length - 1] as string,
    ...node(),
  };
}

const tyvarExp = (name: string): TyVarExp => ({ kind: 'TyVarExp', name, ...node() });

function termToTyExp(t: TypeTerm): TyExp {
  switch (t.k) {
    case 'var':
      return tyvarExp(t.name);
    case 'con':
      return {
        kind: 'TyConExp',
        args: t.args.map(termToTyExp),
        con: longId([...t.path, t.name].join('.')),
        ...node(),
      };
    case 'arrow':
      return { kind: 'ArrowTyExp', from: termToTyExp(t.from), to: termToTyExp(t.to), ...node() };
    case 'tuple':
      return { kind: 'TupleTyExp', elems: t.elems.map(termToTyExp), ...node() };
    case 'record':
      if (t.fields.length === 0)
        return { kind: 'TyConExp', args: [], con: longId('unit'), ...node() };
      return {
        kind: 'RecordTyExp',
        fields: t.fields.map((f) => ({ label: ident(f.label), ty: termToTyExp(f.type) })),
        ...node(),
      };
  }
}

/** A written type, e.g. ty("'a * 'a t -> 'a t"). */
export const ty = (src: string): TyExp => termToTyExp(parseTypeTerm(src));

const tyvars = (params: string[]) => params.map(tyvarExp);

// Specs ----------------------------------------------------------------------

export const valSpec = (name: string, t: string): Spec => ({
  kind: 'ValSpec',
  items: [{ name: ident(name), ty: ty(t) }],
  ...node(),
});

export const typeSpec = (name: string, params: string[] = [], def: string | null = null): Spec => ({
  kind: 'TypeSpec',
  items: [{ tyvars: tyvars(params), name: ident(name), def: def === null ? null : ty(def) }],
  ...node(),
});

export const eqtypeSpec = (name: string, params: string[] = []): Spec => ({
  kind: 'EqTypeSpec',
  items: [{ tyvars: tyvars(params), name: ident(name) }],
  ...node(),
});

export const datatypeSpec = (
  name: string,
  params: string[],
  cons: [string, string | null][],
): Spec => ({
  kind: 'DatatypeSpec',
  bindings: [
    {
      kind: 'DatBind',
      tyvars: tyvars(params),
      name: ident(name),
      constructors: cons.map(([c, arg]) => ({
        kind: 'ConBind',
        name: ident(c),
        opPrefixed: false,
        arg: arg === null ? null : ty(arg),
        ...node(),
      })),
      ...node(),
    },
  ],
  ...node(),
});

export const exceptionSpec = (name: string, arg: string | null = null): Spec => ({
  kind: 'ExceptionSpec',
  items: [{ name: ident(name), arg: arg === null ? null : ty(arg) }],
  ...node(),
});

export const structureSpec = (name: string, s: SigExp): Spec => ({
  kind: 'StructureSpec',
  items: [{ name: ident(name), sig: s }],
  ...node(),
});

export const includeSpec = (...sigs: SigExp[]): Spec => ({ kind: 'IncludeSpec', sigs, ...node() });

export const sharingType = (...names: string[]): Spec => ({
  kind: 'SharingSpec',
  typeSharing: true,
  names: names.map(longId),
  ...node(),
});

export const sharingStr = (...names: string[]): Spec => ({
  kind: 'SharingSpec',
  typeSharing: false,
  names: names.map(longId),
  ...node(),
});

export const sig = (...specs: Spec[]): SigExp => ({ kind: 'SigSigExp', specs, ...node() });

export const sigVar = (name: string): SigExp => ({
  kind: 'VarSigExp',
  name: ident(name),
  ...node(),
});

export const where = (s: SigExp, ...cs: [string[], string, string][]): SigExp => ({
  kind: 'WhereSigExp',
  sig: s,
  constraints: cs.map(([params, name, def]) => ({
    tyvars: tyvars(params),
    name: longId(name),
    ty: ty(def),
  })),
  ...node(),
});

// Environments ---------------------------------------------------------------

const prim = (tc: TyCon, supply: Supply): TypeBinding => {
  const fn = tyconFn(
    tc,
    Array.from({ length: tc.arity }, () => supply.freshVar()),
  );
  return { params: fn.params, body: fn.body, tycon: tc, constructors: [], origin: null };
};

/** A top-level environment with the Basis types (no values needed for these tests). */
export function basisEnv(supply: Supply): Env {
  const types = new Map<string, TypeBinding>();
  for (const name of [
    'int',
    'real',
    'string',
    'char',
    'word',
    'bool',
    'list',
    'option',
    'order',
    'ref',
    'exn',
  ] as const)
    types.set(name, prim(TYCONS[name], supply));
  types.set('unit', { params: [], body: unitType, tycon: null, constructors: [], origin: null });
  types.set('bool', { ...prim(TYCONS.bool, supply), constructors: ['false', 'true'] });
  const values = new Map<string, ValueBinding>();
  for (const c of ['false', 'true'])
    values.set(c, {
      scheme: { quantified: [], body: con(TYCONS.bool) },
      status: 'con',
      origin: null,
      siblings: ['false', 'true'],
    });
  return { ...emptyEnv, types, values };
}

export interface World {
  readonly supply: Supply;
  readonly diags: Diagnostics;
  env: Env;
  readonly scope: () => Scope;
  /** A scheme from a type string, with every type variable quantified. */
  readonly scheme: (t: string, inner?: StructureEnv) => Scheme;
}

export function world(): World {
  const supply = counterSupply();
  const diags = new Diagnostics();
  const w: World = {
    supply,
    diags,
    env: basisEnv(supply),
    scope: () => scopeOf(w.env),
    scheme: (t, inner) => {
      const tv = implicitTyVars();
      const scope = inner ? scopeOf(w.env, inner) : scopeOf(w.env);
      const body = elabTy(ty(t), scope, tv, supply, diags);
      return { quantified: [...tv.vars.values()].map((v) => v.id), body };
    },
  };
  return w;
}

/** A structure built from type definitions and value types written as text. */
export function structure(
  w: World,
  path: string[],
  spec: {
    types?: [string, string[], string][];
    datatypes?: [string, string[], [string, string | null][]][];
    values?: [string, string][];
    exns?: [string, string | null][];
    structures?: [string, StructureEnv][];
  },
): StructureEnv {
  const b = new EnvBuilder();
  const scope = () => scopeOf(w.env, b.build());
  for (const [name, params, def] of spec.types ?? []) {
    const tv = implicitTyVars();
    const vars = params.map((p) => {
      const v = { tag: 'var' as const, id: w.supply.freshVar(), eq: false, overload: null };
      tv.vars.set(p, v);
      return v;
    });
    const body = elabTy(ty(def), scope(), tv, w.supply, w.diags);
    b.setType(name, {
      params: vars.map((v) => v.id),
      body,
      tycon: null,
      constructors: [],
      origin: null,
    });
  }
  for (const [name, params, cons] of spec.datatypes ?? []) {
    const tc: TyCon = {
      name,
      stamp: w.supply.freshStamp(),
      arity: params.length,
      path,
      equality: 'ifArgs',
    };
    const tb = prim(tc, w.supply);
    b.setType(name, { ...tb, constructors: cons.map(([c]) => c) });
    for (const [c, arg] of cons) {
      const tv = implicitTyVars();
      params.forEach((p, i) =>
        tv.vars.set(p, { tag: 'var', id: tb.params[i] as number, eq: false, overload: null }),
      );
      const result = tb.body;
      const t =
        arg === null
          ? result
          : {
              tag: 'arrow' as const,
              from: elabTy(ty(arg), scope(), tv, w.supply, w.diags),
              to: result,
            };
      const v: ValueBinding = {
        scheme: { quantified: tb.params, body: t },
        status: 'con',
        origin: null,
        siblings: cons.map(([n]) => n),
      };
      b.setValue(c, v);
    }
  }
  for (const [name, t] of spec.values ?? [])
    b.setValue(name, {
      scheme: w.scheme(t, b.build()),
      status: 'var',
      origin: null,
      siblings: null,
    });
  for (const [name, arg] of spec.exns ?? [])
    b.setValue(name, {
      scheme: w.scheme(arg === null ? 'exn' : `${arg} -> exn`, b.build()),
      status: 'exn',
      origin: null,
      siblings: null,
    });
  for (const [name, s] of spec.structures ?? []) b.setStructure(name, s);
  return b.build();
}

// Structure-level declarations --------------------------------------------------

export const varPat = (name: string): Pat => ({
  kind: 'VarPat',
  name: longId(name),
  opPrefixed: false,
  ...node(),
});

/** `val name = (dummy : ty)`: the fake core takes the type from the annotation. */
export const valAnnot = (name: string, t: string): Dec => ({
  kind: 'ValDec',
  tyvars: [],
  bindings: [
    {
      kind: 'ValBind',
      rec: false,
      pat: varPat(name),
      exp: {
        kind: 'AnnotExp',
        exp: { kind: 'TupleExp', elems: [], ...node() },
        ty: ty(t),
        ...node(),
      },
      ...node(),
    },
  ],
  ...node(),
});

/** `val name = other` (other may be qualified: `O.compare`). */
export const valVar = (name: string, other: string): Dec => ({
  kind: 'ValDec',
  tyvars: [],
  bindings: [
    {
      kind: 'ValBind',
      rec: false,
      pat: varPat(name),
      exp: { kind: 'VarExp', name: longId(other), opPrefixed: false, ...node() },
      ...node(),
    },
  ],
  ...node(),
});

export const typeDec = (name: string, params: string[], def: string): Dec => ({
  kind: 'TypeDec',
  bindings: [
    { kind: 'TypBind', tyvars: tyvars(params), name: ident(name), ty: ty(def), ...node() },
  ],
  ...node(),
});

export const datatypeDec = (
  name: string,
  params: string[],
  cons: [string, string | null][],
): Dec => {
  const spec = datatypeSpec(name, params, cons) as Extract<Spec, { kind: 'DatatypeSpec' }>;
  return { kind: 'DatatypeDec', bindings: spec.bindings, withtype: [], ...node() };
};

export const exceptionDec = (name: string, arg: string | null = null): Dec => ({
  kind: 'ExceptionDec',
  bindings: [{ kind: 'ExNew', name: ident(name), arg: arg === null ? null : ty(arg), ...node() }],
  ...node(),
});

export const openDec = (...names: string[]): Dec => ({
  kind: 'OpenDec',
  structures: names.map(longId),
  ...node(),
});

export const struct = (...decs: StrDec[]): StrExp => ({ kind: 'StructStrExp', decs, ...node() });

export const strVar = (name: string): StrExp => ({
  kind: 'VarStrExp',
  name: longId(name),
  ...node(),
});

export const ascribed = (str: StrExp, s: SigExp, opaque: boolean): StrExp => ({
  kind: 'AscribedStrExp',
  str,
  sig: s,
  opaque,
  ...node(),
});

export const app = (functor: string, arg: StrExp): StrExp => ({
  kind: 'FunctorAppStrExp',
  functor: ident(functor),
  arg,
  ...node(),
});

export const structureDec = (
  name: string,
  str: StrExp,
  ascription: { opaque: boolean; sig: SigExp } | null = null,
): StructureDec => ({
  kind: 'StructureDec',
  bindings: [{ kind: 'StrBind', name: ident(name), ascription, str, ...node() }],
  ...node(),
});

export const localStr = (locals: StrDec[], body: StrDec[]): LocalStrDec => ({
  kind: 'LocalStrDec',
  locals,
  body,
  ...node(),
});

export const signatureDec = (name: string, s: SigExp): SignatureDec => ({
  kind: 'SignatureDec',
  bindings: [{ name: ident(name), sig: s }],
  ...node(),
});

export const functorDec = (
  name: string,
  param: { name: string; sig: SigExp } | Spec[],
  body: StrExp,
  ascription: { opaque: boolean; sig: SigExp } | null = null,
): FunctorDec => ({
  kind: 'FunctorDec',
  bindings: [
    {
      kind: 'FunctorBind',
      name: ident(name),
      param: Array.isArray(param)
        ? { kind: 'Opened', specs: param }
        : { kind: 'Named', name: ident(param.name), sig: param.sig },
      ascription,
      body,
      ...node(),
    },
  ],
  ...node(),
});
