/**
 * Semantic types: what the checker infers (as opposed to `TyExp`, what users
 * write).
 *
 * CONTRACT: shared by every part of the project. Change only through a "contract:" PR
 * (see CONTRIBUTING.md).
 *
 * Types are immutable values. Unification variables are identified by number;
 * the solver keeps the current substitution separately (see constraints.ts),
 * so a type captured in a trace line stays exactly as it was at that step.
 * Use `printType` / `TypeNamer` in ../types/print.ts to display them.
 */

export type TyVarId = number;

/**
 * A type constructor: `int`, `list`, a user datatype, an abstract type from an
 * opaque ascription.
 */
export interface TyCon {
  /** Unqualified name as printed: "int", "list", "tree". */
  readonly name: string;
  /**
   * Unique per declaration. Two datatypes named `tree` (one shadowing the
   * other) have different stamps and never unify. Built-ins use stamps < 100.
   */
  readonly stamp: number;
  readonly arity: number;
  /** Structure path used when printing, e.g. ["Seq"] for `Seq.t`. Empty at top level. */
  readonly path: readonly string[];
  /**
   * Whether values of this type admit `=`:
   * - "always": int, string, char, word, bool-like nullary datatypes
   * - "never": real, arrow types, abstract types without eqtype
   * - "ifArgs": list, option, tuples, most datatypes (equality iff the arguments admit it)
   * - "ref": refs and arrays admit equality whatever their argument
   */
  readonly equality: 'always' | 'never' | 'ifArgs' | 'ref';
}

/**
 * Overloading classes of the SML Basis (Definition appendix E). A variable
 * with a class may only be instantiated to one of the class's types; if
 * nothing forces it, it defaults (to int, or real for "real" ops).
 */
export type OverloadClass =
  /** `~`, `abs`: int, real (and other int/real types). */
  | 'realint'
  /** `div`, `mod`: int, word. */
  | 'wordint'
  /** `+`, `-`, `*`: int, word, real. */
  | 'num'
  /** `<`, `>`, `<=`, `>=`: int, word, real, char, string. */
  | 'numtxt';

/** A unification variable (shown to students as 'a, 'b, ... in the trace). */
export interface VarType {
  readonly tag: 'var';
  readonly id: TyVarId;
  /** Must be instantiated to an equality type (printed ''a). */
  readonly eq: boolean;
  /** Restricted to an overloading class, or null. */
  readonly overload: OverloadClass | null;
}

/**
 * A type variable written by the user in an annotation (`'a` in
 * `fun id (x : 'a) : 'a = x`). Inside its scope it is rigid: it unifies only
 * with itself. Scoping follows the Definition: an explicit tyvar is bound at
 * the innermost enclosing val/fun that contains it unless listed explicitly
 * (`val 'a f = ...`).
 */
export interface RigidType {
  readonly tag: 'rigid';
  readonly id: TyVarId;
  /** As written, with quotes: "'a", "''key". */
  readonly name: string;
  readonly eq: boolean;
}

/**
 * How SML/NJ displays a type that came from a type abbreviation or a
 * transparent signature: `itree` for `int tree` after `type itree = int
 * tree`, `IntOrd.t` for `int` after `structure IntOrd : ORD`, `int
 * ListStack.t` for `int list`.
 *
 * Display only. Unification and `typeEquals` ignore it; the type itself is
 * always the expanded one. Code that rebuilds a type (substitution,
 * realisation) keeps the alias and maps its `args` too, so `'a ListStack.t`
 * becomes `int ListStack.t` when 'a := int.
 */
export interface TypeAlias {
  /** The abbreviation's name: "itree", "t". */
  readonly name: string;
  /** Structure path, outermost first: ["IntOrd"]. Empty at top level. */
  readonly path: readonly string[];
  /** Arguments as written: [int] for `int ListStack.t`. */
  readonly args: readonly Type[];
}

export interface ConType {
  readonly tag: 'con';
  readonly con: TyCon;
  readonly args: readonly Type[];
  /** Display name when this type was written through an abbreviation (see TypeAlias). */
  readonly alias?: TypeAlias;
}

export interface ArrowType {
  readonly tag: 'arrow';
  readonly from: Type;
  readonly to: Type;
  /** Display name when this type was written through an abbreviation (see TypeAlias). */
  readonly alias?: TypeAlias;
}

/**
 * Records, tuples and unit. A tuple `a * b` is the record {1: a, 2: b}; unit
 * is the record with no fields. Fields are kept sorted in SML label order
 * (numeric labels numerically, then alphanumeric ones).
 *
 * `rest` is non-null only for a record whose full set of fields is still
 * unknown (flexible record patterns, `#label` selectors); it must be resolved
 * by the end of the enclosing declaration or it is an error.
 */
