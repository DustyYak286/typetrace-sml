/**
 * The substitution and the unifier.
 *
 * Types are immutable; unification variables are bound here, in a separate
 * substitution, and every binding is logged with the constraint that caused
 * it (the solver log the explainer walks to explain errors). A unification that fails
 * keeps the bindings it made before the clash, as SML/NJ's does: unifying
 * 'a * 'a with real * int binds 'a to real, and later code sees that.
 *
 * Generalization uses levels: each variable records the let-depth at which it
 * was created, binding a variable lowers the levels of the variables it is
 * bound to, and a binding generalizes exactly the variables deeper than its
 * own level.
 */
import type { Binding, ConstraintId, RawClash } from '../contracts/constraints.js';
import {
  arrow,
  con,
  record,
  tvar,
  type OverloadClass,
  type RecordField,
  type RecordType,
  type RigidType,
  type TyCon,
  type Type,
  type TypeAlias,
  type TyVarId,
  type VarType,
} from '../contracts/types.js';
import { INTEGER_TYCONS, TYCONS, WORD_TYCONS } from '../types/builtins.js';

export type UnifyResult =
  | { readonly ok: true; readonly bindings: readonly Binding[] }
  | { readonly ok: false; readonly clash: RawClash; readonly bindings: readonly Binding[] };

/** Level of variables that belong to a generalized scheme. */
export const GENERIC_LEVEL = Number.MAX_SAFE_INTEGER;

/**
 * The types of each overloading class, as SML/NJ has them: every integer type
 * (int, IntInf.int, Int32.int, Int64.int), every word type (word, Word8.word,
 * ...), real, char and string. The first is the default.
 */
const CLASS_MEMBERS: Readonly<Record<OverloadClass, readonly TyCon[]>> = {
  realint: [...INTEGER_TYCONS, TYCONS.real],
  wordint: [...INTEGER_TYCONS, ...WORD_TYCONS],
  num: [...INTEGER_TYCONS, ...WORD_TYCONS, TYCONS.real],
  numtxt: [...INTEGER_TYCONS, ...WORD_TYCONS, TYCONS.real, TYCONS.char, TYCONS.string],
};

/** An int or word literal's type: one of the integer types, or one of the word types. */
export type LiteralKind = 'int' | 'word';

const LITERAL_MEMBERS: Readonly<Record<LiteralKind, readonly TyCon[]>> = {
  int: INTEGER_TYCONS,
  word: WORD_TYCONS,
};

/** The types an overloaded variable may still become. */
export function overloadMembers(cls: OverloadClass, eq: boolean): TyCon[] {
  return CLASS_MEMBERS[cls].filter((c) => !eq || c.equality !== 'never');
}

/** The default type of an overloading class (SML/NJ: int for all of these). */
export function overloadDefault(cls: OverloadClass, eq: boolean): TyCon {
  return overloadMembers(cls, eq)[0] ?? TYCONS.int;
}

/** A type constant: a type constructor without arguments (`int`, `string`, `unit`). */
export function isTypeConstant(t: Type): boolean {
  return (
    (t.tag === 'con' && t.args.length === 0) ||
    (t.tag === 'record' && t.fields.length === 0 && t.rest === null)
  );
}

/**
 * The class of a variable that is in both classes (or in one, when the other
 * variable has none): the narrower one, or null for realint and wordint,
 * which share only int.
 */
function narrowerClass(a: OverloadClass | null, b: OverloadClass | null): OverloadClass | null {
  if (a === null) return b;
  if (b === null) return a;
  const within = (x: OverloadClass, y: OverloadClass) =>
    CLASS_MEMBERS[x].every((c) => CLASS_MEMBERS[y].includes(c));
  if (within(a, b)) return a;
  if (within(b, a)) return b;
  return null;
}

class Failure {
  constructor(readonly clash: RawClash) {}
}

