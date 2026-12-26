/**
 * The semantic objects of the module language and the operations on them:
 * type functions, realisations (what each abstract type of a signature
 * stands for), equality attributes and the "at least as general" test used
 * when a structure's value is matched against a `val` spec.
 *
 * Everything here is pure and works on the contract types (contracts/types.ts,
 * contracts/env.ts), so it can be tested on hand-built environments.
 */
import type { FunctorBinding, StructureEnv, TypeBinding, ValueBinding } from '../contracts/env.js';
import {
  type Scheme,
  type TypeAlias,
  type TyCon,
  type Type,
  type TyVarId,
  type VarType,
} from '../contracts/types.js';
import { mapEnv } from './env.js';

/** A type function `Λparams. body`: what a type name stands for. */
export interface TypeFn {
  readonly params: readonly TyVarId[];
  readonly body: Type;
  /**
   * When set, applying the function marks the result with this display name
   * (`int ListStack.t` rather than `int list`; see TypeAlias). Used for the
   * types of a transparently ascribed structure.
   */
  readonly display?: { readonly name: string; readonly path: readonly string[] };
}

/** Map from the stamp of an abstract (flexible) type constructor to what it stands for. */
export type Realisation = ReadonlyMap<number, TypeFn>;

// ---------------------------------------------------------------------------
// Traversals
// ---------------------------------------------------------------------------

/**
 * Rebuild a type bottom-up, letting `f` replace any node (applied after its
 * children). Display aliases are kept, with their arguments mapped too.
 */
export function mapType(t: Type, f: (u: Type) => Type): Type {
  switch (t.tag) {
    case 'var':
    case 'rigid':
      return f(t);
    case 'con': {
      const args = t.args.map((a) => mapType(a, f));
      const alias = mapAlias(t.alias, f);
      const same = alias === t.alias && args.every((a, i) => a === t.args[i]);
      return f(same ? t : withAlias({ tag: 'con', con: t.con, args }, alias));
    }
    case 'arrow': {
      const from = mapType(t.from, f);
      const to = mapType(t.to, f);
      const alias = mapAlias(t.alias, f);
      const same = alias === t.alias && from === t.from && to === t.to;
      return f(same ? t : withAlias({ tag: 'arrow', from, to }, alias));
    }
    case 'record': {
      const fields = t.fields.map((fd) => {
        const type = mapType(fd.type, f);
        return type === fd.type ? fd : { label: fd.label, type };
      });
      const alias = mapAlias(t.alias, f);
      const same = alias === t.alias && fields.every((fd, i) => fd === t.fields[i]);
      return f(same ? t : withAlias({ tag: 'record', fields, rest: t.rest }, alias));
    }
  }
}

function mapAlias(a: TypeAlias | undefined, f: (u: Type) => Type): TypeAlias | undefined {
  if (a === undefined) return undefined;
  const args = a.args.map((x) => mapType(x, f));
  return args.every((x, i) => x === a.args[i]) ? a : { ...a, args };
}

/**
 * Attach a display alias to a type (see TypeAlias). Type variables cannot
 * carry one, so they are returned unchanged.
 */
export function withAlias<T extends Type>(t: T, alias: TypeAlias | undefined): T {
  if (t.tag === 'var' || t.tag === 'rigid') return t;
  if (alias === undefined) {
    if (t.alias === undefined) return t;
    const { alias: _drop, ...rest } = t;
    return rest as T;
  }
  return { ...t, alias };
}

/** The type without its outermost display alias. */
export function stripAlias(t: Type): Type {
  return withAlias(t, undefined);
}

/** Replace type variables by types. */
export function substVars(t: Type, sub: ReadonlyMap<TyVarId, Type>): Type {
  if (sub.size === 0) return t;
  return mapType(t, (u) => (u.tag === 'var' ? (sub.get(u.id) ?? u) : u));
}