export interface RecordType {
  readonly tag: 'record';
  readonly fields: readonly RecordField[];
  readonly rest: TyVarId | null;
  /** Display name when this type was written through an abbreviation (see TypeAlias). */
  readonly alias?: TypeAlias;
}

export interface RecordField {
  readonly label: string;
  readonly type: Type;
}

export type Type = VarType | RigidType | ConType | ArrowType | RecordType;

/** `forall quantified . body`. Monomorphic types have no quantified variables. */
export interface Scheme {
  readonly quantified: readonly TyVarId[];
  readonly body: Type;
}

// ---------------------------------------------------------------------------
// Smart constructors and helpers. Pure functions; safe to use anywhere.
// ---------------------------------------------------------------------------

export const tvar = (id: TyVarId, eq = false, overload: OverloadClass | null = null): VarType => ({
  tag: 'var',
  id,
  eq,
  overload,
});

export const rigid = (id: TyVarId, name: string): RigidType => ({
  tag: 'rigid',
  id,
  name,
  eq: name.startsWith("''"),
});

export const con = (c: TyCon, args: readonly Type[] = []): ConType => ({
  tag: 'con',
  con: c,
  args,
});

export const arrow = (from: Type, to: Type): ArrowType => ({ tag: 'arrow', from, to });

/** Curried arrow: arrows(a, b, c) = a -> b -> c. */
export function arrows(first: Type, ...rest: Type[]): Type {
  const all = [first, ...rest];
  let result = all[all.length - 1] as Type;
  for (let i = all.length - 2; i >= 0; i--) result = arrow(all[i] as Type, result);
  return result;
}

/** Compare labels in SML order: numeric labels first (numerically), then by string. */
export function compareLabels(a: string, b: string): number {
  const na = /^[1-9][0-9]*$/.test(a);
  const nb = /^[1-9][0-9]*$/.test(b);
  if (na && nb) return Number(a) - Number(b);
  if (na) return -1;
  if (nb) return 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

export function record(fields: readonly RecordField[], rest: TyVarId | null = null): RecordType {
  return {
    tag: 'record',
    fields: [...fields].sort((x, y) => compareLabels(x.label, y.label)),
    rest,
  };
}

/** `a * b * c`. With one element returns it unchanged; with none returns unit. */
export function tuple(elems: readonly Type[]): Type {
  if (elems.length === 1) return elems[0] as Type;
  return record(elems.map((type, i) => ({ label: String(i + 1), type })));
}

export const unitType: RecordType = { tag: 'record', fields: [], rest: null };

/** True for a closed record whose labels are exactly 1..n with n >= 2. */
export function isTupleRecord(t: RecordType): boolean {
  if (t.rest !== null || t.fields.length < 2) return false;
  return t.fields.every((f, i) => f.label === String(i + 1));
}

export const monoScheme = (body: Type): Scheme => ({ quantified: [], body });

/** Ids of all unification variables occurring in a type, in left-to-right order, without duplicates. */
export function freeVars(t: Type, acc: TyVarId[] = []): TyVarId[] {
  switch (t.tag) {
    case 'var':
      if (!acc.includes(t.id)) acc.push(t.id);
      return acc;
    case 'rigid':
      return acc;
    case 'con':
      for (const a of t.args) freeVars(a, acc);
      return acc;
    case 'arrow':
      freeVars(t.from, acc);
      freeVars(t.to, acc);
      return acc;
    case 'record':
      for (const f of t.fields) freeVars(f.type, acc);
      if (t.rest !== null && !acc.includes(t.rest)) acc.push(t.rest);
      return acc;
  }
}

/** Structural equality of two types (no substitution applied). */
export function typeEquals(a: Type, b: Type): boolean {
  if (a.tag !== b.tag) return false;
  switch (a.tag) {
    case 'var':
      return a.id === (b as VarType).id;
    case 'rigid':
      return a.id === (b as RigidType).id;
    case 'con': {
      const bc = b as ConType;
      return (
        a.con.stamp === bc.con.stamp &&
        a.args.length === bc.args.length &&
        a.args.every((x, i) => typeEquals(x, bc.args[i] as Type))
      );
    }
    case 'arrow': {
      const ba = b as ArrowType;
      return typeEquals(a.from, ba.from) && typeEquals(a.to, ba.to);
    }
    case 'record': {
      const br = b as RecordType;
      return (
        a.rest === br.rest &&
        a.fields.length === br.fields.length &&
        a.fields.every((f, i) => {
          const g = br.fields[i] as RecordField;
          return f.label === g.label && typeEquals(f.type, g.type);
        })
      );
    }
  }
}