interface TrailEntry {
  readonly kind: 'bind' | 'level' | 'eq-row';
  readonly id: TyVarId;
  readonly oldLevel?: number;
}

export class Solver {
  private nextId: number;
  private readonly subst = new Map<TyVarId, Type>();
  private readonly levels = new Map<TyVarId, number>();
  private readonly vars = new Map<TyVarId, VarType>();
  private readonly rows = new Set<TyVarId>();
  /**
   * Record rows whose fields must admit equality (`x = x` on a flexible
   * record): a field found later must admit equality too, as in SML/NJ,
   * which prints such a record {a:''Y; ''Z}.
   */
  private readonly eqRows = new Set<TyVarId>();
  /** Every binding ever made, in order (the solver log). */
  readonly log: Binding[] = [];
  /** Rigid variables bound to an outer variable (they escape their scope). */
  readonly escapedRigids = new Set<TyVarId>();
  /** Variables that stand for SML/NJ's error type (see markError). */
  private readonly errors = new Set<TyVarId>();
  /** The number n of each dummy type ?.Xn, by stamp (see sameTyCon). */
  private readonly dummyNumbers = new Map<number, number>();
  /**
   * Variables standing for the type of an int or word literal (SML/NJ's
   * 'Z[INT], 'Z[WORD]): they can only become an integer (or word) type, and
   * default to int (word). Used when the program can reach integer types
   * besides int (see `wide`); otherwise a literal is simply an int.
   */
  private readonly literals = new Map<TyVarId, LiteralKind>();
  /**
   * Whether the program can reach IntInf.int, Word8.word, ...: then
   * realint and wordint share every integer type, not only int.
   */
  wide = false;

  private trail: TrailEntry[] | null = null;
  private cause: ConstraintId = -1;
  private made: Binding[] = [];

  constructor(firstId = 0) {
    this.nextId = firstId;
  }

  /** Allocate a fresh id (for variables, record rows and rigid variables). */
  freshId(level: number): TyVarId {
    const id = this.nextId++;
    this.levels.set(id, level);
    return id;
  }

  fresh(level: number, eq = false, overload: OverloadClass | null = null): VarType {
    const v = tvar(this.freshId(level), eq, overload);
    this.vars.set(v.id, v);
    return v;
  }

  /** A fresh record row (the unknown rest of a flexible record). */
  freshRow(level: number): TyVarId {
    const id = this.freshId(level);
    this.rows.add(id);
    return id;
  }

  isRow(id: TyVarId): boolean {
    return this.rows.has(id);
  }

  /** Must the fields this record row stands for admit equality? */
  isEqRow(id: TyVarId): boolean {
    return this.eqRows.has(id);
  }

  private markEqRow(id: TyVarId): void {
    if (this.eqRows.has(id)) return;
    this.eqRows.add(id);
    this.trail?.push({ kind: 'eq-row', id });
  }

  /** The variable with this id, with its equality and overloading flags. */
  varType(id: TyVarId): VarType {
    return this.vars.get(id) ?? tvar(id);
  }

  /** Register a variable created elsewhere (e.g. a generic variable of a scheme). */
  adopt(v: VarType, level: number): void {
    this.vars.set(v.id, v);
    this.levels.set(v.id, level);
  }

  /** The type of an int or word literal: a variable that can only become such a type. */
  freshLiteral(level: number, kind: LiteralKind): VarType {
    const v = this.fresh(level);
    this.literals.set(v.id, kind);
    return v;
  }

  /** The literal kind a variable is restricted to, if any. */
  literalKind(id: TyVarId): LiteralKind | undefined {
    return this.literals.get(id);
  }

  /** Is this variable overloaded (by an operator or as a literal's type)? */
  isOverloaded(v: VarType): boolean {
    return v.overload !== null || this.literals.has(v.id);
  }