/** Visit every type constructor occurring in a type. */
export function forEachTyCon(t: Type, f: (c: TyCon) => void): void {
  switch (t.tag) {
    case 'var':
    case 'rigid':
      return;
    case 'con':
      f(t.con);
      for (const a of t.args) forEachTyCon(a, f);
      return;
    case 'arrow':
      forEachTyCon(t.from, f);
      forEachTyCon(t.to, f);
      return;
    case 'record':
      for (const fd of t.fields) forEachTyCon(fd.type, f);
      return;
  }
}

// ---------------------------------------------------------------------------
// Type functions
// ---------------------------------------------------------------------------

export function applyTypeFn(fn: TypeFn, args: readonly Type[]): Type {
  const sub = new Map<TyVarId, Type>();
  fn.params.forEach((p, i) => {
    const a = args[i];
    if (a !== undefined) sub.set(p, a);
  });
  const t = substVars(fn.body, sub);
  return fn.display ? withAlias(t, { name: fn.display.name, path: fn.display.path, args }) : t;
}

export function typeFnOf(b: TypeBinding): TypeFn {
  return { params: b.params, body: b.body };
}

/** If the function is `Λa1..an. (a1, ..., an) tc`, the constructor tc; otherwise null. */
export function etaTyCon(fn: TypeFn): TyCon | null {
  const b = fn.body;
  if (b.tag !== 'con' || b.args.length !== fn.params.length) return null;
  for (let i = 0; i < b.args.length; i++) {
    const a = b.args[i] as Type;
    if (a.tag !== 'var' || a.id !== fn.params[i]) return null;
  }
  return b.con;
}

/** The type function `Λa1..an. (a1, ..., an) tc` for a constructor, using the given parameter ids. */
/**
 * SML/NJ's error type, printed `[E]`: what a signature's type stands for when
 * the structure's type has the wrong number of parameters. Values whose spec
 * mentions it are still checked; it matches any type except a type variable
 * of the spec (so `'a -> 'a` does not match `'a -> 'a [E]`, as in SML/NJ).
 */
export const ERROR_STAMP = -2;

export function errorTypeFn(params: readonly TyVarId[]): TypeFn {
  return tyconFn(
    { name: '[E]', stamp: ERROR_STAMP, arity: params.length, path: [], equality: 'always' },
    params,
  );
}

export function tyconFn(tc: TyCon, params: readonly TyVarId[]): TypeFn {
  return {
    params,
    body: { tag: 'con', con: tc, args: params.map((id) => tvarOf(id)) },
  };
}

const tvarOf = (id: TyVarId): VarType => ({ tag: 'var', id, eq: false, overload: null });

/** Do two type functions denote the same function (same arity, equal bodies up to parameter names)? */
export function typeFnEquals(a: TypeFn, b: TypeFn): boolean {
  if (a.params.length !== b.params.length) return false;
  const sub = new Map<TyVarId, Type>();
  b.params.forEach((p, i) => sub.set(p, tvarOf(a.params[i] as TyVarId)));
  return sameType(a.body, substVars(b.body, sub));
}

/** Structural equality that ignores equality/overload flags on variables (they are ids). */
export function sameType(a: Type, b: Type): boolean {
  if (a.tag !== b.tag) return false;
  switch (a.tag) {
    case 'var':
      return b.tag === 'var' && a.id === b.id;
    case 'rigid':
      return b.tag === 'rigid' && a.id === b.id;
    case 'con':
      return (
        b.tag === 'con' &&
        a.con.stamp === b.con.stamp &&
        a.args.length === b.args.length &&
        a.args.every((x, i) => sameType(x, b.args[i] as Type))
      );
    case 'arrow':
      return b.tag === 'arrow' && sameType(a.from, b.from) && sameType(a.to, b.to);
    case 'record':
      return (
        b.tag === 'record' &&
        a.rest === b.rest &&
        a.fields.length === b.fields.length &&
        a.fields.every((f, i) => {
          const g = b.fields[i];
          return g !== undefined && f.label === g.label && sameType(f.type, g.type);
        })
      );
  }
}

