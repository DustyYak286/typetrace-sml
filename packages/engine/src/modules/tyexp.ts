/**
 * Elaborating written types (TyExp) in signatures and functor parameters.
 *
 * The core elaborator has its own version for annotations; this one
 * resolves names through a module Scope (signature specs seen so far, then
 * the enclosing environment) and binds the type variables of `val` specs.
 */
import type { LongId, TyExp } from '../contracts/ast.js';
import type { StructureEnv, TypeBinding } from '../contracts/env.js';
import { record, tuple, type Type, type TyVarId, type VarType } from '../contracts/types.js';
import type { Diagnostics } from './diag.js';
import { lookupLongType, type Scope } from './env.js';
import { applyTypeFn, typeFnOf, withAlias } from './semantics.js';
import type { Supply } from './supply.js';

/** How type variables in a written type are treated. */
export interface TyVarEnv {
  readonly vars: Map<string, VarType>;
  /**
   * `implicit`: an unknown 'a is bound on first sight (val specs, where every
   * variable is implicitly quantified). `strict`: it is an error (type and
   * datatype definitions, whose variables must be parameters).
   */
  readonly mode: 'implicit' | 'strict';
  /** What the variables are for, in error messages: "type declaration". */
  readonly what: string;
}

export const implicitTyVars = (): TyVarEnv => ({
  vars: new Map(),
  mode: 'implicit',
  what: 'specification',
});

export function strictTyVars(params: readonly [string, VarType][], what: string): TyVarEnv {
  return { vars: new Map(params), mode: 'strict', what };
}

export const tyvarType = (id: TyVarId, name: string): VarType => ({
  tag: 'var',
  id,
  eq: name.startsWith("''"),
  overload: null,
});

export function longIdText(id: LongId): string {
  return [...id.qualifiers, id.name].join('.');
}

/** Resolve a type name, reporting unbound names. Returns undefined when unbound. */
export function resolveTypeName(
  scope: Scope,
  id: LongId,
  diags: Diagnostics,
): TypeBinding | undefined {
  const r = lookupLongType(scope, id);
  if (r.ok) return r.value;
  if (r.structure) {
    diags.add({
      code: 'UNBOUND_STRUCTURE',
      span: id.span,
      message: `There is no structure named ${r.missing}`,
      detail: `The type ${longIdText(id)} refers to a structure ${r.missing}, but no structure with that name is defined at this point.`,
      smlnj: `unbound structure: ${r.missing} in path ${longIdText(id)}`,
    });
  } else {
    diags.add({
      code: 'UNBOUND_TYPE',
      span: id.span,
      message: `There is no type named ${longIdText(id)}`,
      detail: `${longIdText(id)} is used as a type, but no type with that name is defined at this point.`,
      smlnj:
        id.qualifiers.length === 0
          ? `unbound type constructor: ${id.name}`
          : `unbound type constructor: ${id.name} in path ${longIdText(id)}`,
    });
  }
  return undefined;
}

/**
 * Where each type abbreviation declared in a structure was declared (`["A"]`
 * for `structure A = struct type u = int end`): SML/NJ's messages name an
 * abbreviation by it (`A.u`), however it was written.
 */
const DEFINED_IN = new WeakMap<TypeBinding, readonly string[]>();

/** Note where the abbreviations `delta` binds were declared (a structure body at `path`). */
export function noteAbbreviations(delta: StructureEnv, path: readonly string[]): void {
  if (path.length === 0) return;
  for (const b of delta.types.values())
    if (b.tycon === null && !DEFINED_IN.has(b)) DEFINED_IN.set(b, path);
}

/**
 * The internal names SML/NJ 110.99.3 gives some Basis types in its messages
 * (`type constructor Assembly.option given 2 arguments, wants 1`), by the
 * name written. Other Basis types are named as written.
 */
const BASIS_TYCON_NAMES: Readonly<Record<string, string>> = {
  option: 'Assembly.option',
  order: 'Order.order',
  'Option.option': 'Assembly.option',
  'General.order': 'Order.order',
  'Bool.bool': 'bool',
  'List.list': 'list',
  'Int.int': 'IntImp.int',
  'Real.real': 'Real64Imp.real',
  'Math.real': 'Math64Common.real',
  'Word.word': 'WordImp.word',
  'String.string': 'StringImp.string',
};

/**
 * How SML/NJ names a type constructor in its messages: by where it was
 * defined (`A.t`, also when written `t` after `open A`), a Basis type by its
 * internal name (`Assembly.option`).
 */