  /** The types an overloaded variable may still become (its class and literal kind together). */
  membersOf(v: VarType): TyCon[] {
    const lit = this.literals.get(v.id);
    const base = v.overload !== null ? overloadMembers(v.overload, v.eq) : null;
    const allowed = lit !== undefined ? LITERAL_MEMBERS[lit] : null;
    if (base === null) return (allowed ?? []).filter((c) => !v.eq || c.equality !== 'never');
    return allowed === null ? base : base.filter((c) => allowed.includes(c));
  }

  /** The type an unresolved overloaded variable defaults to (int, or word for a word literal). */
  defaultOf(v: VarType): TyCon {
    return this.membersOf(v)[0] ?? TYCONS.int;
  }

  freshRigid(level: number, name: string): RigidType {
    return { tag: 'rigid', id: this.freshId(level), name, eq: name.startsWith("''") };
  }

  /** The id the next fresh variable will get (used to scope generalization). */
  get counter(): number {
    return this.nextId;
  }

  levelOf(id: TyVarId): number {
    return this.levels.get(id) ?? 0;
  }

  setLevel(id: TyVarId, level: number): void {
    const old = this.levels.get(id);
    if (old === level) return;
    if (this.trail) this.trail.push({ kind: 'level', id, oldLevel: old ?? 0 });
    this.levels.set(id, level);
  }

  /**
   * Make a variable SML/NJ's error type, the type of code that failed to
   * type check: it matches any type without being bound to it, and the type
   * variables of what it meets become the error type too.
   */
  markError(id: TyVarId): void {
    this.errors.add(id);
  }

  isError(id: TyVarId): boolean {
    return this.errors.has(id);
  }

  /** SML/NJ's applied ERRORtycon, distinct from the bare error type. */
  private readonly errorConstructors = new Set<number>();

  markErrorConstructor(stamp: number): void {
    this.errorConstructors.add(stamp);
  }

  isErrorConstructor(stamp: number): boolean {
    return this.errorConstructors.has(stamp);
  }

  /**
   * Record that the type constructor with this stamp is the dummy type ?.Xn.
   * SML/NJ makes every ?.Xn of a session one and the same type (its stamp is
   * the name), so `val r = ref []` and `val s = ref []` both get ?.X1 list
   * ref and `r := !s` type checks; ?.X1 and ?.X2 stay different. Each
   * declaration still gets its own stamps, so the declaration that
   * introduced a dummy can be told apart (the value restriction warning).
   */
  registerDummy(stamp: number, n: number): void {
    this.dummyNumbers.set(stamp, n);
  }

  /** Are these the same type constructor (dummy types compared by number)? */
  sameTyCon(a: TyCon, b: TyCon): boolean {
    if (a.stamp === b.stamp) return true;
    const n = this.dummyNumbers.get(a.stamp);
    return n !== undefined && n === this.dummyNumbers.get(b.stamp);
  }

  isBound(id: TyVarId): boolean {
    return this.subst.has(id);
  }

  /** What a variable (or record row) is bound to, if anything. */
  boundTo(id: TyVarId): Type | undefined {
    return this.subst.get(id);
  }

  // -------------------------------------------------------------------------
  // Resolution
  // -------------------------------------------------------------------------

  /** Follow bindings at the top of a type (and merge bound record rows). */
  prune(t: Type): Type {
    while (t.tag === 'var') {
      const b = this.subst.get(t.id);
      if (b === undefined) return t;
      t = b;
    }
    if (t.tag === 'record' && t.rest !== null && this.subst.has(t.rest))
      return this.flattenRecord(t);
    return t;
  }

  private flattenRecord(r: RecordType): RecordType {
    const fields: RecordField[] = [...r.fields];
    let rest = r.rest;
    while (rest !== null) {
      const b = this.subst.get(rest);
      if (b === undefined || b.tag !== 'record') break;
      fields.push(...b.fields);
      rest = b.rest;
    }
    return record(fields, rest);
  }