// ---------------------------------------------------------------------------
// Realisation
// ---------------------------------------------------------------------------

export function realiseType(t: Type, phi: Realisation): Type {
  if (phi.size === 0) return t;
  return mapType(t, (u) => {
    if (u.tag !== 'con') return u;
    const fn = phi.get(u.con.stamp);
    if (!fn) return u;
    // A name the type was written with (`elem` for O.t) still names it.
    const r = applyTypeFn(fn, u.args);
    return u.alias !== undefined ? withAlias(r, u.alias) : r;
  });
}

/**
 * Schemes of `val` specs, by their `quantified` list, which is in the order
 * SML/NJ names the variables in when it prints the spec (see
 * smlnjTyVarOrder). Realising a scheme keeps the list.
 */
const SPEC_ORDER = new WeakSet<readonly TyVarId[]>();

/** A `val` spec's scheme, its variables in SML/NJ's order. */
export function specScheme(quantified: readonly TyVarId[], body: Type): Scheme {
  SPEC_ORDER.add(quantified);
  return { quantified, body };
}

/** Is this scheme a `val` spec's, to be printed with its variables named in order? */
export function isSpecScheme(s: Scheme): boolean {
  return SPEC_ORDER.has(s.quantified);
}

export function realiseScheme(s: Scheme, phi: Realisation): Scheme {
  const body = realiseType(s.body, phi);
  return body === s.body ? s : { quantified: s.quantified, body };
}

export function realiseValue(v: ValueBinding, phi: Realisation): ValueBinding {
  const scheme = realiseScheme(v.scheme, phi);
  return scheme === v.scheme ? v : { ...v, scheme };
}

export function realiseTypeBinding(b: TypeBinding, phi: Realisation): TypeBinding {
  const body = realiseType(b.body, phi);
  if (body === b.body) return b;
  const tycon = b.tycon === null ? null : etaTyCon({ params: b.params, body });
  return { ...b, body, tycon, constructors: tycon === null ? [] : b.constructors };
}

/**
 * `env` with `phi` applied to every type in it. `functor` realises the
 * functors declared inside it (an SML/NJ extension); without it they are
 * kept as they are.
 */
export function realiseEnv(
  env: StructureEnv,
  phi: Realisation,
  functor?: (f: FunctorBinding) => FunctorBinding,
): StructureEnv {
  if (phi.size === 0) return env;
  return mapEnv(env, {
    value: (v) => realiseValue(v, phi),
    type: (t) => realiseTypeBinding(t, phi),
    structure: (s) => realiseEnv(s, phi, functor),
    ...(functor && { functor }),
  });
}

/** Compose: first `inner`, then `outer`. */
export function composeRealisations(inner: Realisation, outer: Realisation): Realisation {
  const out = new Map<number, TypeFn>();
  for (const [s, fn] of inner) out.set(s, { params: fn.params, body: realiseType(fn.body, outer) });
  for (const [s, fn] of outer) if (!out.has(s)) out.set(s, fn);
  return out;
}

// ---------------------------------------------------------------------------
// Equality types
// ---------------------------------------------------------------------------

/**
 * Whether values of type `t` admit `=`. Type variables admit equality when
 * they are equality variables (''a), or when listed in `eqVars` (used for
 * datatype parameters, which are assumed to admit equality).
 */
export function admitsEquality(t: Type, eqVars: ReadonlySet<TyVarId> = new Set()): boolean {
  switch (t.tag) {
    case 'var':
      return t.eq || eqVars.has(t.id);
    case 'rigid':
      return t.eq;
    case 'con':
      switch (t.con.equality) {
        case 'always':
        case 'ref':
          return true;
        case 'never':
          return false;
        case 'ifArgs':
          return t.args.every((a) => admitsEquality(a, eqVars));
      }
      return false;
    case 'arrow':
      return false;
    case 'record':
      return t.fields.every((f) => admitsEquality(f.type, eqVars));
  }
}

