/**
 * Random core-SML programs for differential testing.
 *
 * Generation is type-directed so that most programs are plausible: every
 * expression is generated for a target type, using literals, variables in
 * scope, Basis functions, operators, if, let (with polymorphic local
 * functions), case, fn and partial application. In "ill" mode exactly one
 * expression in a position whose type is forced by its context (an argument,
 * an operand, an else branch, a list element, a case scrutinee, ...) is
 * generated for a different type, so the program almost always has a type
 * error there. Either way SML/NJ, not the generator, decides what a program
 * means; the generator's types are only intentions.
 *
 * Top-level `val`s may only use functions that cannot loop (no recursion,
 * directly or through other functions), so evaluating a program always
 * terminates. Every top-level name starts with the program's prefix, so many
 * programs can share one SML/NJ session without seeing each other.
 */
import fc from 'fast-check';
import { printExpr, printTy, type Dec, type Expr, type Pat, type Program, type Ty } from './ir.js';

export type GenMode = 'well' | 'ill' | 'mixed';

export interface GenOptions {
  readonly mode?: GenMode;
  /** Number of top-level declarations, inclusive range. */
  readonly decs?: readonly [number, number];
  /** Maximum nesting of compound expressions. */
  readonly depth?: number;
}

// ---------------------------------------------------------------------------
// Randomness