export function smlnjTyconName(b: TypeBinding, written: LongId): string {
  const text = longIdText(written);
  // Basis bindings have no origin.
  if (b.origin === null) return BASIS_TYCON_NAMES[text] ?? text;
  if (b.tycon !== null)
    return b.tycon.path.length > 0 ? [...b.tycon.path, b.tycon.name].join('.') : text;
  const at = DEFINED_IN.get(b);
  return at ? [...at, written.name].join('.') : text;
}

/**
 * The type a TyExp denotes. Unbound names and arity errors are reported and
 * replaced by a fresh type variable so elaboration can continue.
 */
export function elabTy(
  ty: TyExp,
  scope: Scope,
  tyvars: TyVarEnv,
  supply: Supply,
  diags: Diagnostics,
): Type {
  const go = (t: TyExp): Type => {
    switch (t.kind) {
      case 'TyVarExp': {
        const known = tyvars.vars.get(t.name);
        if (known) return known;
        const v = tyvarType(supply.freshVar(), t.name);
        if (tyvars.mode === 'strict') {
          diags.add({
            code: 'UNBOUND_TYPE',
            span: t.span,
            message: `The type variable ${t.name} is not a parameter here`,
            detail: `In a ${tyvars.what}, every type variable on the right of = must be one of the parameters written before the type's name.`,
            smlnj: `unbound type variable in type declaration: ${t.name}`,
          });
        }
        tyvars.vars.set(t.name, v);
        return v;
      }
      case 'TyConExp': {
        const args = t.args.map(go);
        const b = resolveTypeName(scope, t.con, diags);
        if (!b) return { tag: 'var', id: supply.freshVar(), eq: false, overload: null };
        if (b.params.length !== args.length) {
          diags.add({
            code: 'TYPE_ARITY',
            span: t.span,
            message: `${longIdText(t.con)} takes ${plural(b.params.length, 'type argument')}, but ${args.length} ${args.length === 1 ? 'is' : 'are'} given`,
            detail: arityDetail(longIdText(t.con), b.params.length),
            smlnj: `type constructor ${smlnjTyconName(b, t.con)} given ${args.length} arguments, wants ${b.params.length}`,
          });
          return { tag: 'var', id: supply.freshVar(), eq: false, overload: null };
        }
        const expanded = applyTypeFn(typeFnOf(b), args);
        // A name that abbreviates another type is displayed by that name (SML/NJ does).
        return b.tycon === null
          ? withAlias(expanded, { name: t.con.name, path: t.con.qualifiers, args })
          : expanded;
      }
      case 'TupleTyExp':
        return tuple(t.elems.map(go));
      case 'RecordTyExp':
        return record(t.fields.map((f) => ({ label: f.label.name, type: go(f.ty) })));
      case 'ArrowTyExp':
        return { tag: 'arrow', from: go(t.from), to: go(t.to) };
    }
  };
  return go(ty);
}

/**
 * The type variables of a written type, in the order SML/NJ numbers them,
 * which is the order it names them in when it prints the spec: `val f : 'b
 * -> 'a` prints as `'a -> 'b`, `val h : 'z * 'a -> 'z` as `'b * 'a -> 'b`,
 * `val v : 'b list * 'a -> 'c * 'b` as `'c list * 'a -> 'b * 'c`. SML/NJ
 * collects them right to left (an arrow's result, then its argument; a
 * tuple's last component first), putting the variables of each part that
 * are new in front of what it has, in the part's order.
 */
export function smlnjTyVarOrder(ty: TyExp): string[] {
  const add = (part: readonly string[], acc: readonly string[]): string[] => [
    ...part.filter((v) => !acc.includes(v)),
    ...acc,
  ];
  const parts = (ts: readonly TyExp[]): string[] =>
    ts.reduceRight<string[]>((acc, t) => add(go(t), acc), []);
  const go = (t: TyExp): string[] => {
    switch (t.kind) {
      case 'TyVarExp':
        return [t.name];
      case 'TyConExp':
        return parts(t.args);
      case 'TupleTyExp':
        return parts(t.elems);
      case 'RecordTyExp':
        return parts(t.fields.map((f) => f.ty));
      case 'ArrowTyExp':
        return parts([t.from, t.to]);
    }
  };
  return go(ty);
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function arityDetail(name: string, want: number): string {
  if (want === 0) return `${name} is a plain type, written without arguments.`;
  if (want === 1) return `${name} needs one type written before it, as in int ${name}.`;
  return `${name} needs ${want} types written before it in parentheses, as in (int, string) ${name}.`;
}