  /** Resolve once per shared node. The cache is local because unification changes the substitution. */
  resolve(t: Type, memo = new Map<Type, Type>()): Type {
    const p = this.prune(t);
    const cached = memo.get(p);
    if (cached) return cached;
    let out: Type;
    switch (p.tag) {
      case 'var':
      case 'rigid':
        return p;
      case 'con':
        out =
          p.args.length === 0
            ? p
            : con(
                p.con,
                p.args.map((a) => this.resolve(a, memo)),
              );
        break;
      case 'arrow':
        out = arrow(this.resolve(p.from, memo), this.resolve(p.to, memo));
        break;
      case 'record':
        out = record(
          p.fields.map((f) => ({ label: f.label, type: this.resolve(f.type, memo) })),
          p.rest,
        );
        break;
    }
    if (p.alias && out !== p) {
      const alias: TypeAlias = { ...p.alias, args: p.alias.args.map((a) => this.resolve(a, memo)) };
      out = { ...out, alias } as Type;
    }
    memo.set(p, out);
    return out;
  }

  // -------------------------------------------------------------------------
  // Unification
  // -------------------------------------------------------------------------

  /**
   * Make `expected` and `actual` equal, left to right (a function's domain
   * before its range, a tuple's components in order). Bindings are logged
   * with `cause`. On failure the clash says which parts disagreed, and the
   * bindings made before it stay, as in SML/NJ.
   */
  unify(
    expected: Type,
    actual: Type,
    cause: ConstraintId,
    path: readonly string[] = [],
  ): UnifyResult {
    return this.transaction(cause, () => this.unifyRec(expected, actual, path), true);
  }

  /** Require that a type admits equality (binding variables to equality variables). */
  requireEquality(t: Type, cause: ConstraintId): UnifyResult {
    return this.transaction(cause, () => this.makeEq(t));
  }

  /** Bind a variable directly (used for overload defaulting). */
  bindDirect(v: VarType, t: Type, cause: ConstraintId): UnifyResult {
    return this.transaction(cause, () => this.bindVar(v, t, []));
  }

  /**
   * Replace a variable the value restriction left over by a dummy type
   * (?.X1). SML/NJ does this for equality variables too, though a dummy
   * admits no equality.
   */
  bindDummy(v: VarType, dummy: Type, cause: ConstraintId): UnifyResult {
    return this.transaction(cause, () => this.record(v.id, dummy));
  }

  private transaction(cause: ConstraintId, body: () => void, keepPartial = false): UnifyResult {
    const outer = this.trail;
    const outerCause = this.cause;
    const outerMade = this.made;
    this.trail = [];
    this.cause = cause;
    this.made = [];
    const logLength = this.log.length;
    try {
      body();
      const bindings = this.made;
      if (outer) {
        outer.push(...this.trail);
        outerMade.push(...bindings);
      }
      return { ok: true, bindings };
    } catch (e) {
      if (!(e instanceof Failure)) throw e;
      if (keepPartial) {
        const bindings = this.made;
        if (outer) {
          outer.push(...this.trail);
          outerMade.push(...bindings);
        }
        return { ok: false, clash: e.clash, bindings };
      }
      for (let i = this.trail.length - 1; i >= 0; i--) {
        const entry = this.trail[i] as TrailEntry;
        if (entry.kind === 'bind') this.subst.delete(entry.id);
        else if (entry.kind === 'eq-row') this.eqRows.delete(entry.id);
        else this.levels.set(entry.id, entry.oldLevel ?? 0);
      }
      this.log.length = logLength;
      return { ok: false, clash: e.clash, bindings: [] };
    } finally {
      this.trail = outer;
      this.cause = outerCause;
      this.made = outerMade;
    }
  }

  private fail(clash: RawClash): never {
    throw new Failure(clash);
  }

  private mismatch(expected: Type, actual: Type, path: readonly string[]): never {
    this.fail({
      kind: 'mismatch',
      constraint: this.cause,
      left: this.resolve(expected),
      right: this.resolve(actual),
      path: [...path],
    });
  }