/** Whether a type function admits equality (its parameters assumed to). */
export function typeFnAdmitsEquality(fn: TypeFn): boolean {
  return admitsEquality(fn.body, new Set(fn.params));
}

// ---------------------------------------------------------------------------
// Generality
// ---------------------------------------------------------------------------

export type GeneralityFailure =
  /** The two types differ at these parts. */
  | { readonly kind: 'shape'; readonly general: Type; readonly specific: Type }
  /** A polymorphic variable of `general` would have to stand for two different types. */
  | {
      readonly kind: 'two-types';
      readonly var: TyVarId;
      readonly first: Type;
      readonly second: Type;
    }
  /** An equality variable (''a) of `general` would have to stand for a non-equality type. */
  | { readonly kind: 'equality'; readonly var: TyVarId; readonly specific: Type };

export type GeneralityResult =
  | { readonly ok: true; readonly instance: ReadonlyMap<TyVarId, Type> }
  | { readonly ok: false; readonly failure: GeneralityFailure };

/**
 * Is `general` at least as general as `specific`? That is: is there a way to
 * replace the quantified variables of `general` by types so that its type
 * becomes exactly `specific`'s type, where `specific`'s own quantified
 * variables stay fixed (they may be anything, so they cannot be replaced)?
 *
 * This is the test SML applies to `val` specs: `fun id x = x` (type
 * 'a -> 'a) matches `val id : int -> int`, but `fun inc x = x + 1` does not
 * match `val inc : 'a -> 'a`.
 */
export function atLeastAsGeneral(general: Scheme, specific: Scheme): GeneralityResult {
  const quantified = new Set(general.quantified);
  const specificVars = new Set(specific.quantified);
  const inst = new Map<TyVarId, Type>();
  let failure: GeneralityFailure | null = null;

  const go = (g: Type, s: Type): boolean => {
    if (g.tag === 'var' && quantified.has(g.id)) {
      const prev = inst.get(g.id);
      if (prev !== undefined) {
        if (sameType(prev, s)) return true;
        failure = { kind: 'two-types', var: g.id, first: prev, second: s };
        return false;
      }
      if (g.eq && !admitsEquality(s)) {
        failure = { kind: 'equality', var: g.id, specific: s };
        return false;
      }
      inst.set(g.id, s);
      return true;
    }
    const fail = (): boolean => {
      failure = { kind: 'shape', general: g, specific: s };
      return false;
    };
    if (s.tag === 'con' && s.con.stamp === ERROR_STAMP)
      return g.tag === 'var' || g.tag === 'rigid' ? fail() : true;
    switch (g.tag) {
      case 'var':
        // A free (non-quantified) variable of `general` only matches itself.
        return s.tag === 'var' && s.id === g.id && !specificVars.has(s.id) ? true : fail();
      case 'rigid':
        return s.tag === 'rigid' && s.id === g.id ? true : fail();
      case 'con':
        if (s.tag !== 'con' || s.con.stamp !== g.con.stamp || s.args.length !== g.args.length)
          return fail();
        return g.args.every((a, i) => go(a, s.args[i] as Type));
      case 'arrow':
        if (s.tag !== 'arrow') return fail();
        return go(g.from, s.from) && go(g.to, s.to);
      case 'record':
        if (
          s.tag !== 'record' ||
          g.rest !== null ||
          s.rest !== null ||
          s.fields.length !== g.fields.length ||
          !g.fields.every((f, i) => f.label === s.fields[i]?.label)
        )
          return fail();
        return g.fields.every((f, i) => go(f.type, (s.fields[i] as { type: Type }).type));
    }
  };

  if (go(general.body, specific.body)) return { ok: true, instance: inst };
  return { ok: false, failure: failure as unknown as GeneralityFailure };
}

/** Same scheme up to renaming of quantified variables (each at least as general as the other). */
export function sameScheme(a: Scheme, b: Scheme): boolean {
  return atLeastAsGeneral(a, b).ok && atLeastAsGeneral(b, a).ok;
}