export class Rand {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0 || 0x9e3779b9;
  }
  /** mulberry32 */
  next(): number {
    let t = (this.s = (this.s + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  int(lo: number, hi: number): number {
    return lo + Math.floor(this.next() * (hi - lo + 1));
  }
  chance(p: number): boolean {
    return this.next() < p;
  }
  pick<T>(xs: readonly T[]): T {
    return xs[Math.floor(this.next() * xs.length)] as T;
  }
  weighted<T>(choices: readonly (readonly [number, T])[]): T {
    const total = choices.reduce((s, [w]) => s + w, 0);
    let r = this.next() * total;
    for (const [w, x] of choices) {
      r -= w;
      if (r < 0) return x;
    }
    return (choices[choices.length - 1] as readonly [number, T])[1];
  }
}

// ---------------------------------------------------------------------------
// Types: rigid variables (ids < META) are a function's own type parameters;
// ids >= META are unification variables from instantiating a scheme.

const META = 1000;
const INT: Ty = { k: 'int' };
const BOOL: Ty = { k: 'bool' };
const STRING: Ty = { k: 'string' };
const REAL: Ty = { k: 'real' };
const v = (id: number): Ty => ({ k: 'var', id });
const list = (of: Ty): Ty => ({ k: 'list', of });
const option = (of: Ty): Ty => ({ k: 'option', of });
const tuple = (...elems: Ty[]): Ty => ({ k: 'tuple', elems });
const arrow = (from: Ty, to: Ty): Ty => ({ k: 'arrow', from, to });

type Subst = Map<number, Ty>;

function resolve(t: Ty, s: Subst): Ty {
  while (t.k === 'var' && s.has(t.id)) t = s.get(t.id) as Ty;
  return t;
}

function apply(t: Ty, s: Subst): Ty {
  const r = resolve(t, s);
  switch (r.k) {
    case 'list':
      return list(apply(r.of, s));
    case 'option':
      return option(apply(r.of, s));
    case 'tuple':
      return { k: 'tuple', elems: r.elems.map((e) => apply(e, s)) };
    case 'arrow':
      return arrow(apply(r.from, s), apply(r.to, s));
    default:
      return r;
  }
}

function occurs(id: number, t: Ty, s: Subst): boolean {
  const r = resolve(t, s);
  switch (r.k) {
    case 'var':
      return r.id === id;
    case 'list':
    case 'option':
      return occurs(id, r.of, s);
    case 'tuple':
      return r.elems.some((e) => occurs(id, e, s));
    case 'arrow':
      return occurs(id, r.from, s) || occurs(id, r.to, s);
    default:
      return false;
  }
}

/** Unify, binding only unification variables; returns false (leaving junk in s) on failure. */
function unify(a: Ty, b: Ty, s: Subst): boolean {
  const x = resolve(a, s);
  const y = resolve(b, s);
  if (x.k === 'var' && y.k === 'var' && x.id === y.id) return true;
  if (x.k === 'var' && x.id >= META) {
    if (occurs(x.id, y, s)) return false;
    s.set(x.id, y);
    return true;
  }
  if (y.k === 'var' && y.id >= META) return unify(y, x, s);
  if (x.k !== y.k) return false;
  switch (x.k) {
    case 'list':
    case 'option':
      return unify(x.of, (y as typeof x).of, s);
    case 'tuple': {
      const ys = (y as typeof x).elems;
      return x.elems.length === ys.length && x.elems.every((e, i) => unify(e, ys[i] as Ty, s));
    }
    case 'arrow':
      return unify(x.from, (y as typeof x).from, s) && unify(x.to, (y as typeof x).to, s);
    case 'var':
      return false;
    default:
      return true;
  }
}

const tryUnify = (a: Ty, b: Ty, s: Subst): Subst | null => {
  const s2 = new Map(s);
  return unify(a, b, s2) ? s2 : null;
};

function metas(t: Ty, out = new Set<number>()): Set<number> {
  switch (t.k) {
    case 'var':
      if (t.id >= META) out.add(t.id);
      break;
    case 'list':
    case 'option':
      metas(t.of, out);
      break;
    case 'tuple':
      t.elems.forEach((e) => metas(e, out));
      break;
    case 'arrow':
      metas(t.from, out);
      metas(t.to, out);
      break;
  }
  return out;
}

function sameHead(a: Ty, b: Ty): boolean {
  return a.k === b.k && (a.k !== 'var' || a.id === (b as typeof a).id);
}

/** Equality types the generator compares with = (no type variables, no reals or functions). */
const eqTypes: readonly Ty[] = [INT, STRING, BOOL];

// ---------------------------------------------------------------------------
// Environments

interface Scheme {
  readonly vars: readonly number[];
  readonly ty: Ty;
}

interface Binding {
  readonly name: string;
  readonly scheme: Scheme;
  /** Can be evaluated by a top-level val without risk of looping. */
  readonly safe: boolean;
  /**
   * Its parameter types are exactly the generator's (annotated, or a Basis
   * function), so an argument of another type is certainly an error.
   */
  readonly exact?: boolean;
}

const mono = (ty: Ty): Scheme => ({ vars: [], ty });
const poly = (vars: number[], ty: Ty): Scheme => ({ vars, ty });

/** Basis functions the generator calls; scheme variables use ids 500+. */
const A = v(500);
const B = v(501);
const BASIS: readonly Binding[] = [
  ['length', poly([500], arrow(list(A), INT))],
  ['rev', poly([500], arrow(list(A), list(A)))],
  ['map', poly([500, 501], arrow(arrow(A, B), arrow(list(A), list(B))))],
  ['List.filter', poly([500], arrow(arrow(A, BOOL), arrow(list(A), list(A))))],
  ['List.exists', poly([500], arrow(arrow(A, BOOL), arrow(list(A), BOOL)))],
  ['foldl', poly([500, 501], arrow(arrow(tuple(A, B), B), arrow(B, arrow(list(A), B))))],
  ['foldr', poly([500, 501], arrow(arrow(tuple(A, B), B), arrow(B, arrow(list(A), B))))],
  ['null', poly([500], arrow(list(A), BOOL))],
  ['isSome', poly([500], arrow(option(A), BOOL))],
  ['getOpt', poly([500], arrow(tuple(option(A), A), A))],
  ['SOME', poly([500], arrow(A, option(A)))],
  ['Int.toString', mono(arrow(INT, STRING))],
  ['Int.max', mono(arrow(tuple(INT, INT), INT))],
  ['size', mono(arrow(STRING, INT))],
  ['not', mono(arrow(BOOL, BOOL))],
  ['real', mono(arrow(INT, REAL))],
  ['floor', mono(arrow(REAL, INT))],
  ['String.concat', mono(arrow(list(STRING), STRING))],
].map(([name, scheme]) => ({
  name: name as string,
  scheme: scheme as Scheme,
  safe: true,
  exact: true,
}));
const BASIS_NAMES = new Set(BASIS.map((b) => b.name));

// ---------------------------------------------------------------------------
// The generator

class Gen {
  private nextMeta = META;
  private nextName = 0;
  private nextTyvar = 0;
  /** In ill mode: whether the deliberate error is still to be placed in the current declaration. */
  private wantMutation = false;
  mutated = false;
  /** Where the deliberate error went, for reports. */
  note: string | undefined;

  constructor(
    readonly r: Rand,
    readonly maxDepth: number,
  ) {}

  fresh(prefix: string): string {
    return `${prefix}${this.nextName++}`;
  }

  instantiate(sc: Scheme): Ty {
    const s: Subst = new Map(sc.vars.map((id) => [id, v(this.nextMeta++)]));
    return apply(sc.ty, s);
  }

  /** Rigid type variables some variable in scope has as its whole type. */
  available(env: readonly Binding[]): number[] {
    const ids = new Set<number>();
    for (const b of env)
      if (b.scheme.vars.length === 0 && b.scheme.ty.k === 'var') ids.add(b.scheme.ty.id);
    return [...ids];
  }

  /** Can a value of type t be built from scratch given variables of the types in avail? */
  inhabited(t: Ty, avail: readonly number[]): boolean {
    switch (t.k) {
      case 'var':
        // Unification variables get an inhabited type later (concretize).
        return t.id >= META || avail.includes(t.id);
      case 'tuple':
        return t.elems.every((e) => this.inhabited(e, avail));
      case 'list':
      case 'option':
        return true;
      case 'arrow': {
        const direct =
          t.from.k === 'var'
            ? [t.from.id]
            : t.from.k === 'tuple'
              ? t.from.elems.flatMap((e) => (e.k === 'var' ? [e.id] : []))
              : [];
        return this.inhabited(t.to, [...avail, ...direct]);
      }
      default:
        return true;
    }
  }

  /** A random type built from base types, lists, options, pairs, arrows and the given variables. */
  randomType(vars: readonly number[], depth = 2): Ty {
    const r = this.r;
    const leaf = (): Ty =>
      r.weighted<Ty>([
        [5, INT],
        [2, BOOL],
        [3, STRING],
        [1, REAL],
        ...(vars.length > 0 ? ([[4, v(r.pick(vars))]] as const) : []),
      ]);
    if (depth <= 0) return leaf();
    return r.weighted<() => Ty>([
      [8, leaf],
      [3, () => list(this.randomType(vars, depth - 1))],
      [1, () => option(this.randomType(vars, depth - 1))],
      [2, () => tuple(this.randomType(vars, depth - 1), this.randomType(vars, depth - 1))],
      [2, () => arrow(this.randomType(vars, depth - 1), this.randomType(vars, depth - 1))],
    ])();
  }

  inhabitedType(vars: readonly number[], avail: readonly number[], depth = 2): Ty {
    for (let i = 0; i < 20; i++) {
      const t = this.randomType(vars, depth);
      if (this.inhabited(t, avail)) return t;
    }
    return INT;
  }

  /** Replace unification variables left over after unification by random inhabited types. */
  concretize(t: Ty, s: Subst, env: readonly Binding[]): Ty {
    const avail = this.available(env);
    for (const id of metas(apply(t, s))) {
      if (!s.has(id)) s.set(id, this.inhabitedType(avail, avail, 1));
    }
    return apply(t, s);
  }

  /** A type that cannot be unified with t (for the deliberate error). */
  wrongType(t: Ty): Ty {
    const candidates: Ty[] = [INT, STRING, BOOL, list(INT), tuple(INT, STRING), REAL, option(BOOL)];
    return this.r.pick(candidates.filter((c) => !sameHead(c, t)));
  }

  // -------------------------------------------------------------------------
  // Expressions

  /**
   * Generate an expression of type t. `forced` says the context fixes t (an
   * argument, an operand, ...), the only places where ill mode puts its error.
   */
  expr(env: readonly Binding[], t: Ty, depth: number, forced: boolean): Expr {
    if (forced && this.wantMutation && t.k !== 'var' && this.r.chance(0.25)) {
      this.wantMutation = false;
      this.mutated = true;
      const wrong = this.wrongType(t);
      const e = this.expr(env, wrong, Math.min(depth, 1), false);
      this.note = `${printExpr(e)} : ${printTy(wrong)} where ${printTy(t)} was meant`;
      return e;
    }
    const r = this.r;
    const leafOnly = depth <= 0;
    // Prefer the program's own variables (parameters, lets) over literals.
    const ownVars = env.some(
      (b) => !BASIS_NAMES.has(b.name) && tryUnify(this.instantiate(b.scheme), t, new Map()),
    );
    const options: (readonly [number, () => Expr | null])[] = [
      [leafOnly ? 6 : 2, () => this.leaf(env, t, forced)],
      [ownVars ? (leafOnly ? 10 : 5) : leafOnly ? 3 : 1, () => this.variable(env, t)],
    ];
    if (!leafOnly) {
      options.push(
        [6, () => this.application(env, t, depth, forced)],
        [2, () => this.ifExpr(env, t, depth, forced)],
        [1.5, () => this.letExpr(env, t, depth, forced)],
        [1.5, () => this.caseExpr(env, t, depth, forced)],
        [5, () => this.typed(env, t, depth, forced)],
      );
    }
    for (let i = 0; i < 8; i++) {
      const e = r.weighted(options)();
      if (e) return e;
    }
    return this.leaf(env, t) ?? this.variable(env, t) ?? { k: 'int', v: 0 };
  }

  /** Literals and the simplest value of each type. */
  leaf(env: readonly Binding[], t: Ty, forced = false): Expr | null {
    const r = this.r;
    switch (t.k) {
      case 'int':
        return { k: 'int', v: r.chance(0.15) ? -r.int(1, 9) : r.int(0, 9) };
      case 'real':
        return { k: 'real', v: r.pick([0.5, 1.0, 2.5, 3.0]) };
      case 'bool':
        return { k: 'bool', v: r.chance(0.5) };
      case 'string':
        return { k: 'string', v: r.pick(['', 'a', 'b', 'hi', 'sml']) };
      case 'list':
        return r.chance(0.5) || !this.inhabited(t.of, this.available(env))
          ? { k: 'list', elems: [] }
          : { k: 'list', elems: [this.expr(env, t.of, 0, forced)] };
      case 'option':
        return { k: 'var', name: 'NONE' };
      case 'tuple':
        return { k: 'tuple', elems: t.elems.map((e) => this.expr(env, e, 0, forced)) };
      case 'arrow':
        return this.lambda(env, t, 0, forced);
      case 'var':
        return this.variable(env, t);
    }
  }

  variable(env: readonly Binding[], t: Ty): Expr | null {
    const fits = env.filter((b) => tryUnify(this.instantiate(b.scheme), t, new Map()) !== null);
    if (fits.length === 0) return null;
    const own = fits.filter((b) => !BASIS_NAMES.has(b.name));
    return { k: 'var', name: this.r.pick(own.length > 0 && this.r.chance(0.8) ? own : fits).name };
  }

  /** f a1 ... ak whose result (after k arguments) has type t; k may leave a function. */
  application(env: readonly Binding[], t: Ty, depth: number, forced: boolean): Expr | null {
    const candidates: { b: Binding; args: Ty[]; s: Subst }[] = [];
    const avail = this.available(env);
    for (const b of env) {
      let ty = this.instantiate(b.scheme);
      const args: Ty[] = [];
      while (ty.k === 'arrow') {
        args.push(ty.from);
        ty = ty.to;
        const s = tryUnify(ty, t, new Map());
        if (s && args.every((a) => this.inhabited(apply(a, s), avail)))
          candidates.push({ b, args: [...args], s });
      }
    }
    if (candidates.length === 0) return null;
    const own = candidates.filter((c) => !BASIS_NAMES.has(c.b.name));
    const { b, args, s } = this.r.pick(own.length > 0 && this.r.chance(0.6) ? own : candidates);
    let e: Expr = { k: 'var', name: b.name };
    // An argument's type is forced only if the function's parameter types are
    // exact and fix it, alone or together with a forced result type. Parts
    // left open are filled in at random, and a wrong type there need not be
    // an error.
    const fixed = args.map(
      (a) => b.exact === true && (metas(a).size === 0 || (forced && metas(apply(a, s)).size === 0)),
    );
    args.forEach((a, i) => {
      const at = this.concretize(a, s, env);
      e = { k: 'app', fn: e, arg: this.expr(env, at, depth - 1, fixed[i] as boolean) };
    });
    return e;
  }

  ifExpr(env: readonly Binding[], t: Ty, depth: number, forced: boolean): Expr {
    return {
      k: 'if',
      c: this.expr(env, BOOL, depth - 1, true),
      t: this.expr(env, t, depth - 1, forced),
      e: this.expr(env, t, depth - 1, forced),
    };
  }

  letExpr(env: readonly Binding[], t: Ty, depth: number, forced: boolean): Expr {
    const decs: Dec[] = [];
    let inner = env;
    const n = this.r.int(1, 2);
    for (let i = 0; i < n; i++) {
      if (this.r.chance(0.4)) {
        const { dec, binding } = this.funDec(inner, this.fresh('g'), depth - 1, false, false);
        decs.push(dec);
        inner = [...inner, binding];
      } else {
        const avail = this.available(inner);
        const vt = this.inhabitedType(avail, avail, 1);
        const name = this.fresh('y');
        decs.push({ k: 'val', pat: { k: 'var', name }, e: this.expr(inner, vt, depth - 1, false) });
        inner = [...inner, { name, scheme: mono(vt), safe: true }];
      }
    }
    return { k: 'let', decs, body: this.expr(inner, t, depth - 1, forced) };
  }

  caseExpr(env: readonly Binding[], t: Ty, depth: number, forced: boolean): Expr {
    const r = this.r;
    const avail = this.available(env);
    const elem = this.inhabitedType(avail, avail, 1);
    const kind = r.pick(['list', 'option', 'int', 'bool', 'pair'] as const);
    const local = (ty: Ty) => {
      const name = this.fresh('z');
      return { name, b: { name, scheme: mono(ty), safe: true } as Binding };
    };
    switch (kind) {
      case 'list': {
        const h = local(elem);
        const tl = local(list(elem));
        return {
          k: 'case',
          scrut: this.expr(env, list(elem), depth - 1, false),
          rules: [
            [{ k: 'nil' }, this.expr(env, t, depth - 1, forced)],
            [
              { k: 'cons', hd: { k: 'var', name: h.name }, tl: { k: 'var', name: tl.name } },
              this.expr([...env, h.b, tl.b], t, depth - 1, forced),
            ],
          ],
        };
      }
      case 'option': {
        const x = local(elem);
        return {
          k: 'case',
          scrut: this.expr(env, option(elem), depth - 1, false),
          rules: [
            [{ k: 'none' }, this.expr(env, t, depth - 1, forced)],
            [
              { k: 'some', p: { k: 'var', name: x.name } },
              this.expr([...env, x.b], t, depth - 1, forced),
            ],
          ],
        };
      }
      case 'int': {
        const n = local(INT);
        return {
          k: 'case',
          scrut: this.expr(env, INT, depth - 1, true),
          rules: [
            [{ k: 'int', v: r.int(0, 3) }, this.expr(env, t, depth - 1, forced)],
            [{ k: 'var', name: n.name }, this.expr([...env, n.b], t, depth - 1, forced)],
          ],
        };
      }
      case 'bool':
        return {
          k: 'case',
          scrut: this.expr(env, BOOL, depth - 1, true),
          rules: [
            [{ k: 'var', name: 'true' }, this.expr(env, t, depth - 1, forced)],
            [{ k: 'wild' }, this.expr(env, t, depth - 1, forced)],
          ],
        };
      case 'pair': {
        const a = local(elem);
        const b = local(INT);
        return {
          k: 'case',
          scrut: this.expr(env, tuple(elem, INT), depth - 1, false),
          rules: [
            [
              {
                k: 'tuple',
                elems: [
                  { k: 'var', name: a.name },
                  { k: 'var', name: b.name },
                ],
              },
              this.expr([...env, a.b, b.b], t, depth - 1, forced),
            ],
          ],
        };
      }
    }
  }

  lambda(env: readonly Binding[], t: Ty & { k: 'arrow' }, depth: number, forced = false): Expr {
    if (t.from.k === 'tuple' && t.from.elems.length === 2 && this.r.chance(0.7)) {
      const names = t.from.elems.map(() => this.fresh('x'));
      const bs = names.map((name, i) => ({
        name,
        scheme: mono(t.from.k === 'tuple' ? (t.from.elems[i] as Ty) : t.from),
        safe: true,
      }));
      return {
        k: 'fn',
        param: { k: 'tuple', elems: names.map((name) => ({ k: 'var', name }) as Pat) },
        body: this.expr([...env, ...bs], t.to, Math.max(depth - 1, 0), forced),
      };
    }
    const name = this.fresh('x');
    return {
      k: 'fn',
      param: { k: 'var', name },
      body: this.expr(
        [...env, { name, scheme: mono(t.from), safe: true }],
        t.to,
        Math.max(depth - 1, 0),
        forced,
      ),
    };
  }

  /** Constructions specific to the type: operators, lists, tuples, SOME, fn. */
  typed(env: readonly Binding[], t: Ty, depth: number, forced: boolean): Expr | null {
    const r = this.r;
    const d = depth - 1;
    if ((t.k === 'list' || t.k === 'option') && !this.inhabited(t.of, this.available(env)))
      return null;
    switch (t.k) {
      case 'int':
        return {
          k: 'binop',
          op: r.pick(['+', '-', '*']),
          l: this.expr(env, INT, d, forced),
          r: this.expr(env, INT, d, forced),
        };
      case 'real':
        // A literal operand fixes the overloaded operator at real; with two
        // variables of unknown type SML would default it to int.
        return {
          k: 'binop',
          op: r.pick(['+', '*']),
          l: this.expr(env, REAL, d, true),
          r: this.leaf(env, REAL) as Expr,
        };
      case 'string':
        return {
          k: 'binop',
          op: '^',
          l: this.expr(env, STRING, d, true),
          r: this.expr(env, STRING, d, true),
        };
      case 'bool':
        return r.weighted<() => Expr>([
          [
            3,
            () => {
              const et = r.pick(eqTypes);
              return {
                k: 'binop',
                op: r.pick(['=', '<>']),
                l: this.expr(env, et, d, false),
                r: this.expr(env, et, d, false),
              };
            },
          ],
          [
            2,
            () => ({
              k: 'binop',
              op: r.pick(['<', '<=', '>']),
              l: this.expr(env, INT, d, false),
              r: this.expr(env, INT, d, false),
            }),
          ],
          [
            2,
            () => ({
              k: 'binop',
              op: r.pick(['andalso', 'orelse']),
              l: this.expr(env, BOOL, d, true),
              r: this.expr(env, BOOL, d, true),
            }),
          ],
        ])();
      case 'list':
        return r.weighted<() => Expr>([
          [
            3,
            () => ({
              k: 'list',
              elems: Array.from({ length: r.int(1, 3) }, () => this.expr(env, t.of, d, forced)),
            }),
          ],
          [
            2,
            () => ({
              k: 'binop',
              op: '::',
              l: this.expr(env, t.of, d, forced),
              r: this.expr(env, t, d, forced),
            }),
          ],
          [
            1,
            () => ({
              k: 'binop',
              op: '@',
              l: this.expr(env, t, d, forced),
              r: this.expr(env, t, d, forced),
            }),
          ],
        ])();
      case 'option':
        return { k: 'app', fn: { k: 'var', name: 'SOME' }, arg: this.expr(env, t.of, d, forced) };
      case 'tuple':
        return { k: 'tuple', elems: t.elems.map((e) => this.expr(env, e, d, forced)) };
      case 'arrow':
        return this.lambda(env, t, depth, forced);
      case 'var':
        return null;
    }
  }

  // -------------------------------------------------------------------------
  // Declarations

  /**
   * A function with fresh type parameters, curried or tupled, possibly
   * recursive and possibly annotated. Returns its binding, generalized.
   */
  funDec(
    env: readonly Binding[],
    name: string,
    depth: number,
    annotate: boolean,
    topLevel: boolean,
    /** Annotate every parameter and the result (where ill mode puts its error). */
    exactly = false,
  ): { dec: Dec; binding: Binding } {
    const r = this.r;
    const tyvars = Array.from({ length: r.int(0, 2) }, () => this.nextTyvar++);
    const nParams = r.int(1, 2);
    const params: Pat[] = [];
    const paramTys: Ty[] = [];
    const locals: Binding[] = [];
    const annotateParams = exactly || (annotate && r.chance(0.3));
    for (let i = 0; i < nParams; i++) {
      if (r.chance(0.35)) {
        const tys = [this.randomType(tyvars, 1), this.randomType(tyvars, 1)];
        const names = tys.map(() => this.fresh('x'));
        names.forEach((n, j) => locals.push({ name: n, scheme: mono(tys[j] as Ty), safe: true }));
        const p: Pat = { k: 'tuple', elems: names.map((n) => ({ k: 'var', name: n }) as Pat) };
        params.push(annotateParams ? { k: 'annot', p, ty: tuple(...tys) } : p);
        paramTys.push(tuple(...tys));
      } else {
        const ty = this.randomType(tyvars, 1);
        const n = this.fresh('x');
        locals.push({ name: n, scheme: mono(ty), safe: true });
        params.push(
          annotateParams ? { k: 'annot', p: { k: 'var', name: n }, ty } : { k: 'var', name: n },
        );
        paramTys.push(ty);
      }
    }
    const avail = this.available(locals);
    const result = this.inhabitedType(avail.length > 0 ? avail : [], avail, 1);
    const fullTy = paramTys.reduceRight<Ty>((acc, p) => arrow(p, acc), result);
    // Only top-level functions recurse: their safety is tracked, while a
    // local function is called wherever its body is generated.
    const recursive = topLevel && r.chance(0.3);
    const self: Binding = { name, scheme: mono(fullTy), safe: false };
    const bodyEnv = [...env, ...(recursive ? [self] : []), ...locals];
    const annotateResult = exactly || (annotateParams && r.chance(0.5));
    const body = this.expr(bodyEnv, result, depth, annotateResult);
    const usesUnsafe = recursive || mentionsUnsafe(body, env);
    const dec: Dec = {
      k: 'fun',
      name,
      params,
      result: annotateResult ? result : null,
      body,
    };
    return {
      dec,
      binding: { name, scheme: poly(tyvars, fullTy), safe: !usesUnsafe, exact: annotateParams },
    };
  }

  program(prefix: string, mode: 'well' | 'ill', opts: Required<GenOptions>): Program {
    const r = this.r;
    let env: Binding[] = [...BASIS];
    const decs: Dec[] = [];
    const n = r.int(opts.decs[0], opts.decs[1]);
    const mutateAt = mode === 'ill' ? r.int(0, n - 1) : -1;
    for (let i = 0; i < n; i++) {
      this.wantMutation = i === mutateAt;
      const before = this.mutated;
      if (r.chance(0.6)) {
        const { dec, binding } = this.funDec(
          env,
          `${prefix}f${i}`,
          opts.depth,
          true,
          true,
          this.wantMutation,
        );
        if (this.wantMutation && !this.mutated) {
          // Force the error: the body becomes an application with a wrong argument.
          this.wantMutation = false;
          this.mutated = true;
          this.note = 'a function body added to a tuple';
          decs.push(forceError(dec, this));
        } else decs.push(dec);
        env = [...env, binding];
      } else {
        const safeEnv = env.filter((b) => b.safe);
        const ty = this.inhabitedType([], [], 2);
        const name = `${prefix}v${i}`;
        // Without an annotation, an expansive right-hand side whose type has
        // variables is not generalized (value restriction), and later uses
        // at our intended type would fail, so well mode annotates those. The
        // declaration with the deliberate error is always annotated, so the
        // context fixes the types where the error can go.
        const preAnnotate = this.wantMutation || r.chance(mode === 'well' ? 0.2 : 0.3);
        let e = this.expr(safeEnv, ty, opts.depth, preAnnotate);
        if (this.wantMutation && !this.mutated) {
          this.wantMutation = false;
          this.mutated = true;
          this.note = 'Int.toString of a non-int';
          e = {
            k: 'app',
            fn: { k: 'var', name: 'Int.toString' },
            arg: this.expr(safeEnv, this.wrongType(INT), 1, false),
          };
        }
        const annotated = preAnnotate || (mode === 'well' && !isValue(e));
        decs.push({ k: 'val', pat: { k: 'var', name }, e: annotated ? { k: 'annot', e, ty } : e });
        env = [...env, { name, scheme: mono(ty), safe: true }];
      }
      void before;
    }
    return { prefix, decs, mutated: this.mutated, ...(this.note ? { note: this.note } : {}) };
  }
}

function forceError(dec: Dec, g: Gen): Dec {
  if (dec.k !== 'fun') return dec;
  const wrong = g.r.pick<Expr>([
    { k: 'string', v: 'oops' },
    { k: 'list', elems: [{ k: 'int', v: 1 }] },
    { k: 'bool', v: true },
  ]);
  return {
    ...dec,
    body: {
      k: 'binop',
      op: '+',
      l: { k: 'int', v: 1 },
      r: { k: 'tuple', elems: [wrong, dec.body] },
    },
  };
}

/** Syntactic values (non-expansive expressions) in the sense of the value restriction. */
function isValue(e: Expr): boolean {
  switch (e.k) {
    case 'int':
    case 'real':
    case 'bool':
    case 'string':
    case 'var':
    case 'fn':
      return true;
    case 'tuple':
    case 'list':
      return e.elems.every(isValue);
    case 'annot':
      return isValue(e.e);
    case 'app':
      return e.fn.k === 'var' && e.fn.name === 'SOME' && isValue(e.arg);
    default:
      return false;
  }
}

function mentionsUnsafe(e: Expr, env: readonly Binding[]): boolean {
  const unsafe = new Set(env.filter((b) => !b.safe).map((b) => b.name));
  const visit = (x: Expr): boolean => {
    switch (x.k) {
      case 'var':
        return unsafe.has(x.name);
      case 'app':
        return visit(x.fn) || visit(x.arg);
      case 'binop':
        return visit(x.l) || visit(x.r);
      case 'if':
        return visit(x.c) || visit(x.t) || visit(x.e);
      case 'tuple':
      case 'list':
        return x.elems.some(visit);
      case 'fn':
        return visit(x.body);
      case 'let':
        return x.decs.some((d) => (d.k === 'val' ? visit(d.e) : visit(d.body))) || visit(x.body);
      case 'case':
        return visit(x.scrut) || x.rules.some(([, b]) => visit(b));
      case 'annot':
        return visit(x.e);
      default:
        return false;
    }
  };
  return visit(e);
}

const DEFAULTS: Required<GenOptions> = { mode: 'mixed', decs: [2, 6], depth: 3 };

/** The program for a seed; the same seed and options always give the same program. */
export function generateProgram(seed: number, prefix: string, options: GenOptions = {}): Program {
  const opts = { ...DEFAULTS, ...options };
  const r = new Rand(seed);
  const mode = opts.mode === 'mixed' ? (r.chance(0.5) ? 'ill' : 'well') : opts.mode;
  return new Gen(r, opts.depth).program(prefix, mode, opts);
}

/** fast-check arbitrary of programs (shrinking is done on the IR by shrink.ts, not by fast-check). */
export function programArbitrary(options: GenOptions = {}): fc.Arbitrary<Program> {
  return fc.noShrink(
    fc
      .tuple(fc.integer({ min: 1, max: 0x7fffffff }), fc.nat({ max: 9999 }))
      .map(([seed, k]) => generateProgram(seed, `g${k}_`, options)),
  );
}