  private record(id: TyVarId, to: Type): void {
    this.subst.set(id, to);
    this.trail?.push({ kind: 'bind', id });
    const b: Binding = { var: id, to, cause: this.cause, seq: this.log.length };
    this.log.push(b);
    this.made.push(b);
  }

  private unifyRec(e0: Type, a0: Type, path: readonly string[]): void {
    const e = this.prune(e0);
    const a = this.prune(a0);
    if (e.tag === 'var' && this.errors.has(e.id)) return this.meetError(e, a);
    if (a.tag === 'var' && this.errors.has(a.id)) return this.meetError(a, e);
    if (e.tag === 'var' && a.tag === 'var') {
      if (e.id !== a.id) this.bindVarVar(e, a, path);
      return;
    }
    if (e.tag === 'var') return this.bindVar(e, a, path);
    if (a.tag === 'var') return this.bindVar(a, e, path, false);
    if (e.tag === 'rigid' || a.tag === 'rigid') {
      if (e.tag === 'rigid' && a.tag === 'rigid' && e.id === a.id) return;
      const r = (e.tag === 'rigid' ? e : a) as RigidType;
      const other = r === e ? a : e;
      this.fail({
        kind: 'rigid',
        constraint: this.cause,
        rigidName: r.name,
        other: this.resolve(other),
      });
    }
    // An applied undefined type keeps its arguments (SML/NJ: int [E]).
    // Ordinary variables can take that type; overloaded variables reject it
    // in bindVar above. Against an ordinary type it supplies no information.
    if (
      (e.tag === 'con' && this.isErrorConstructor(e.con.stamp)) ||
      (a.tag === 'con' && this.isErrorConstructor(a.con.stamp))
    ) {
      const other = e.tag === 'con' && this.isErrorConstructor(e.con.stamp) ? a : e;
      const err = this.fresh(0);
      this.markError(err.id);
      return this.meetError(err, other);
    }
    if (e.tag === 'con' && a.tag === 'con') {
      if (!this.sameTyCon(e.con, a.con) || e.args.length !== a.args.length)
        this.mismatch(e, a, path);
      e.args.forEach((x, i) => this.unifyRec(x, a.args[i] as Type, [...path, `con.${i + 1}`]));
      return;
    }
    if (e.tag === 'arrow' && a.tag === 'arrow') {
      this.unifyRec(e.from, a.from, [...path, 'arrow.from']);
      this.unifyRec(e.to, a.to, [...path, 'arrow.to']);
      return;
    }
    if (e.tag === 'record' && a.tag === 'record') return this.unifyRecords(e, a, path);
    this.mismatch(e, a, path);
  }

  private unifyRecords(e: RecordType, a: RecordType, path: readonly string[]): void {
    const isTuple = (r: RecordType) => r.fields.every((f) => /^[1-9][0-9]*$/.test(f.label));
    const seg = isTuple(e) && isTuple(a) ? 'tuple' : 'record';
    const aByLabel = new Map(a.fields.map((f) => [f.label, f.type]));
    const eLabels = new Set(e.fields.map((f) => f.label));
    const onlyE = e.fields.filter((f) => !aByLabel.has(f.label));
    const onlyA = a.fields.filter((f) => !eLabels.has(f.label));

    // Field sets must be compatible before unifying the field types.
    if (e.rest === null && a.rest === null && (onlyE.length > 0 || onlyA.length > 0))
      this.recordFields(onlyE, onlyA);
    if (e.rest === null && onlyA.length > 0) this.recordFields(onlyE, onlyA);
    if (a.rest === null && onlyE.length > 0) this.recordFields(onlyE, onlyA);
    if (e.rest !== null && e.rest === a.rest && (onlyE.length > 0 || onlyA.length > 0))
      this.recordFields(onlyE, onlyA);

    for (const f of e.fields) {
      const other = aByLabel.get(f.label);
      if (other !== undefined) this.unifyRec(f.type, other, [...path, `${seg}.${f.label}`]);
    }

    if (e.rest !== null && a.rest !== null) {
      if (e.rest === a.rest) return;
      const level = Math.min(this.levelOf(e.rest), this.levelOf(a.rest));
      const row = this.freshRow(level);
      this.bindRow(e.rest, record(onlyA, row));
      this.bindRow(a.rest, record(onlyE, row));
    } else if (e.rest !== null) {
      this.bindRow(e.rest, record(onlyA, null));
    } else if (a.rest !== null) {
      this.bindRow(a.rest, record(onlyE, null));
    }
  }

  private recordFields(onlyE: readonly RecordField[], onlyA: readonly RecordField[]): never {
    this.fail({
      kind: 'record-fields',
      constraint: this.cause,
      missing: onlyE.map((f) => f.label),
      extra: onlyA.map((f) => f.label),
    });
  }

  private bindRow(row: TyVarId, to: RecordType): void {
    const level = this.levelOf(row);
    // The fields of a row that must admit equality must admit it too; if one
    // cannot, the row stays unknown (SML/NJ then also reports the record as
    // an unresolved flexible record).
    if (this.eqRows.has(row)) {
      for (const f of to.fields) this.makeEq(f.type);
      if (to.rest !== null) this.markEqRow(to.rest);
    }
    for (const f of to.fields) this.adjustLevels(f.type, level, row);
    if (to.rest !== null && this.levelOf(to.rest) > level) this.setLevel(to.rest, level);
    this.record(row, to);
  }

  /**
   * The error type `err` meets `t`: t's type variables become the error type,
   * except an overloaded operator's, which SML/NJ leaves to be fixed later
   * (in `(0 0) + true`, + is still checked at bool).
   */
  private meetError(err: VarType, t: Type): void {
    for (const v of this.freeVars(this.resolve(t)).vars) {
      if (v.id === err.id || this.errors.has(v.id) || v.overload !== null) continue;
      if (this.levelOf(err.id) > this.levelOf(v.id)) this.setLevel(err.id, this.levelOf(v.id));
      this.record(v.id, err);
    }
  }

  private bindVarVar(v: VarType, w: VarType, path: readonly string[]): void {
    const level = Math.min(this.levelOf(v.id), this.levelOf(w.id));
    const settle = (from: VarType, to: VarType) => {
      if (this.levelOf(to.id) > level) this.setLevel(to.id, level);
      this.record(from.id, to);
    };
    const lv = this.literals.get(v.id);
    const lw = this.literals.get(w.id);
    if (v.overload === null && w.overload === null && lv === undefined && lw === undefined) {
      if (v.eq === w.eq) return v.id > w.id ? settle(v, w) : settle(w, v);
      return v.eq ? settle(w, v) : settle(v, w);
    }
    // An int literal's type can never be a word literal's.
    if (lv !== undefined && lw !== undefined && lv !== lw)
      this.mismatch(con(this.defaultOf(v)), con(this.defaultOf(w)), path);
    let lit = lv ?? lw;
    // One variable that is both overloaded and an equality variable, as
    // SML/NJ's ''Z[OL(+)]: the narrower class, equality if either side has it.
    const eq = v.eq || w.eq;
    let cls = narrowerClass(v.overload, w.overload);
    // No common class only when both have one (two literals have none).
    if (cls === null && v.overload !== null && w.overload !== null) {
      if (!this.wide) {
        // realint and wordint: only int is in both.
        this.record(v.id, con(TYCONS.int));
        this.record(w.id, con(TYCONS.int));
        return;
      }
      // realint and wordint share the integer types.
      cls = 'realint';
      lit = 'int';
    }
    const merged = (x: VarType) =>
      x.overload === cls && x.eq === eq && this.literals.get(x.id) === lit;
    const probe = tvar(-1, eq, cls);
    if (
      lit !== undefined &&
      cls !== null &&
      this.membersOf(probe).every((c) => !LITERAL_MEMBERS[lit].includes(c))
    )
      // A word literal where only integers or reals go (`abs 0w1`).
      this.mismatch(con(this.defaultOf(v)), con(this.defaultOf(w)), path);
    if (merged(v)) return settle(w, v);
    if (merged(w)) return settle(v, w);
    // Keep a variable that already has the class (`x + 1`: +'s 'e, now also
    // a literal's type), so the derivation does not invent a third one.
    const fits = (x: VarType) => x.overload === cls && x.eq === eq;
    const keep = fits(v) ? v : fits(w) ? w : null;
    if (keep) {
      if (lit !== undefined) this.literals.set(keep.id, lit);
      return keep === v ? settle(w, v) : settle(v, w);
    }
    const u = this.fresh(level, eq, cls);
    if (lit !== undefined) this.literals.set(u.id, lit);
    this.record(v.id, u);
    this.record(w.id, u);
  }

  private bindVar(v: VarType, t0: Type, path: readonly string[], vIsExpected = true): void {
    const t = this.prune(t0);
    if (t.tag === 'var') {
      if (t.id !== v.id) this.bindVarVar(v, t, path);
      return;
    }
    if (this.occurs(v.id, t)) {
      this.fail({ kind: 'circular', constraint: this.cause, var: v.id, type: this.resolve(t) });
    }
    if (
      this.literals.has(v.id) &&
      !(t.tag === 'con' && t.args.length === 0 && this.isErrorConstructor(t.con.stamp))
    ) {
      // A literal's type must be one of its integer (or word) types, there and
      // then: SML/NJ's "[overload - bad instantiation]". The clash shows the
      // literal's default type, as when literals are plain ints.
      if (!(t.tag === 'con' && this.membersOf(v).some((c) => c.stamp === t.con.stamp))) {
        const d = con(this.defaultOf(v));
        return vIsExpected ? this.mismatch(d, t, path) : this.mismatch(t, d, path);
      }
    } else if (v.overload !== null) {
      // SML/NJ (110.99) lets an overloaded operator's type become any type
      // constant (string, bool, ...) and checks it is one the operator is
      // defined at when the declaration ends ("overloaded variable not defined
      // at type"); anything else (a tuple, a function, a list) fails here.
      if (!isTypeConstant(t))
        this.fail({
          kind: 'not-in-overload-class',
          constraint: this.cause,
          type: this.resolve(t),
          cls: v.overload,
        });
      // Equality is checked here, though: `(x = x, x + x, x : real)` fails at real.
      if (v.eq) this.makeEq(t);
    } else if (v.eq) {
      this.makeEq(t);
    }
    this.adjustLevels(t, this.levelOf(v.id), v.id);
    // An overloaded variable takes the type an abbreviation stands for, not
    // its name, as SML/NJ: `IntInf.fromInt 3 + 4 : ?.intinf`, while
    // `IntInf.fromInt 3 : IntInf.int`.
    if (this.isOverloaded(v) && t.tag === 'con' && t.alias !== undefined)
      return this.record(v.id, con(t.con, t.args));
    this.record(v.id, t);
  }

  private occurs(id: TyVarId, t0: Type): boolean {
    const t = this.prune(t0);
    switch (t.tag) {
      case 'var':
        return t.id === id;
      case 'rigid':
        return false;
      case 'con':
        return t.args.some((a) => this.occurs(id, a));
      case 'arrow':
        return this.occurs(id, t.from) || this.occurs(id, t.to);
      case 'record':
        return t.fields.some((f) => this.occurs(id, f.type)) || t.rest === id;
    }
  }

  /** Lower the levels of the variables in `t` to at most `level`. */
  private adjustLevels(t0: Type, level: number, _binder: TyVarId): void {
    const t = this.prune(t0);
    switch (t.tag) {
      case 'var':
        if (this.levelOf(t.id) > level) this.setLevel(t.id, level);
        return;
      case 'rigid':
        if (this.levelOf(t.id) > level) this.escapedRigids.add(t.id);
        return;
      case 'con':
        for (const a of t.args) this.adjustLevels(a, level, _binder);
        return;
      case 'arrow':
        this.adjustLevels(t.from, level, _binder);
        this.adjustLevels(t.to, level, _binder);
        return;
      case 'record':
        for (const f of t.fields) this.adjustLevels(f.type, level, _binder);
        if (t.rest !== null && this.levelOf(t.rest) > level) this.setLevel(t.rest, level);
        return;
    }
  }

  /** Make `t` admit equality, or fail with a not-equality clash. */
  private makeEq(t0: Type): void {
    const t = this.prune(t0);
    switch (t.tag) {
      case 'var': {
        if (t.eq) return;
        return this.record(t.id, this.fresh(this.levelOf(t.id), true, t.overload));
      }
      case 'rigid':
        if (!t.eq) this.fail({ kind: 'not-equality', constraint: this.cause, type: t });
        return;
      case 'con':
        switch (t.con.equality) {
          case 'always':
          case 'ref':
            return;
          case 'never':
            return this.fail({
              kind: 'not-equality',
              constraint: this.cause,
              type: this.resolve(t),
            });
          case 'ifArgs':
            for (const a of t.args) this.makeEq(a);
            return;
        }
        return;
      case 'arrow':
        return this.fail({ kind: 'not-equality', constraint: this.cause, type: this.resolve(t) });
      case 'record':
        for (const f of t.fields) this.makeEq(f.type);
        if (t.rest !== null) this.markEqRow(t.rest);
        return;
    }
  }

  /** Does `t` admit equality as it stands (without binding anything)? */
  admitsEquality(t0: Type): boolean {
    const t = this.prune(t0);
    switch (t.tag) {
      case 'var':
        return t.eq;
      case 'rigid':
        return t.eq;
      case 'con':
        return (
          t.con.equality === 'always' ||
          t.con.equality === 'ref' ||
          (t.con.equality === 'ifArgs' && t.args.every((a) => this.admitsEquality(a)))
        );
      case 'arrow':
        return false;
      case 'record':
        return t.fields.every((f) => this.admitsEquality(f.type));
    }
  }

  // -------------------------------------------------------------------------
  // Free variables
  // -------------------------------------------------------------------------

  /** Unbound variables (and record rows) of a type after resolution, in order. */
  freeVars(
    t0: Type,
    acc: VarType[] = [],
    rows: TyVarId[] = [],
  ): { vars: VarType[]; rows: TyVarId[] } {
    const t = this.prune(t0);
    switch (t.tag) {
      case 'var':
        if (!acc.some((v) => v.id === t.id)) acc.push(t);
        break;
      case 'rigid':
        break;
      case 'con':
        for (const a of t.args) this.freeVars(a, acc, rows);
        break;
      case 'arrow':
        this.freeVars(t.from, acc, rows);
        this.freeVars(t.to, acc, rows);
        break;
      case 'record':
        for (const f of t.fields) this.freeVars(f.type, acc, rows);
        if (t.rest !== null && !rows.includes(t.rest)) rows.push(t.rest);
        break;
    }
    return { vars: acc, rows };
  }

  /** Rigid variables occurring in a type after resolution. */
  rigidVars(t0: Type, acc: RigidType[] = []): RigidType[] {
    const t = this.prune(t0);
    switch (t.tag) {
      case 'var':
        break;
      case 'rigid':
        if (!acc.some((r) => r.id === t.id)) acc.push(t);
        break;
      case 'con':
        for (const a of t.args) this.rigidVars(a, acc);
        break;
      case 'arrow':
        this.rigidVars(t.from, acc);
        this.rigidVars(t.to, acc);
        break;
      case 'record':
        for (const f of t.fields) this.rigidVars(f.type, acc);
        break;
    }
    return acc;
  }
}
