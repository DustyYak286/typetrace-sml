/**
 * What SML/NJ 110.99.3 would print for a type error,
 * so students can match our explanation with the REPL's message. The
 * headline and the kind of conflict in brackets follow SML/NJ's wording; the
 * types and the expression are printed the way SML/NJ prints them: type
 * variables 'Z, 'Y, ... in order of appearance, an integer literal's type as
 * 'Z[INT] and an overloaded operator's as 'Z[OL(+)] (SML/NJ only fixes them
 * at the end of the declaration), lists as x :: nil.
 */
import type {
  AnyNode,
  Exp,
  LongId,
  MatchRule,
  NodeId,
  Pat,
  Program,
  TyExp,
} from '../contracts/ast.js';
import type { Span } from '../contracts/span.js';
import { forEachNode } from '../ast/nodes.js';
import type { Constraint, RawClash } from '../contracts/constraints.js';
import type { DiagnosticCode } from '../contracts/diagnostics.js';
import type { StructureEnv } from '../contracts/env.js';
import {
  compareLabels,
  isTupleRecord,
  typeEquals,
  type Scheme,
  type Type,
  type TyVarId,
} from '../contracts/types.js';
import { listOf } from '../types/builtins.js';
import { printScheme } from '../types/print.js';
import { printTypeTerm, type TypeTerm } from '../types/term.js';
import { overloadedOperator } from './classify.js';
import type { ExplainContext } from './context.js';
import type { SideEvidence } from './evidence.js';
import { intoFn, siteOf } from './sites.js';
import { resultType } from './slot.js';
import { withtypeDomain } from './withtype.js';
import { parseSegment, pathsOfVar, Subst, typeAt } from './subst.js';

/**
 * Types for one message. SML/NJ names type variables 'Z, 'Y, ... in the order
 * it prints them, across all the lines of a message, so a variable is a
 * placeholder until the message is finished (see `nameVariables`).
 */
class SmlnjTypes {
  private readonly names = new Map<string, string>();
  /** Set while typing code SML/NJ has not unified with the code around it yet. */
  private apart = '';
  /** Variables of a rule SML/NJ types on its own, by pattern: the types its body sees. */
  private locals: ReadonlyMap<NodeId, TypeTerm> = new Map();
  /** The name of each flexible record's other fields. */
  readonly rests = new WeakMap<TypeTerm, string>();
  private readonly resolved = new Set<number>();

  constructor(
    private readonly ctx: ExplainContext,
    /** The substitution when the constraint failed. */
    private readonly sub: Subst,
    /** Overloaded type variables and the operator each one belongs to. */
    private readonly operators: ReadonlyMap<TyVarId, string>,
    /** Applications that already failed: SML/NJ has no type for them (_). */
    private readonly failedApps: ReadonlySet<number> = new Set(),
    at?: Constraint,
  ) {
    if (!at) return;
    for (const c of ctx.constraints.values()) {
      if (c.id >= at.id) continue;
      if (c.prov.reason === 'overload-default') {
        const n = ctx.node(c.prov.node);
        if (n) this.resolved.add(softClass(ctx, n));
        continue;
      }
      if (c.prov.reason !== 'annotation') continue;
      if (ctx.input.clashes.some((cl) => 'constraint' in cl && cl.constraint === c.id)) continue;
      const n = ctx.node(c.prov.node);
      if (n?.kind === 'AnnotExp' || n?.kind === 'AnnotPat') {
        this.resolved.add(softClass(ctx, n));
        this.resolved.add(softClass(ctx, n.kind === 'AnnotExp' ? n.exp : n.pat));
      }
    }
    // Literal annotations may be folded into their known type by inference,
    // without an annotation constraint. They still fix later uses of that type.
    for (const n of ctx.nodes.values()) {
      if (n.kind !== 'AnnotExp' || n.span.end > at.prov.span.start) continue;
      if (
        ctx.input.clashes.some((cl) => {
          const c = 'constraint' in cl ? ctx.constraints.get(cl.constraint) : undefined;
          return c && ctx.within(c.prov.node, n.id);
        })
      )
        continue;
      this.resolved.add(softClass(ctx, n));
      this.resolved.add(softClass(ctx, n.exp));
    }
  }

  name(key: string, eq: boolean, mark: string): string {
    let n = this.names.get(key);
    if (n === undefined) {
      n = `${eq ? "''" : "'"}${VAR_OPEN}${this.names.size}${VAR_CLOSE}${mark}`;
      this.names.set(key, n);
    }
    return n;
  }

  /**
   * Type code on its own: integer code that would share one overloaded type
   * with the code around it (the arms of a case) gets its own, because SML/NJ
   * never got to unify the two.
   */
  separately<T>(key: string, f: () => T): T {
    const before = this.apart;
    this.apart = `${before}/${key}`;
    try {
      return f();
    } finally {
      this.apart = before;
    }
  }

  /** Type code where the variables bound by the given patterns have the given types. */
  withLocals<T>(locals: ReadonlyMap<NodeId, TypeTerm>, f: () => T): T {
    const before = this.locals;
    this.locals = locals;
    try {
      return f();
    } finally {
      this.locals = before;
    }
  }

  /** `substitute`, keeping a flexible record's other fields. */
  substitute(t: TypeTerm, sub: ReadonlyMap<string, TypeTerm>): TypeTerm {
    const u = substitute(t, sub);
    const rest = this.rests.get(t);
    if (rest !== undefined) this.rests.set(u, rest);
    return u;
  }

  /** A type variable no code has fixed yet: `_`, or the 'a of NONE. */
  fresh(key: string): TypeTerm {
    return { k: 'var', name: this.name(`fresh:${key}`, false, '') };
  }

  /**
   * The type of a pattern as SML/NJ has it when it compares a rule with the
   * earlier rules: from the pattern and the rule's body alone.
   */
  patTerm(t: Type, p: Pat, depth = 0): TypeTerm {
    if (depth > 40) return this.plain(t, depth);
    const u = this.ctx.finalSubst.apply(t);
    const inner = (x: Type, q: Pat) => this.patTerm(x, q, depth + 1);
    switch (p.kind) {
      case 'WildPat':
        return this.fresh(String(p.id));
      case 'VarPat':
        if (p.name.qualifiers.length === 0 && (p.name.name === 'NONE' || p.name.name === 'nil')) {
          const con = p.name.name === 'NONE' ? 'option' : 'list';
          if (u.tag === 'con' && u.con.name === con)
            return { k: 'con', path: [], name: con, args: [this.fresh(String(p.id))] };
        }
        return this.term(t, p, depth + 1);
      case 'ConAppPat':
        if (
          p.con.name === 'SOME' &&
          p.con.qualifiers.length === 0 &&
          u.tag === 'con' &&
          u.con.name === 'option'
        )
          return { k: 'con', path: [], name: 'option', args: [inner(u.args[0]!, p.arg)] };
        return this.term(t, p, depth + 1);
      case 'InfixConPat':
        if (p.op.name === '::' && isList(u)) return list(inner(u.args[0]!, p.left));
        return this.term(t, p, depth + 1);
      case 'TuplePat':
        if (u.tag === 'record' && isTupleRecord(u) && u.fields.length === p.elems.length)
          return { k: 'tuple', elems: u.fields.map((f, i) => inner(f.type, p.elems[i]!)) };
        return this.term(t, p, depth + 1);
      case 'AsPat':
        return inner(t, p.pat);
      default:
        return this.term(t, p, depth + 1);
    }
  }

  /**
   * A pattern's type as SML/NJ has it before the pattern meets the value it
   * matches (`val p = e`): from the pattern alone. Variables and _ are fresh,
   * constructors are instantiated afresh, integer literals are overloaded,
   * and the pieces are unified as SML/NJ does (true :: _ is a bool list).
   * `sub` collects what that unification binds.
   */
  patAlone(p: Pat, sub: Map<string, TypeTerm>, alone: PatAlone, depth = 0): TypeTerm {
    const own = (): TypeTerm => {
      const t = this.ctx.finalType(p.id);
      return t ? this.plain(t, depth) : this.fresh(`alone:${p.id}`);
    };
    if (depth > 40) return own();
    const inner = (q: Pat) => this.patAlone(q, sub, alone, depth + 1);
    const applied = (con: LongId, arg: TypeTerm): TypeTerm => {
      const scheme = constructorScheme(this.ctx, con.qualifiers, con.name);
      const inst = scheme ? this.instance(scheme, `alone:${p.id}`) : null;
      if (inst?.k !== 'arrow') return own();
      const failed = unifyTerms([[inst.from, arg]], sub).failed;
      if (failed) {
        alone.failed = true;
        alone.first ??= { scheme: scheme!, arg, failed, pattern: printPat(this.ctx, p) };
      }
      return inst.to;
    };
    switch (p.kind) {
      case 'WildPat':
        return this.fresh(`alone:${p.id}`);
      case 'VarPat': {
        const scheme = constructorScheme(this.ctx, p.name.qualifiers, p.name.name);
        if (!scheme) return this.fresh(`alone:${p.id}`);
        const inst = this.instance(scheme, `alone:${p.id}`);
        return inst.k === 'arrow' ? own() : inst;
      }
      case 'ConstPat':
        switch (p.value.type) {
          case 'int':
            return { k: 'var', name: this.name(`lit:${p.id}`, false, '[INT]') };
          case 'word':
            return { k: 'var', name: this.name(`lit:${p.id}`, false, '[WORD]') };
          default:
            return own();
        }
      case 'ConAppPat':
        return applied(p.con, inner(p.arg));
      case 'InfixConPat':
        return applied(p.op, { k: 'tuple', elems: [inner(p.left), inner(p.right)] });
      case 'TuplePat':
        return p.elems.length === 0
          ? { k: 'record', fields: [] }
          : { k: 'tuple', elems: p.elems.map(inner) };
      case 'RecordPat': {
        const fields = [...p.fields]
          .sort((a, b) => compareLabels(a.label.name, b.label.name))
          .map((f) => ({ label: f.label.name, type: inner(f.pat) }));
        const t: TypeTerm = { k: 'record', fields, flexible: p.flexible };
        if (p.flexible) this.rests.set(t, this.name(`rest:alone:${p.id}`, false, ''));
        return t;
      }
      case 'ListPat': {
        // [a, b] is a :: b :: nil, typed from the right.
        const cons = constructorScheme(this.ctx, [], '::');
        let acc: TypeTerm = list(this.fresh(`alone:${p.id}`));
        const elems = p.elems.map(inner);
        for (let i = elems.length - 1; i >= 0; i--) {
          const elem = this.fresh(`alone:${p.id}:${i}`);
          const arg: TypeTerm = { k: 'tuple', elems: [elems[i]!, acc] };
          const failed = unifyTerms([[{ k: 'tuple', elems: [elem, list(elem)] }, arg]], sub).failed;
          if (failed) {
            alone.failed = true;
            if (cons)
              alone.first ??= {
                scheme: cons,
                arg,
                failed,
                pattern: [...p.elems.slice(i).map((x) => operandPat(this.ctx, x)), 'nil'].join(
                  ' :: ',
                ),
              };
          }
          acc = list(elem);
        }
        return acc;
      }
      case 'AnnotPat':
        return own();
      case 'AsPat':
        return p.ty ? own() : inner(p.pat);
    }
  }

  /** A fresh instance of a constructor's type scheme. */
  private instance(scheme: Scheme, key: string): TypeTerm {
    const names = new Map<TyVarId, TypeTerm>();
    for (const v of scheme.quantified)
      names.set(v, { k: 'var', name: this.name(`${key}:${v}`, false, '') });
    const go = (t: Type, depth: number): TypeTerm => {
      if (depth > 40) return this.plain(t, depth);
      switch (t.tag) {
        case 'var':
          return names.get(t.id) ?? this.plain(t, depth);
        case 'con':
          return {
            k: 'con',
            path: t.con.path,
            name: t.con.name,
            args: t.args.map((a) => go(a, depth + 1)),
          };
        case 'arrow':
          return { k: 'arrow', from: go(t.from, depth + 1), to: go(t.to, depth + 1) };
        case 'record':
          return isTupleRecord(t)
            ? { k: 'tuple', elems: t.fields.map((f) => go(f.type, depth + 1)) }
            : {
                k: 'record',
                fields: t.fields.map((f) => ({ label: f.label, type: go(f.type, depth + 1) })),
              };
        default:
          return this.plain(t, depth);
      }
    };
    return go(scheme.body, 0);
  }

  /** A type as generated, shown as SML/NJ shows it; `site` is the code it is the type of. */
  term(t: Type, site: AnyNode | null, depth = 0, wild = true): TypeTerm {
    if (!site || depth > 40) return this.plain(t, depth);
    if (wild && this.failed(site)) return WILDCARD;
    // A nested structure declaration also ends an overloading context, even
    // inside one top-level structure or functor. Honor defaults already applied.
    let origin = t;
    for (let i = 0; i < 100 && origin.tag === 'var'; i++) {
      const b = this.sub.binding(origin.id);
      if (!b) break;
      if (this.ctx.constraints.get(b.cause)?.prov.reason === 'overload-default')
        return this.plain(this.sub.apply(t), depth);
      origin = b.to;
    }
    if (site.kind === 'VarExp' && this.locals.size > 0) {
      const d = this.ctx.definitionOf(site);
      const local = d.kind === 'pat' ? this.locals.get(d.pat.id) : undefined;
      if (local) return local;
    }
    // An earlier annotation or default fixes the type, including through a name
    // or an arithmetic operand. It no longer denotes an unresolved literal.
    if (this.resolved.has(softClass(this.ctx, site))) return this.plain(this.sub.apply(t), depth);
    // An integer literal's type is still overloaded in SML/NJ, and so is arithmetic on literals.
    if (isInt(this.sub.apply(t)) && softCode(this.ctx, site))
      return {
        k: 'var',
        name: this.name(`soft:${softClass(this.ctx, site)}${this.apart}`, false, '[INT]'),
      };
    // A word literal's type is overloaded too ('Z[WORD]).
    if (isWord(this.sub.apply(t)) && softWord(this.ctx, site))
      return {
        k: 'var',
        name: this.name(`soft:${softClass(this.ctx, site)}:word${this.apart}`, false, '[WORD]'),
      };
    const u = this.shallow(t);
    const inner = (x: Type, n: AnyNode) => this.term(x, n, depth + 1, wild);
    switch (site.kind) {
      case 'TupleExp':
      case 'TuplePat':
        if (u.tag === 'record' && isTupleRecord(u) && u.fields.length === site.elems.length)
          return { k: 'tuple', elems: u.fields.map((f, i) => inner(f.type, site.elems[i]!)) };
        break;
      case 'RecordExp':
      case 'RecordPat':
        if (u.tag === 'record' && !isTupleRecord(u) && u.rest === null) {
          const parts = site.fields.map((f) => ({
            label: f.label.name,
            node: 'exp' in f ? f.exp : f.pat,
          }));
          const fields = u.fields.map((f) => {
            const n = parts.find((x) => x.label === f.label)?.node;
            return { label: f.label, type: n ? inner(f.type, n) : this.plain(f.type, depth + 1) };
          });
          return { k: 'record', fields };
        }
        break;
      case 'ListExp':
      case 'ListPat':
        // The elements share one type: soft when all of them are.
        if (
          isList(u) &&
          site.elems.length > 0 &&
          site.elems.every((e) => {
            const x = this.ctx.finalType(e.id);
            return softCode(this.ctx, e) || (x !== null && !isInt(x));
          })
        )
          return list(inner(u.args[0]!, site.elems[0]!));
        break;
      case 'InfixConPat':
        if (isList(u) && site.op.name === '::' && site.op.qualifiers.length === 0)
          return list(inner(u.args[0]!, site.left));
        break;
      case 'LetExp':
        if (site.body.length > 0) return inner(t, site.body[site.body.length - 1]!);
        break;
      case 'FnExp':
        if (u.tag === 'arrow' && site.rules.length === 1) {
          const rule = site.rules[0]!;
          return { k: 'arrow', from: this.patTerm(u.from, rule.pat), to: inner(u.to, rule.exp) };
        }
        break;
      case 'ConAppPat':
      case 'AppExp': {
        // SOME x: an option of x's type.
        const some =
          site.kind === 'ConAppPat'
            ? site.con.name === 'SOME' && site.con.qualifiers.length === 0
            : site.fn.kind === 'VarExp' &&
              site.fn.name.name === 'SOME' &&
              this.ctx.definitionOf(site.fn).kind === 'basis';
        if (some && u.tag === 'con' && u.con.name === 'option')
          return { k: 'con', path: [], name: 'option', args: [inner(u.args[0]!, site.arg)] };
        // ref x: a ref of x's type ('Z[INT] ref for ref 0).
        if (
          site.kind === 'AppExp' &&
          site.fn.kind === 'VarExp' &&
          site.fn.name.name === 'ref' &&
          site.fn.name.qualifiers.length === 0 &&
          this.ctx.definitionOf(site.fn).kind === 'basis' &&
          u.tag === 'con' &&
          u.con.name === 'ref'
        )
          return { k: 'con', path: [], name: 'ref', args: [inner(u.args[0]!, site.arg)] };
        break;
      }
      case 'VarExp': {
        // A name bound by val in the same declaration has its expression's type, still
        // overloaded where that is (val i = ref 0: 'Z[INT] ref).
        const d = this.ctx.definitionOf(site);
        const vb = d.kind === 'pat' ? this.ctx.parent(d.pat.id) : null;
        if (
          vb?.kind === 'ValBind' &&
          d.kind === 'pat' &&
          vb.pat.id === d.pat.id &&
          this.ctx.topDecOf(vb.id)?.id === this.ctx.topDecOf(site.id)?.id &&
          u.tag === 'con' &&
          u.args.length > 0
        )
          return inner(t, vb.exp);
        break;
      }
    }
    return this.plain(t, depth);
  }

  /** An application that already failed: SML/NJ gives it no type. */
  private failed(site: AnyNode): boolean {
    return (site.kind === 'AppExp' || site.kind === 'InfixAppExp') && this.failedApps.has(site.id);
  }

  /** Follow variable bindings until a type that is not a bound variable. */
  private shallow(t: Type): Type {
    let cur = t;
    for (let i = 0; i < 100 && cur.tag === 'var'; i++) {
      const b = this.sub.binding(cur.id);
      if (!b) break;
      cur = b.to;
    }
    return cur;
  }

  private plain(u: Type, depth = 0): TypeTerm {
    if (depth > 60) return { k: 'var', name: '?' };
    if (u.tag !== 'var' && u.tag !== 'rigid' && u.alias !== undefined) {
      const a = u.alias;
      const display: TypeTerm = {
        k: 'con',
        path: a.path,
        name: a.name,
        args: a.args.map((x) => this.plain(x, depth + 1)),
      };
      const { alias: _alias, ...expanded } = u;
      expansions.set(display, this.plain(expanded, depth + 1));
      return display;
    }
    switch (u.tag) {
      case 'var': {
        const b = this.sub.binding(u.id);
        if (b) {
          // Shown as the code it was bound to: an int that only literals and overloaded
          // operators gave is still 'Z[INT] in SML/NJ.
          const site = this.bindingSite(u.id, 0);
          // A type bound from code that failed later is a type all the same.
          return site ? this.term(b.to, site, depth + 1, false) : this.plain(b.to, depth + 1);
        }
        // Literal variables carry their restriction in the solver, not in
        // the public Type contract. Recover their source while still unbound.
        const literal = this.bindingSite(u.id, 0);
        if (literal) return this.term(this.ctx.finalSubst.apply(u), literal, depth + 1, false);
        if (u.overload !== null) {
          const op = this.operators.get(u.id);
          if (op) return { k: 'var', name: this.name(`var:${u.id}`, u.eq, `[OL(${op})]`) };
          // Overloading settled in an earlier declaration: its default.
          const d = this.ctx.finalSubst.apply(u);
          if (d.tag !== 'var') return this.plain(d, depth + 1);
          return { k: 'var', name: this.name(`var:${u.id}`, u.eq, '[INT]') };
        }
        return { k: 'var', name: this.name(`var:${u.id}`, u.eq, '') };
      }
      case 'rigid':
        return { k: 'var', name: u.name };
      case 'con':
        return {
          k: 'con',
          path: u.con.path,
          name: u.con.name,
          args: u.args.map((x) => this.plain(x, depth + 1)),
        };
      case 'arrow':
        return { k: 'arrow', from: this.plain(u.from, depth + 1), to: this.plain(u.to, depth + 1) };
      case 'record': {
        if (isTupleRecord(u))
          return { k: 'tuple', elems: u.fields.map((f) => this.plain(f.type, depth + 1)) };
        // SML/NJ names a flexible record's other fields before the fields it shows.
        const rest = u.rest !== null ? this.name(`rest:${u.rest}`, false, '') : null;
        const t: TypeTerm = {
          k: 'record',
          fields: u.fields.map((f) => ({ label: f.label, type: this.plain(f.type, depth + 1) })),
          flexible: rest !== null,
        };
        if (rest !== null) this.rests.set(t, rest);
        return t;
      }
    }
  }

  /** The code whose type variable `v` was bound to, if the solver log says. */
  private bindingSite(v: TyVarId, depth: number): AnyNode | null {
    if (depth > 20) return null;
    const b = this.sub.binding(v);
    if (!b) {
      for (const c of this.ctx.constraints.values()) {
        if (c.kind !== 'equal' || c.actual.tag !== 'var' || c.actual.id !== v) continue;
        const s = siteOf(this.ctx, c, 'actual', []);
        if (
          (s.node.kind === 'ConstExp' || s.node.kind === 'ConstPat') &&
          (s.node.value.type === 'int' || s.node.value.type === 'word')
        )
          return s.node;
      }
      return null;
    }
    const c = this.ctx.constraints.get(b.cause);
    if (!c || c.kind !== 'equal') return null;
    if (c.prov.reason === 'annotation') return null;
    if (c.prov.reason === 'overload-default') return null;
    let side: 'expected' | 'actual' = 'actual';
    let paths = pathsOfVar(c.actual, v);
    let path = paths[0];
    if (!path) {
      side = 'expected';
      paths = pathsOfVar(c.expected, v);
      path = paths[0];
    }
    // Equality may introduce a fresh equality variable inside an already-bound
    // list/ref. Find the literal through the bindings preceding this one.
    if (!path) {
      const prior = new Subst(this.ctx.input.solverLog, (x) => x.seq < b.seq);
      for (const s of ['actual', 'expected'] as const) {
        const other = prior.apply(s === 'actual' ? c.expected : c.actual);
        for (const p of pathsOfVar(prior.apply(c[s]), v)) {
          const t = typeAt(other, p);
          if (!t || t.tag === 'var') continue;
          const site = siteOf(this.ctx, c, s === 'actual' ? 'expected' : 'actual', p);
          if (site.rest.length === 0) return site.node;
          let leaf = site.node;
          let rest = site.rest;
          while (leaf.kind === 'ListExp' && leaf.elems[0] && rest[0] === 'con.0') {
            leaf = leaf.elems[0];
            rest = rest.slice(1);
          }
          if (rest.length === 0) return leaf;
        }
      }
    }
    if (!path) return null;
    const otherSide = side === 'actual' ? 'expected' : 'actual';
    const other = typeAt(otherSide === 'actual' ? c.actual : c.expected, path);
    if (other?.tag === 'var') {
      const found = other.id !== v ? this.bindingSite(other.id, depth + 1) : null;
      if (found) return found;
    }
    // The same variable can occur in both the parameter and result of a
    // higher-order argument. A later occurrence may be the one that fixed
    // it, as the result of the function passed to foldl.
    for (const alternative of paths.slice(1)) {
      const t = typeAt(otherSide === 'actual' ? c.actual : c.expected, alternative);
      if (t?.tag === 'var' && t.id !== v) {
        const found = this.bindingSite(t.id, depth + 1);
        if (found) return found;
      }
    }
    if (!other || other.tag === 'var') return null;
    // A fn's result or parameter is its body or pattern (the (false, 7) of fn x => (false, 7)).
    let s = siteOf(this.ctx, c, otherSide, path);
    for (let i = 0; i < 10 && s.rest.length > 0 && intoFn(s) !== s; i++) s = intoFn(s);
    if (s.rest.length === 0 && s.node.kind !== 'TopDec') {
      if (!isInt(other) || softCode(this.ctx, s.node)) return s.node;
      // Checked down into a list or tuple, the constraint names the whole argument; the
      // trace names the piece that has the type (the 1 of hd [1, 2]).
      // Without a trace (trace: false), the elements of a list share one type: its first.
      let leaf = this.ctx.clashFocus(c.id).nodes.at(-1);
      if (!leaf && otherSide === 'actual')
        for (let n: AnyNode = s.node; n.kind === 'ListExp' && n.elems[0];) leaf = n = n.elems[0];
      if (
        otherSide === 'actual' &&
        leaf &&
        leaf.id !== s.node.id &&
        this.ctx.within(leaf.id, s.node.id) &&
        softCode(this.ctx, leaf)
      )
        return leaf;
    }
    // The domain of an overloaded operator, fixed from its operands.
    const n = this.ctx.node(c.prov.node);
    if (
      isInt(other) &&
      c.prov.reason === 'infix-operands' &&
      n?.kind === 'InfixAppExp' &&
      OVERLOADED_OPS.has(n.op.name) &&
      this.ctx.isBasis(n.op) &&
      softCode(this.ctx, n.left) &&
      softCode(this.ctx, n.right)
    )
      return n.left;
    return s.rest.length === 0 ? s.node : null;
  }
}

const list = (t: TypeTerm): TypeTerm => ({ k: 'con', path: [], name: 'list', args: [t] });
const isList = (t: Type): t is Type & { tag: 'con' } => t.tag === 'con' && t.con.name === 'list';

/** A constructor's type scheme, from the environment the program ends with. */
function constructorScheme(
  ctx: ExplainContext,
  qualifiers: readonly string[],
  name: string,
): Scheme | null {
  let env: StructureEnv | undefined = ctx.input.env;
  for (const q of qualifiers) env = env?.structures.get(q);
  const b = env?.values.get(name);
  if (!b || b.status === 'var') return null;
  const body = b.scheme.body;
  return body.tag === 'arrow'
    ? { ...b.scheme, body: { ...body, from: withtypeDomain(ctx, body.from, body.to, b.origin) } }
    : b.scheme;
}

/** Constructor occurrences, including a value bound directly to a constructor. */
function constructorOrigin(ctx: ExplainContext, e: Exp, depth = 0): NodeId | null {
  if (depth > 40 || e.kind !== 'VarExp') return null;
  const def = ctx.definitionOf(e);
  if (def.kind === 'con') return def.node.id;
  if (def.kind === 'pat') {
    const bind = ctx.parent(def.pat.id);
    return bind?.kind === 'ValBind' && bind.pat.id === def.pat.id
      ? constructorOrigin(ctx, bind.exp, depth + 1)
      : null;
  }
  if (def.kind === 'fun') return null;
  let env: StructureEnv | undefined = ctx.input.env;
  for (const q of e.name.qualifiers) env = env?.structures.get(q);
  const binding = env?.values.get(e.name.name);
  return binding && binding.status !== 'var' ? binding.origin : null;
}

/** What typing a pattern on its own found: whether it failed, and SML/NJ's first error in it. */
interface PatAlone {
  failed: boolean;
  first?: {
    readonly scheme: Scheme;
    readonly arg: TypeTerm;
    readonly failed: readonly [TypeTerm, TypeTerm];
    readonly pattern: string;
  };
}

/**
 * Integer code that SML/NJ gives one type variable: an arithmetic operator and
 * its operands, a variable and its uses, the branches of an if or a case, the
 * elements of a list. Each class is named by one of its nodes.
 */
const softClasses = new WeakMap<ExplainContext, Map<number, number>>();

function softClass(ctx: ExplainContext, n: AnyNode): number {
  let parent = softClasses.get(ctx);
  if (!parent) {
    parent = buildSoftClasses(ctx);
    softClasses.set(ctx, parent);
  }
  let r = n.id;
  for (let i = 0; i < 1000 && parent.has(r); i++) r = parent.get(r)!;
  return r;
}

function buildSoftClasses(ctx: ExplainContext): Map<number, number> {
  const parent = new Map<number, number>();
  const find = (x: number): number => {
    let r = x;
    while (parent.has(r)) r = parent.get(r)!;
    return r;
  };
  const union = (a: AnyNode, b: AnyNode) => {
    const x = find(a.id);
    const y = find(b.id);
    if (x !== y) parent.set(y, x);
  };
  for (const n of ctx.nodes.values()) {
    switch (n.kind) {
      case 'InfixAppExp':
        if (ARITHMETIC.has(n.op.name) && ctx.isBasis(n.op)) {
          union(n, n.left);
          union(n, n.right);
        } else if (OVERLOADED_OPS.has(n.op.name) && ctx.isBasis(n.op)) union(n.left, n.right);
        break;
      case 'AppExp': {
        if (n.fn.kind === 'VarExp' && (n.fn.name.name === '~' || n.fn.name.name === 'abs'))
          union(n, n.arg);
        // op + (a, b) is a + b.
        const pair = opPair(ctx, n);
        if (pair && ARITHMETIC.has(pair.op)) {
          union(n, pair.left);
          union(n, pair.right);
        } else if (pair) union(pair.left, pair.right);
        break;
      }
      case 'VarExp': {
        // A name from a finished declaration has its final type: SML/NJ resolves
        // overloading at the end of each declaration. Joining it to its definition
        // would let that declaration's annotation (val v = true : bool) fix a literal
        // it later clashes with (if c then v else 2), which is still overloaded.
        const d = ctx.definitionOf(n);
        if (d.kind === 'pat' && ctx.topDecOf(d.pat.id)?.id === ctx.topDecOf(n.id)?.id)
          union(d.pat, n);
        break;
      }
      case 'ValBind':
        if (n.pat.kind === 'VarPat') union(n.pat, n.exp);
        break;
      case 'IfExp':
        union(n, n.then);
        union(n, n.else);
        break;
      case 'LetExp':
        if (n.body.length > 0) union(n, n.body[n.body.length - 1]!);
        break;
      case 'CaseExp':
        for (const r of n.rules) {
          union(n.scrutinee, r.pat);
          union(n, r.exp);
        }
        break;
      case 'FnExp':
      case 'HandleExp':
        if (n.kind === 'HandleExp') union(n, n.exp);
        for (const r of n.rules) union(n.rules[0]!.exp, r.exp);
        if (n.kind === 'FnExp') for (const r of n.rules) union(n.rules[0]!.pat, r.pat);
        break;
      case 'ListExp':
      case 'ListPat':
        for (const e of n.elems) union(n.elems[0]!, e);
        break;
    }
  }
  return parent;
}

const VAR_OPEN = '\u0001';
const VAR_CLOSE = '\u0002';
const NAME_FIRST = '\u0003';

/**
 * Name the type variables of a finished message 'Z, 'Y, ... in the order they
 * appear, as SML/NJ does. A variable marked NAME_FIRST (a flexible record's
 * other fields) takes its name where the mark is.
 */
function nameVariables(text: string): string {
  const names = new Map<string, string>();
  const name = (id: string): string => {
    let n = names.get(id);
    if (n === undefined) {
      const k = names.size;
      n = String.fromCharCode(90 - (k % 26)) + (k >= 26 ? String(Math.floor(k / 26)) : '');
      names.set(id, n);
    }
    return n;
  };
  const re = new RegExp(
    `${NAME_FIRST}'*${VAR_OPEN}(\\d+)${VAR_CLOSE}[^${NAME_FIRST}]*${NAME_FIRST}|${VAR_OPEN}(\\d+)${VAR_CLOSE}`,
    'g',
  );
  return text.replace(re, (_m, first: string | undefined, id: string | undefined) => {
    if (first !== undefined) {
      name(first);
      return '';
    }
    return name(id!);
  });
}

/** The type SML/NJ gives code whose own check failed; it agrees with any type. */
const WILDCARD: TypeTerm = { k: 'var', name: '_' };
const isWildcard = (t: TypeTerm): boolean => t.k === 'var' && t.name === '_';
const isMeta = (t: TypeTerm): boolean => t.k === 'var' && t.name.includes(VAR_OPEN);
const markOf = (t: TypeTerm): string => (t.k === 'var' ? (/\[.*\]$/.exec(t.name)?.[0] ?? '') : '');

// Keep the semantic expansion alongside the printed abbreviation. In particular,
// two occurrences with the same display name can come from different scopes.
const expansions = new WeakMap<TypeTerm, TypeTerm>();

function expand(t: TypeTerm): TypeTerm {
  return expansions.get(t) ?? t;
}

function occurs(v: string, t: TypeTerm): boolean {
  t = expand(t);
  switch (t.k) {
    case 'var':
      return t.name === v;
    case 'con':
      return t.args.some((a) => occurs(v, a));
    case 'arrow':
      return occurs(v, t.from) || occurs(v, t.to);
    case 'tuple':
      return t.elems.some((e) => occurs(v, e));
    case 'record':
      return t.fields.some((f) => occurs(v, f.type));
  }
}

function substitute(t: TypeTerm, sub: ReadonlyMap<string, TypeTerm>, depth = 0): TypeTerm {
  if (depth > 60) return t;
  const go = (x: TypeTerm) => substitute(x, sub, depth + 1);
  const expansion = expansions.get(t);
  if (expansion) {
    // Copy the display independently, then carry its substituted meaning along.
    const display = go({ ...t });
    expansions.set(display, go(expansion));
    return display;
  }
  switch (t.k) {
    case 'var': {
      const b = sub.get(t.name);
      return b ? go(b) : t;
    }
    case 'con':
      return { ...t, args: t.args.map(go) };
    case 'arrow':
      return { k: 'arrow', from: go(t.from), to: go(t.to) };
    case 'tuple':
      return { k: 'tuple', elems: t.elems.map(go) };
    case 'record':
      return { ...t, fields: t.fields.map((f) => ({ label: f.label, type: go(f.type) })) };
  }
}

/**
 * Unify two printed types left to right, as SML/NJ does, until they clash. SML/NJ
 * prints both types after the failed unification, with the variables it bound on
 * the way, so `'Z list * 'Z list` against `'Y[INT] list * 'X[INT]` prints as
 * `'Z[INT] list * 'Z[INT] list`. Later pairs share the bindings of earlier ones. Returns
 * the bindings and the two types where unification failed.
 */
function unifyTerms(
  pairs: readonly (readonly [TypeTerm, TypeTerm])[],
  sub = new Map<string, TypeTerm>(),
): { sub: Map<string, TypeTerm>; failed: readonly [TypeTerm, TypeTerm] | null } {
  let failed: readonly [TypeTerm, TypeTerm] | null = null;
  const resolve = (t: TypeTerm): TypeTerm => {
    let cur = expand(t);
    for (let i = 0; i < 100 && cur.k === 'var' && sub.has(cur.name); i++)
      cur = expand(sub.get(cur.name)!);
    return cur;
  };
  // A variable can take the other type: not a written 'a, not an equality variable given a
  // function, and an overloaded one only another variable or a type without arguments. A
  // literal's must be int; an operator's takes any such type (string, bool, Counter.t), as
  // SML/NJ only checks the operator is defined there at the end of the declaration.
  const bindable = (v: TypeTerm & { k: 'var' }, t: TypeTerm): boolean => {
    if (!isMeta(v) || occurs(v.name, substitute(t, sub))) return false;
    if (v.name.startsWith("''") && !equalityType(t)) return false;
    const mark = markOf(v);
    if (mark === '') return true;
    if (t.k === 'var') return isMeta(t);
    if (t.k !== 'con' || t.args.length > 0) return false;
    if (mark === '[WORD]') return t.name === 'word' && t.path.length === 0;
    return mark !== '[INT]' || (t.name === 'int' && t.path.length === 0);
  };
  const go = (x0: TypeTerm, y0: TypeTerm, depth: number): boolean => {
    const ok = step(x0, y0, depth);
    if (!ok) failed ??= [resolve(x0), resolve(y0)];
    return ok;
  };
  const step = (x0: TypeTerm, y0: TypeTerm, depth: number): boolean => {
    if (depth > 60) return false;
    const x = resolve(x0);
    const y = resolve(y0);
    if (isWildcard(x) || isWildcard(y)) return true;
    if (x.k === 'var' && y.k === 'var') {
      if (x.name === y.name) return true;
      if (isMeta(x) && isMeta(y)) {
        // An int literal and a word literal never have one type.
        const lit = (v: TypeTerm) =>
          markOf(v) === '[INT]' || markOf(v) === '[WORD]' ? markOf(v) : '';
        if (lit(x) !== '' && lit(y) !== '' && lit(x) !== lit(y)) return false;
        // The variable that says more stays: a literal's [INT] or [WORD], then an operator's.
        const rank = (v: TypeTerm) => (lit(v) !== '' ? 2 : markOf(v) !== '' ? 1 : 0);
        if (rank(x) >= rank(y)) sub.set(y.name, x);
        else sub.set(x.name, y);
        return true;
      }
    }
    if (x.k === 'var' && bindable(x, y)) {
      sub.set(x.name, y);
      return true;
    }
    if (y.k === 'var' && bindable(y, x)) {
      sub.set(y.name, x);
      return true;
    }
    if (x.k === 'var' || y.k === 'var' || x.k !== y.k) return false;
    switch (x.k) {
      case 'con': {
        const b = y as typeof x;
        if (x.name !== b.name || x.path.join('.') !== b.path.join('.')) return false;
        if (x.args.length !== b.args.length) return false;
        return x.args.every((a, i) => go(a, b.args[i]!, depth + 1));
      }
      case 'arrow': {
        const b = y as typeof x;
        return go(x.from, b.from, depth + 1) && go(x.to, b.to, depth + 1);
      }
      case 'tuple': {
        const b = y as typeof x;
        if (x.elems.length !== b.elems.length) return false;
        return x.elems.every((e, i) => go(e, b.elems[i]!, depth + 1));
      }
      case 'record': {
        const b = y as typeof x;
        if (x.flexible || b.flexible || x.fields.length !== b.fields.length) return false;
        return x.fields.every((f, i) => {
          const g = b.fields[i]!;
          return f.label === g.label && go(f.type, g.type, depth + 1);
        });
      }
    }
  };
  for (const [a, b] of pairs) if (!go(a, b, 0)) break;
  return { sub, failed };
}

/** The bracketed kind of a failed unification, from the two types that clashed. */
function failureTag(failed: readonly [TypeTerm, TypeTerm]): string {
  const [x, y] = failed;
  const rigid = (t: TypeTerm) => t.k === 'var' && !isMeta(t);
  if (overloaded(x) || overloaded(y))
    return rigid(x) || rigid(y)
      ? '[overload - user bound tyvar]'
      : '[overload - bad instantiation]';
  if (rigid(x) || rigid(y)) return '[UBOUND match]';
  return '[tycon mismatch]';
}

/** A type SML/NJ surely compares with =; anything it might not is left alone. */
function equalityType(t: TypeTerm): boolean {
  t = expand(t);
  switch (t.k) {
    case 'var':
      return isMeta(t) || t.name.startsWith("''");
    case 'con':
      return (
        t.path.length === 0 &&
        ['int', 'string', 'char', 'bool', 'word', 'unit', 'list', 'option', 'order'].includes(
          t.name,
        ) &&
        t.args.every(equalityType)
      );
    case 'tuple':
      return t.elems.every(equalityType);
    case 'record':
      return !t.flexible && t.fields.every((f) => equalityType(f.type));
    case 'arrow':
      return false;
  }
}

/** A type an overloaded operator can work at (or one not known yet). */
function overloadable(t: Type | null): boolean {
  if (!t || t.tag === 'var') return true;
  return (
    t.tag === 'con' &&
    t.con.path.length === 0 &&
    ['int', 'real', 'word', 'char', 'string'].includes(t.con.name)
  );
}

/**
 * The substitution when SML/NJ unifies at constraint `c`: what earlier
 * constraints bound. An application or operator is unified with its operands
 * after SML/NJ has typed them, while inference may solve the operator's constraint
 * first (`1 :: !r`), so what the code inside it bound counts too.
 */
function before(ctx: ExplainContext, c: Constraint): Subst {
  const operands = c.prov.reason === 'app-arg' || c.prov.reason === 'infix-operands';
  return new Subst(ctx.input.solverLog, (b) => {
    if (b.cause < c.id) return true;
    if (!operands || b.cause === c.id) return false;
    const o = ctx.constraints.get(b.cause);
    // Overloading is resolved at the end of the declaration, after all this.
    if (!o || o.prov.reason === 'overload-default') return false;
    return o.prov.node !== c.prov.node && ctx.within(o.prov.node, c.prov.node);
  });
}

/** A type without arguments: a type constructor such as string, or unit. */
function nullary(t: Type): boolean {
  return (t.tag === 'con' && t.args.length === 0) || (t.tag === 'record' && t.fields.length === 0);
}

/** The not-yet-known result type in clause lines. */
const RESULT: Type = { tag: 'var', id: -2, eq: false, overload: null };

const isInt = (t: Type) => t.tag === 'con' && t.con.name === 'int' && t.con.path.length === 0;
const isWord = (t: Type) => t.tag === 'con' && t.con.name === 'word' && t.con.path.length === 0;

/** A word literal, or the Basis's arithmetic on word literals: SML/NJ shows its type as 'Z[WORD]. */
function softWord(ctx: ExplainContext, n: AnyNode, depth = 0): boolean {
  if (depth > 20) return false;
  if (n.kind === 'ConstExp' || n.kind === 'ConstPat') return n.value.type === 'word';
  if (n.kind === 'VarExp') {
    const d = ctx.definitionOf(n);
    return (
      d.kind === 'pat' &&
      ctx.topDecOf(d.pat.id)?.id === ctx.topDecOf(n.id)?.id &&
      softWord(ctx, d.pat, depth + 1)
    );
  }
  if (n.kind === 'VarPat') {
    const p = ctx.parent(n.id);
    if (p?.kind === 'ValBind' && p.pat.id === n.id) return softWord(ctx, p.exp, depth + 1);
    return softCode(ctx, n, depth + 1);
  }
  if (n.kind === 'LetExp' && n.body.length > 0)
    return softWord(ctx, n.body[n.body.length - 1]!, depth + 1);
  const pair = opPair(ctx, n);
  if (pair)
    return (
      ARITHMETIC.has(pair.op) &&
      softWord(ctx, pair.left, depth + 1) &&
      softWord(ctx, pair.right, depth + 1)
    );
  return (
    n.kind === 'InfixAppExp' &&
    ARITHMETIC.has(n.op.name) &&
    ctx.isBasis(n.op) &&
    softWord(ctx, n.left, depth + 1) &&
    softWord(ctx, n.right, depth + 1)
  );
}

/** A flexible record as SML/NJ 110.99.3 prints it: {email:'Y; 'Z}. */
function print(t: TypeTerm, types: SmlnjTypes): string {
  const s = printTypeTerm(t);
  const rest = types.rests.get(t);
  // SML/NJ names the other fields before the fields it shows.
  return t.k === 'record' && rest
    ? `${NAME_FIRST}${rest}${NAME_FIRST}${s.replace(/, \.\.\.\}$/, `; ${rest}}`)}`
    : s;
}

/** The part of a printed type at a clash path (arrow.from, tuple.2, con.0, ...). */
function termAt(t: TypeTerm, path: readonly string[]): TypeTerm | null {
  let cur: TypeTerm = t;
  for (const s of path) {
    const seg = parseSegment(s);
    if (!seg) return null;
    if (seg.kind === 'from' || seg.kind === 'to') {
      if (cur.k !== 'arrow') return null;
      cur = seg.kind === 'from' ? cur.from : cur.to;
    } else if (cur.k === 'tuple') {
      const e = cur.elems[Number(seg.label) - 1];
      if (!e) return null;
      cur = e;
    } else if (cur.k === 'record') {
      const f = cur.fields.find((x) => x.label === seg.label);
      if (!f) return null;
      cur = f.type;
    } else if (cur.k === 'con') {
      const i = Number(seg.label);
      const a = cur.args[i] ?? cur.args[i - 1];
      if (!a) return null;
      cur = a;
    } else return null;
  }
  return cur;
}

const overloaded = (t: TypeTerm | null) => t?.k === 'var' && /\[(INT|WORD|OL\()/.test(t.name);
const mentionsOverloaded = (s: string) => /\[(INT|WORD|OL\()/.test(s);

const OVERLOADED_OPS = new Set(['+', '-', '*', 'div', 'mod', '<', '>', '<=', '>=', '~', 'abs']);

export function smlnjMessage(
  ctx: ExplainContext,
  code: DiagnosticCode,
  clash: RawClash,
  c: Constraint | undefined,
  E: SideEvidence | null,
  A: SideEvidence | null,
): string | null {
  const m = smlnjText(ctx, code, clash, c, E, A);
  return m === null ? null : nameVariables(m);
}

function smlnjText(
  ctx: ExplainContext,
  code: DiagnosticCode,
  clash: RawClash,
  c: Constraint | undefined,
  E: SideEvidence | null,
  A: SideEvidence | null,
): string | null {
  void code;
  if (clash.kind === 'unresolved-flex-record') {
    // The declaration that could not be generalized: its first #label or ... pattern.
    const top = ctx.topDecOf(clash.node) ?? ctx.node(clash.node);
    const n = top
      ? [top, ...descendants(ctx, top)]
          .filter((x) => x.kind === 'SelectorExp' || (x.kind === 'RecordPat' && x.flexible))
          .sort((a, b) => a.span.start - b.span.start)[0]
      : undefined;
    const labels =
      n?.kind === 'SelectorExp'
        ? [n.label.name]
        : n?.kind === 'RecordPat'
          ? n.fields.map((f) => f.label.name)
          : [];
    const label = labels.length > 0 ? ` besides ${labels.map((l) => `#${l}`).join(',')}` : '';
    return `unresolved flex record\n   (can't tell what fields there are${label})`;
  }
  if (!c) return null;
  const node = ctx.node(c.prov.node);
  if (!node) return null;

  // SML/NJ lets an overloaded operator's type variable take any type without arguments
  // (string, bool, unit) and checks at the end of the declaration that the operator is
  // defined there. Any other type (a tuple, a list, a function) fails at once, where the
  // two types meet: an operator and operand that do not agree.
  const atOnce =
    clash.kind === 'not-in-overload-class' && c?.kind === 'equal' && !nullary(clash.type);
  if (clash.kind === 'not-in-overload-class' && !atOnce) {
    const op = overloadedOperator(ctx, clash, c)?.name;
    const types = new SmlnjTypes(ctx, ctx.finalSubst, new Map());
    return [
      'overloaded variable not defined at type',
      ...(op ? [`  symbol: ${op}`] : []),
      `  type: ${printTypeTerm(types.term(clash.type, null))}`,
    ].join('\n');
  }
  if (c.kind !== 'equal') return null;

  // The types before the failed constraint: SML/NJ's own partial unification is redone
  // below (unifyTerms), so what the solver bound on the way is left out here.
  const sub = before(ctx, c);
  const operators = new Map<TyVarId, string>();
  for (const o of ctx.constraints.values()) {
    if (o.kind !== 'overload') continue;
    const t = sub.apply(o.type);
    if (t.tag === 'var' && !operators.has(t.id)) operators.set(t.id, o.operator);
  }
  const failedApps = new Set<number>();
  for (const cl of ctx.input.clashes) {
    const o = 'constraint' in cl ? ctx.constraints.get(cl.constraint) : undefined;
    if (o && o.id < c.id && (o.prov.reason === 'app-arg' || o.prov.reason === 'infix-operands'))
      failedApps.add(o.prov.node);
  }
  const types = new SmlnjTypes(ctx, sub, operators, failedApps, c);
  let terms: { expected: TypeTerm; actual: TypeTerm } | null = null;
  let wholeFailure: readonly [TypeTerm, TypeTerm] | null = null;
  // Inference checks an argument against the parameter type element by element (the 1 in
  // `map size [1, 2, 3]`); SML/NJ compares the whole argument with the whole domain.
  const whole = wholeArgument(ctx, c, node);
  const termOf = (s: 'expected' | 'actual'): TypeTerm => {
    if (!terms) {
      const raw = (x: 'expected' | 'actual') => {
        let t = whole
          ? x === 'expected'
            ? whole.domain
            : whole.operand
          : x === 'expected'
            ? c.expected
            : c.actual;
        if (x === 'expected') {
          const origin =
            node.kind === 'AppExp'
              ? constructorOrigin(ctx, node.fn)
              : node.kind === 'ConAppPat' ||
                  node.kind === 'InfixConPat' ||
                  node.kind === 'InfixAppExp'
                ? constructorOrigin(ctx, {
                    kind: 'VarExp',
                    opPrefixed: false,
                    id: node.id,
                    span: node.span,
                    name: node.kind === 'ConAppPat' ? node.con : node.op,
                  })
                : null;
          const fn =
            node.kind === 'AppExp' && origin !== null
              ? ctx.finalType(node.fn.id)
              : node.kind === 'InfixAppExp' &&
                  constructorScheme(ctx, node.op.qualifiers, node.op.name)
                ? ctx.finalType(node.op.id)
                : null;
          const result =
            fn?.tag === 'arrow'
              ? fn.to
              : node.kind === 'ConAppPat' || node.kind === 'InfixConPat'
                ? ctx.finalType(node.id)
                : null;
          if (result) t = withtypeDomain(ctx, t, result, origin);
        }
        return types.term(
          t,
          whole ? (x === 'expected' ? null : whole.arg) : siteForSide(ctx, c, node, x),
        );
      };
      const e = raw('expected');
      const a = raw('actual');
      // Types that do unify are printed as they were: the clash is somewhere SML/NJ would
      // not look. A circular type shows what SML/NJ bound before the occurs check failed
      // (xs :: xs: 'Z * 'Z list against 'Z * 'Z).
      const u0 = unifyTerms([[e, a]]);
      const u = clash.kind === 'circular' && !u0.failed ? { sub: new Map(), failed: null } : u0;
      wholeFailure = clash.kind === 'circular' ? null : u.failed;
      terms = u.failed
        ? { expected: types.substitute(e, u.sub), actual: types.substitute(a, u.sub) }
        : { expected: e, actual: a };
    }
    return terms[s];
  };
  const side = (s: 'expected' | 'actual'): string => print(termOf(s), types);

  const tag = (): string => {
    if (clash.kind === 'circular') return '[circularity]';
    if (clash.kind === 'not-equality') {
      // Where SML/NJ's unification failed: an equality variable against a written 'a
      // ([UBOUND match]), or against a type that does not admit equality: 'a list, 'a t
      // for datatype 'a t = C of 'a ([equality type required]). A failure elsewhere (an
      // abbreviation the printed types do not expand) leaves the clash's own type.
      termOf('expected');
      const eqVar = (t: TypeTerm) => t.k === 'var' && t.name.startsWith("''");
      if (wholeFailure && (eqVar(wholeFailure[0]) || eqVar(wholeFailure[1]))) {
        const [x, y] = wholeFailure;
        const other = eqVar(x) ? y : x;
        return other.k === 'var' && !isMeta(other) ? '[UBOUND match]' : '[equality type required]';
      }
      return ctx.finalSubst.apply(clash.type).tag === 'rigid'
        ? '[UBOUND match]'
        : '[equality type required]';
    }
    // Records with other fields are other types to SML/NJ, unless one of them is
    // flexible (a pattern with ..., or a #label selector).
    if (clash.kind === 'record-fields') {
      const flexible = (t: TypeTerm) => t.k === 'record' && t.flexible === true;
      return flexible(termOf('expected')) || flexible(termOf('actual'))
        ? '[record labels]'
        : '[tycon mismatch]';
    }
    if (clash.kind === 'rigid') {
      const both = `${side('expected')} ${side('actual')}`;
      return mentionsOverloaded(both) ? '[overload - user bound tyvar]' : '[UBOUND match]';
    }
    if (clash.kind === 'not-in-overload-class') {
      termOf('expected');
      return wholeFailure ? failureTag(wholeFailure) : '[overload - bad instantiation]';
    }
    if (clash.kind === 'mismatch') {
      termOf('expected');
      if (wholeFailure) return failureTag(wholeFailure);
      if (!whole) {
        const parts = [
          termAt(termOf('expected'), clash.path),
          termAt(termOf('actual'), clash.path),
        ];
        if (parts.some(overloaded)) return '[overload - bad instantiation]';
      }
      // The code at the clash itself is an integer literal (or arithmetic on literals).
      for (const x of [E, A])
        if (x && x.site.rest.length === 0 && isInt(x.type) && softCode(ctx, x.site.node))
          return '[overload - bad instantiation]';
    }
    return '[tycon mismatch]';
  };
  // Lines are computed before the tag, so type variables are named in print order.
  const message = (
    head: string,
    lines: string[],
    where: string,
    failed?: readonly [TypeTerm, TypeTerm] | null,
  ): string => {
    const t = failed ? failureTag(failed) : tag();
    return [`${head} ${t}`, ...lines, `  ${where}`].join('\n');
  };
  const inExp = (n: AnyNode) => `in expression: ${printAny(ctx, n)}`;

  if (c.prov.reason === 'list-elems') {
    const m = listMessage(ctx, types, c);
    if (m) return m;
  }

  // Inference checks a val pattern against the expression's type piece by piece, so a clash
  // can be inside the pattern (SOME (a, b) against int option). SML/NJ types the pattern
  // on its own and reports the whole pattern against the whole expression.
  // A pattern that does not type on its own: SML/NJ types patterns bottom-up and reports
  // the first constructor application whose argument does not fit.
  const top = outermostPattern(ctx, node);
  if (top) {
    const alone: PatAlone = { failed: false };
    const sub = new Map<string, TypeTerm>();
    types.patAlone(top, sub, alone);
    const f = alone.first;
    if (f) {
      return [
        `constructor and argument do not agree in pattern ${failureTag(f.failed)}`,
        `  constructor: ${printScheme(f.scheme)}`,
        `  argument:    ${print(types.substitute(f.arg, sub), types)}`,
        `  in pattern: ${f.pattern}`,
      ].join('\n');
    }
  }
  // Inference checks a later clause's patterns against the first clause's; SML/NJ types each
  // clause on its own and unifies the clauses whole.
  const param = [node, ...ctx.ancestors(node.id)].find((a, i, all) => {
    const up = all[i + 1];
    return up?.kind === 'FunClause' && up.params.some((p) => p.id === a.id);
  });
  const clause = param ? ctx.parent(param.id) : null;
  if (clause?.kind === 'FunClause') {
    const m = clausesMessage(ctx, types, clause);
    if (m) return m;
  }
  const bound = [node, ...ctx.ancestors(node.id)].find((a) => a.kind === 'ValBind');
  if (
    bound?.kind === 'ValBind' &&
    c.prov.reason !== 'val-binding' &&
    c.prov.reason !== 'annotation' &&
    ctx.within(node.id, bound.pat.id)
  ) {
    const dec = valDecMessage(ctx, types, bound);
    if (dec) return dec;
  }

  switch (c.prov.reason) {
    case 'app-arg':
    case 'infix-operands':
    case 'list-elems':
    case 'equality':
    case 'overload':
    case 'constructor': {
      // An operator whose type is not known to be a function yet: SML/NJ unifies it with
      // `operand -> result`, so `x x` fails there, before any domain exists.
      if (clash.kind === 'circular' && c.prov.reason === 'app-arg' && node.kind === 'AppExp') {
        const f = [...ctx.constraints.values()].find(
          (o) => o.kind === 'equal' && o.prov.reason === 'app-fn' && o.prov.node === node.id,
        );
        const sub0 = f ? ctx.substAt(f.id - 1) : null;
        if (f?.kind === 'equal' && sub0 && sub0.apply(f.actual).tag === 'var') {
          const before = new SmlnjTypes(ctx, sub0, operators);
          const rator = printTypeTerm(before.term(f.actual, node.fn));
          return `operator is not a function [circularity]\n  operator: ${rator}\n  ${inExp(node)}`;
        }
      }
      if (node.kind === 'ConAppPat' || node.kind === 'InfixConPat') {
        const result = ctx.finalType(node.id);
        const dom = termOf('expected');
        const con = result
          ? printTypeTerm({ k: 'arrow', from: dom, to: types.term(result, null) })
          : side('expected');
        const lines = [`  constructor: ${con}`, `  argument:    ${side('actual')}`];
        return message(
          'constructor and argument do not agree in pattern',
          lines,
          `in pattern: ${printPat(ctx, node)}`,
        );
      }
      // An overloaded operator: SML/NJ gives it 'Z[OL(+)] * 'Z[OL(+)] and unifies that with
      // the operands, left first (inference fixes the type from a literal operand instead).
      if (
        (clash.kind === 'mismatch' || clash.kind === 'rigid' || atOnce) &&
        node.kind === 'InfixAppExp' &&
        OVERLOADED_OPS.has(node.op.name) &&
        ctx.isBasis(node.op)
      ) {
        const l = ownType(ctx, node.left);
        const r = ownType(ctx, node.right);
        if (l && r) {
          const v: TypeTerm = { k: 'var', name: types.name('op', false, `[OL(${node.op.name})]`) };
          const domain: TypeTerm = { k: 'tuple', elems: [v, v] };
          const operand: TypeTerm = {
            k: 'tuple',
            elems: [types.term(l, node.left), types.term(r, node.right)],
          };
          const { sub, failed } = unifyTerms([[domain, operand]]);
          if (failed) {
            const lines = [
              `  operator domain: ${printTypeTerm(substitute(domain, sub))}`,
              `  operand:         ${printTypeTerm(substitute(operand, sub))}`,
            ];
            return [
              `operator and operand do not agree ${failureTag(failed)}`,
              ...lines,
              `  ${inExp(node)}`,
            ].join('\n');
          }
        }
      }
      // The same for `op +` applied to its operands.
      if (
        (clash.kind === 'mismatch' || clash.kind === 'rigid' || atOnce) &&
        node.kind === 'AppExp' &&
        node.fn.kind === 'VarExp' &&
        node.fn.name.qualifiers.length === 0 &&
        OVERLOADED_OPS.has(node.fn.name.name) &&
        ctx.isBasis(node.fn.name)
      ) {
        const at = ctx.finalType(node.arg.id);
        if (at) {
          const op = node.fn.name.name;
          const v: TypeTerm = { k: 'var', name: types.name('op', false, `[OL(${op})]`) };
          const domain: TypeTerm = op === '~' || op === 'abs' ? v : { k: 'tuple', elems: [v, v] };
          const operand = types.term(at, node.arg);
          const { sub, failed } = unifyTerms([[domain, operand]]);
          if (failed)
            return [
              `operator and operand do not agree ${failureTag(failed)}`,
              `  operator domain: ${printTypeTerm(substitute(domain, sub))}`,
              `  operand:         ${printTypeTerm(substitute(operand, sub))}`,
              `  ${inExp(node)}`,
            ].join('\n');
        }
      }
      const lines = [
        `  operator domain: ${side('expected')}`,
        `  operand:         ${side('actual')}`,
      ];
      return message('operator and operand do not agree', lines, inExp(node));
    }
    case 'app-fn': {
      const lines = [`  operator: ${side('actual')}`];
      return message('operator is not a function', lines, inExp(node));
    }
    case 'if-branches': {
      const lines = [`  then branch: ${side('expected')}`, `  else branch: ${side('actual')}`];
      return message('types of if branches do not agree', lines, inExp(node));
    }
    case 'if-cond': {
      const lines = [`  test expression: ${side('actual')}`];
      return message('test expression in if is not of type bool', lines, inExp(node));
    }
    case 'bool-operand': {
      const lines = [
        `  ${node.kind === 'WhileExp' ? 'test expression' : 'operand'}: ${side('actual')}`,
      ];
      const head =
        node.kind === 'WhileExp'
          ? 'test expression in while is not of type bool'
          : `operand of ${node.kind === 'OrelseExp' ? 'orelse' : 'andalso'} is not of type bool`;
      return message(head, lines, inExp(node));
    }
    case 'match-pattern':
    case 'match-result': {
      const related = c.prov.related.map((id) => ctx.node(id));
      const object = related[0];
      if (c.prov.reason === 'match-pattern' && object && isExp(object)) {
        // The case object against its rules.
        const caseExp = [...ctx.ancestors(node.id)].find((a) => a.kind === 'CaseExp') ?? node;
        const lines = [`  rule domain: ${side('actual')}`, `  object: ${side('expected')}`];
        return message('case object and rules do not agree', lines, inExp(caseExp));
      }
      const rule =
        node.kind === 'MatchRule'
          ? node
          : (ruleWithArm(node, c.prov.span) ??
            [node, ...ctx.ancestors(node.id)].find((a): a is MatchRule => a.kind === 'MatchRule'));
      if (rule && A) {
        const r = ruleLines(ctx, types, rule, related[0], side('expected'));
        if (r)
          return message(
            'types of rules do not agree',
            r.lines,
            `in rule: ${printRule(ctx, rule)}`,
            r.failed,
          );
      }
      const lines = [`  earlier rule(s): ${side('expected')}`, `  this rule: ${side('actual')}`];
      return message('types of rules do not agree', lines, inExp(node));
    }
    case 'clause-params': {
      // The rules of a fn: SML/NJ types each rule on its own and unifies them.
      const arm = fnRule(ctx, node);
      if (arm) {
        const r = ruleLines(ctx, types, arm, ctx.node(c.prov.related[0] ?? -1), side('expected'));
        if (r)
          return message(
            'types of rules do not agree',
            r.lines,
            `in rule: ${printRule(ctx, arm)}`,
            r.failed,
          );
      }
      const bind = enclosing(ctx, node, 'FunBind');
      if (node.kind === 'FunClause' && node.resultTy && bind) {
        // Here clause-params compares written result types, not parameter types.
        // SML/NJ prints the complete clause arrow in either case.
        const clauseType = (s: 'expected' | 'actual') => {
          const cl = s === 'actual' ? node : ctx.node(c.prov.related[0] ?? -1);
          if (cl?.kind !== 'FunClause') return side(s);
          let t = termOf(s);
          for (const p of [...cl.params].reverse()) {
            const pt = ctx.finalType(p.id);
            t = {
              k: 'arrow',
              from: pt ? types.patTerm(pt, p) : types.fresh(`input:${p.id}`),
              to: t,
            };
          }
          return printTypeTerm(t);
        };
        return message(
          'parameter or result constraints of clauses do not agree',
          [
            `  this clause:      ${clauseType('actual')}`,
            `  previous clauses:      ${clauseType('expected')}`,
          ],
          `in declaration: ${printFunBind(ctx, bind)}`,
        );
      }
      // SML/NJ compares whole clause types before it looks at the results.
      const clause = (s: 'expected' | 'actual') => {
        const x = s === 'expected' ? E : A;
        const site = x && x.site.rest.length === 0 ? x.site.node : null;
        const from = types.term(s === 'expected' ? c.expected : c.actual, site);
        return printTypeTerm({ k: 'arrow', from, to: types.term(RESULT, null) });
      };
      const lines = [
        `  this clause:      ${clause('actual')}`,
        `  previous clauses:      ${clause('expected')}`,
      ];
      return message(
        'parameter or result constraints of clauses do not agree',
        lines,
        `in declaration: ${bind ? printFunBind(ctx, bind) : printAny(ctx, node)}`,
      );
    }
    case 'clause-result':
    case 'fun-result': {
      const arm = c.prov.reason === 'clause-result' ? fnRule(ctx, node) : null;
      if (arm) {
        const r = ruleLines(ctx, types, arm, ctx.node(c.prov.related[0] ?? -1), side('expected'));
        if (r)
          return message(
            'types of rules do not agree',
            r.lines,
            `in rule: ${printRule(ctx, arm)}`,
            r.failed,
          );
      }
      const bind = enclosing(ctx, node, 'FunBind');
      if (!bind) {
        // The body of a fn: its rules.
        const lines = [`  earlier rule(s): ${side('expected')}`, `  this rule: ${side('actual')}`];
        return message('types of rules do not agree', lines, inExp(node));
      }
      // A curried function read SML/NJ's way: its body is a case whose object may have failed,
      // and then SML/NJ has no type for the body (_).
      let actual = side('actual');
      if (node.kind === 'FunClause' && node.params.length > 1 && caseObjectFailed(ctx, node)) {
        const peel = (t: TypeTerm, k: number): TypeTerm =>
          k === 0
            ? WILDCARD
            : t.k === 'arrow'
              ? { k: 'arrow', from: t.from, to: peel(t.to, k - 1) }
              : t;
        actual = printTypeTerm(peel(termOf('actual'), node.params.length - 1));
      }
      const lines = [`  expression:  ${actual}`, `  result type:  ${side('expected')}`];
      return message(
        'right-hand-side of clause does not agree with function result type',
        lines,
        `in declaration: ${printFunBind(ctx, bind)}`,
      );
    }
    case 'fun-param': {
      // A curried function read SML/NJ's way: its inputs (the case object) against the
      // patterns of its clauses (the rules).
      const clause = enclosing(ctx, node, 'FunClause');
      const bind = clause ? enclosing(ctx, clause, 'FunBind') : null;
      if (!clause || !bind || clause.params.length < 2) return null;
      const patterns: TypeTerm[] = clause.params.map((p) => {
        const t = ctx.finalType(p.id);
        return t ? types.patTerm(t, p) : types.fresh(String(p.id));
      });
      const inputs: TypeTerm[] = clause.params.map((p, i) =>
        i === 0 ? termOf('expected') : types.fresh(`input:${p.id}`),
      );
      const domain: TypeTerm = { k: 'tuple', elems: patterns };
      const object: TypeTerm = { k: 'tuple', elems: inputs };
      const { sub, failed } = unifyTerms([[domain, object]]);
      const args = `(${clause.params.map(() => 'arg').join(',')})`;
      return [
        `case object and rules do not agree ${failed ? failureTag(failed) : '[tycon mismatch]'}`,
        `  rule domain: ${printTypeTerm(substitute(domain, sub))}`,
        `  object: ${printTypeTerm(substitute(object, sub))}`,
        `  in expression: ${printCase(args, funRules(ctx, bind))}`,
      ].join('\n');
    }
    case 'annotation': {
      if (node.kind === 'FunClause') {
        const bind = enclosing(ctx, node, 'FunBind');
        const lines = [`  expression:  ${side('actual')}`, `  result type:  ${side('expected')}`];
        return message(
          'right-hand-side of clause does not agree with function result type',
          lines,
          `in declaration: ${bind ? printFunBind(ctx, bind) : printAny(ctx, node)}`,
        );
      }
      if (node.kind === 'AnnotPat') {
        const bindings = new Map<string, TypeTerm>();
        const pat = types.patAlone(node.pat, bindings, { failed: false });
        const constraint = types.term(c.expected, null);
        const { failed } = unifyTerms([[pat, constraint]], bindings);
        const lines = [
          `  pattern:    ${print(types.substitute(pat, bindings), types)}`,
          `  constraint:    ${print(types.substitute(constraint, bindings), types)}`,
        ];
        return message(
          'pattern and constraint do not agree',
          lines,
          `in pattern: ${printPat(ctx, node)}`,
          failed,
        );
      }
      const lines = [`  expression: ${side('actual')}`, `  constraint: ${side('expected')}`];
      return message('expression does not match constraint', lines, inExp(node));
    }
    case 'val-binding': {
      const bind = node.kind === 'ValBind' ? node : enclosing(ctx, node, 'ValBind');
      const dec = bind ? valDecMessage(ctx, types, bind) : null;
      if (dec) return dec;
      const lines = [`  pattern:    ${side('expected')}`, `  expression:    ${side('actual')}`];
      return message(
        'pattern and expression in val dec do not agree',
        lines,
        `in declaration: ${printAny(ctx, bind ?? node)}`,
      );
    }
    case 'raise': {
      const lines = [`  raised: ${side('actual')}`];
      return message('argument of raise is not an exception', lines, inExp(node));
    }
    case 'handle': {
      const handle = [node, ...ctx.ancestors(node.id)].find((a) => a.kind === 'HandleExp') ?? node;
      const rule = ctx.parent(node.id);
      if (rule?.kind === 'MatchRule' && rule.pat.id === node.id && handle.kind === 'HandleExp') {
        // A later handler's pattern against the first one's: the rules disagree.
        if (c.prov.related.length > 0) {
          const r = ruleLines(ctx, types, rule, ctx.node(c.prov.related[0]!), side('expected'));
          if (r)
            return message(
              'types of rules do not agree',
              r.lines,
              `in rule: ${printRule(ctx, rule)}`,
              r.failed,
            );
        }
        // The first handler's pattern against exn.
        const domain = handlerDomain(ctx, types, handle);
        const failed = unifyTerms([[domain, EXN]]).failed;
        return message(
          'handler domain is not exn',
          [`  handler domain: ${printTypeTerm(domain)}`],
          inExp(handle),
          failed,
        );
      }
      const lines = [
        `  body:          ${side('expected')}`,
        `  handler range:          ${side('actual')}`,
      ];
      return message('expression and handler do not agree', lines, inExp(handle));
    }
    default:
      return null;
  }
}

/** The whole pattern `n` is part of (the pattern of a val, a fun clause, a rule), if any. */
function outermostPattern(ctx: ExplainContext, n: AnyNode): Pat | null {
  if (!n.kind.endsWith('Pat')) return null;
  let cur = n as Pat;
  for (const a of ctx.ancestors(n.id)) {
    if (!a.kind.endsWith('Pat')) break;
    cur = a as Pat;
  }
  return cur;
}

/**
 * The clauses of a fun up to `clause`, as SML/NJ compares them: each typed on
 * its own (patterns alone, a shared result for one parameter; the tuple of
 * the parameters and the body for a curried function), the earlier ones
 * unified, then the failing one. Null when they agree or `clause` is the first.
 */
function clausesMessage(
  ctx: ExplainContext,
  types: SmlnjTypes,
  clause: Extract<AnyNode, { kind: 'FunClause' }>,
): string | null {
  const bind = ctx.parent(clause.id);
  if (bind?.kind !== 'FunBind') return null;
  const k = bind.clauses.findIndex((c) => c.id === clause.id);
  if (k < 1) return null;
  const sub = new Map<string, TypeTerm>();
  const alone: PatAlone = { failed: false };
  const curried = clause.params.length > 1;
  const terms: TypeTerm[] = [];
  for (const cl of bind.clauses.slice(0, k + 1)) {
    const ps = cl.params.map((p) => types.patAlone(p, sub, alone));
    const from: TypeTerm = ps.length === 1 ? ps[0]! : { k: 'tuple', elems: ps };
    if (curried) {
      const body = ctx.finalType(cl.body.id);
      if (!body) return null;
      // SML/NJ types each clause as a rule, its patterns with its body: the body sees
      // the clause's own variables (fun f 0 y = y | ...: 'Z[INT] * 'Y -> 'Y), not the
      // variables the clauses share. An earlier clause has been unified with the
      // others, so its variables have the types the code gives them; the failing one
      // keeps what its own code gives (an int from its own arithmetic is 'X[INT]).
      const locals = new Map<NodeId, TypeTerm>();
      const toBody = new Map<string, TypeTerm>();
      const to = types.separately(`clause:${cl.id}`, () => {
        for (const p of cl.params)
          forEachNode(p, (v) => {
            if (v.kind !== 'VarPat' || constructorScheme(ctx, v.name.qualifiers, v.name.name))
              return;
            const t = ctx.finalType(v.id);
            const tt = t ? types.term(t, v) : null;
            let own = types.fresh(`alone:${v.id}`);
            if (tt && (tt.k !== 'var' || !isMeta(tt))) {
              if (cl !== clause) own = tt;
            } else if (tt && markOf(tt) !== '') {
              if (cl !== clause || softInClause(ctx, v, cl)) own = tt;
            } else if (tt) toBody.set(tt.name, own);
            locals.set(v.id, own);
          });
        return types.withLocals(locals, () => types.term(body, cl.body));
      });
      const at = new Map<string, TypeTerm>();
      for (const [id, own] of locals) {
        const a = types.fresh(`alone:${id}`);
        if (a.k === 'var' && !(own.k === 'var' && own.name === a.name)) at.set(a.name, own);
      }
      terms.push({ k: 'arrow', from: substitute(from, at), to: substitute(to, toBody) });
    } else terms.push({ k: 'arrow', from, to: types.term(RESULT, null) });
  }
  if (alone.failed) return null;
  const first = terms[0]!;
  const later = unifyTerms(
    terms.slice(1, k).map((t) => [first, t] as const),
    sub,
  );
  if (later.failed) return null;
  const { failed } = unifyTerms([[first, terms[k]!]], sub);
  if (!failed) return null;
  const show = (t: TypeTerm) => printTypeTerm(types.substitute(t, sub));
  if (curried)
    return [
      `types of rules do not agree ${failureTag(failed)}`,
      `  earlier rule(s): ${show(first)}`,
      `  this rule: ${show(terms[k]!)}`,
      `  in rule: (${clause.params.map((p) => printPat(ctx, p)).join(',')}) => ${printExp(ctx, clause.body)}`,
    ].join('\n');
  return [
    `parameter or result constraints of clauses do not agree ${failureTag(failed)}`,
    `  this clause:      ${show(terms[k]!)}`,
    `  previous clauses:      ${show(first)}`,
    `  in declaration: ${printFunBind(ctx, bind)}`,
  ].join('\n');
}

/** Whether code of the clause itself (a literal, arithmetic) makes variable `v` an int. */
function softInClause(ctx: ExplainContext, v: AnyNode, clause: AnyNode): boolean {
  const cls = softClass(ctx, v);
  let found = false;
  forEachNode(clause, (n) => {
    if (found || softClass(ctx, n) !== cls) return;
    if ((n.kind === 'ConstExp' || n.kind === 'ConstPat') && n.value.type === 'int') found = true;
  });
  return found;
}

/**
 * `val p = e`, as SML/NJ checks it: the pattern and the expression are typed
 * on their own, then unified. Null when the pattern itself does not type
 * (SML/NJ reports that inside the pattern) or the two types agree.
 */
function valDecMessage(
  ctx: ExplainContext,
  types: SmlnjTypes,
  bind: Extract<AnyNode, { kind: 'ValBind' }>,
): string | null {
  const expT = ctx.finalType(bind.exp.id);
  if (!expT) return null;
  const sub = new Map<string, TypeTerm>();
  const alone: PatAlone = { failed: false };
  const pat = types.patAlone(bind.pat, sub, alone);
  if (alone.failed) return null;
  const exp = types.term(expT, bind.exp);
  const { failed } = unifyTerms([[pat, exp]], sub);
  if (!failed) return null;
  return [
    `pattern and expression in val dec do not agree ${failureTag(failed)}`,
    `  pattern:    ${print(types.substitute(pat, sub), types)}`,
    `  expression:    ${print(types.substitute(exp, sub), types)}`,
    `  in declaration: ${printAny(ctx, bind)}`,
  ].join('\n');
}

const EXN: TypeTerm = { k: 'con', path: [], name: 'exn', args: [] };

/** The type of a handler's rules as SML/NJ has it: each typed on its own, then unified. */
function handlerRules(
  ctx: ExplainContext,
  types: SmlnjTypes,
  handle: Extract<AnyNode, { kind: 'HandleExp' }>,
): TypeTerm | null {
  const terms: TypeTerm[] = [];
  for (const r of handle.rules) {
    const p = ctx.finalType(r.pat.id);
    const e = ctx.finalType(r.exp.id);
    if (!p || !e) return null;
    terms.push({ k: 'arrow', from: types.patTerm(p, r.pat), to: types.term(e, r.exp) });
  }
  const first = terms[0];
  if (!first) return null;
  const { sub } = unifyTerms(terms.slice(1).map((t) => [first, t] as const));
  return types.substitute(first, sub);
}

function handlerDomain(
  ctx: ExplainContext,
  types: SmlnjTypes,
  handle: Extract<AnyNode, { kind: 'HandleExp' }>,
): TypeTerm {
  const rules = handlerRules(ctx, types, handle);
  return rules?.k === 'arrow' ? rules.from : types.fresh(`handler:${handle.id}`);
}

/**
 * SML/NJ ends every handler with a hidden rule `exn => raise exn`. When the
 * handler's own patterns do not match exceptions, that rule disagrees with
 * them, and SML/NJ reports it before "handler domain is not exn".
 */
export function hiddenRuleMessage(
  ctx: ExplainContext,
  handle: Extract<AnyNode, { kind: 'HandleExp' }>,
): string | null {
  const types = new SmlnjTypes(ctx, ctx.finalSubst, new Map());
  const earlier = handlerRules(ctx, types, handle);
  if (!earlier) return null;
  const hidden: TypeTerm = { k: 'arrow', from: EXN, to: types.fresh(`raise:${handle.id}`) };
  const { failed } = unifyTerms([[earlier, hidden]]);
  if (!failed) return null;
  return nameVariables(
    [
      `types of rules do not agree ${failureTag(failed)}`,
      `  earlier rule(s): ${printTypeTerm(earlier)}`,
      `  this rule: ${printTypeTerm(hidden)}`,
      '  in rule: exn => raise exn',
    ].join('\n'),
  );
}

/**
 * For a constraint inference made inside an argument (an element of a list
 * argument, a component of a tuple): the whole argument and the function's
 * whole domain, which SML/NJ shows.
 */
/** The type code has on its own: through lets and tuples checked against a given type. */
function ownType(ctx: ExplainContext, e: Exp, depth = 0): Type | null {
  if (depth > 40) return ctx.finalType(e.id);
  if (e.kind === 'LetExp' && e.body.length > 0)
    return ownType(ctx, e.body[e.body.length - 1]!, depth + 1);
  if (e.kind === 'TupleExp' && e.elems.length > 1) {
    const ts = e.elems.map((x) => ownType(ctx, x, depth + 1));
    if (ts.some((t) => !t)) return null;
    return {
      tag: 'record',
      fields: ts.map((t, i) => ({ label: String(i + 1), type: t! })),
      rest: null,
    };
  }
  return ctx.finalType(e.id);
}

function wholeArgument(
  ctx: ExplainContext,
  c: Constraint & { kind: 'equal' },
  node: AnyNode,
): { domain: Type; operand: Type; arg: AnyNode } | null {
  const t = ctx.substAt(c.id).apply(c.actual);
  // A written type or a function's result type checked inside the code (the true of
  // [true] : int list): SML/NJ compares the whole code with the whole type.
  const pushedInto = (code: Exp): boolean => {
    const own = ctx.finalType(code.id);
    return own !== null && !typeEquals(ctx.finalSubst.apply(c.actual), own);
  };
  if (c.prov.reason === 'annotation' && node.kind === 'AnnotExp' && pushedInto(node.exp)) {
    const written = ctx.finalType(node.id);
    const own = ctx.finalType(node.exp.id);
    return written && own ? { domain: written, operand: own, arg: node.exp } : null;
  }
  if (c.prov.reason === 'fun-result' && isExp(node) && pushedInto(node)) {
    const result = resultType(ctx, node);
    // A let has the type of the code it ends with, a tuple the types of its components
    // (each was given the result type's part when it was checked against it).
    let tail: Exp = node;
    for (let i = 0; i < 100 && tail.kind === 'LetExp' && tail.body.length > 0; i++)
      tail = tail.body[tail.body.length - 1]!;
    const own = ownType(ctx, tail);
    return result && own ? { domain: result, operand: own, arg: tail } : null;
  }
  // A later clause's body: SML/NJ types it in full before it meets the result type
  // (inference may relate it first and type its parts after: the n > 0 of (n, n > 0)).
  const clause = ctx.parent(node.id);
  if (
    c.prov.reason === 'clause-result' &&
    isExp(node) &&
    clause?.kind === 'FunClause' &&
    clause.body.id === node.id
  ) {
    const own = ownType(ctx, node);
    return own ? { domain: c.expected, operand: own, arg: node } : null;
  }
  if (c.prov.reason === 'infix-operands' && node.kind === 'InfixAppExp') {
    if (t.tag === 'record' && isTupleRecord(t)) return null;
    const op = ctx.finalType(node.op.id);
    const l = ctx.finalType(node.left.id);
    const r = ctx.finalType(node.right.id);
    if (op?.tag !== 'arrow' || !l || !r) return null;
    const operand: Type = {
      tag: 'record',
      fields: [
        { label: '1', type: l },
        { label: '2', type: r },
      ],
      rest: null,
    };
    const pair = { kind: 'TupleExp', id: -1, span: node.span, elems: [node.left, node.right] };
    return { domain: op.from, operand, arg: pair as Exp };
  }
  if (c.prov.reason !== 'app-arg' || node.kind !== 'AppExp') return null;
  const arg = node.arg;
  const inside =
    (arg.kind === 'ListExp' && !(t.tag === 'con' && t.con.name === 'list')) ||
    (arg.kind === 'TupleExp' && !(t.tag === 'record' && isTupleRecord(t)));
  if (!inside) return null;
  // The constraint on the whole argument, as generated, when inference made one first.
  for (const o of ctx.constraints.values()) {
    if (
      o.id >= c.id ||
      o.kind !== 'equal' ||
      o.prov.reason !== 'app-arg' ||
      o.prov.node !== node.id
    )
      continue;
    const w = ctx.substAt(c.id).apply(o.actual);
    const whole =
      arg.kind === 'ListExp' ? w.tag === 'con' && w.con.name === 'list' : w.tag === 'record';
    if (whole) return { domain: o.expected, operand: ctx.finalType(arg.id) ?? o.actual, arg };
  }
  const fn = ctx.finalType(node.fn.id);
  const operand = ctx.finalType(arg.id);
  if (fn?.tag !== 'arrow' || !operand) return null;
  // A list checked element by element: the domain is a list of the expected element, as
  // generated (so the 'Z[INT] list of map (fn x => x + 1) stays overloaded).
  if (arg.kind === 'ListExp') {
    const domain = listOf(c.expected);
    if (typeEquals(ctx.finalSubst.apply(domain), fn.from)) return { domain, operand, arg };
  }
  return { domain: fn.from, operand, arg };
}

/**
 * A list whose elements disagree. SML/NJ reads [a, b, c] as a :: b :: c :: nil
 * and types it from the right, so it reports the first :: (from the right)
 * whose element differs from the list after it.
 */
function listMessage(ctx: ExplainContext, types: SmlnjTypes, c: Constraint): string | null {
  const first = ctx.node(c.prov.related[0] ?? -1);
  const list = first ? ctx.parent(first.id) : null;
  if (list?.kind !== 'ListExp') return null;
  const elems = list.elems;
  const ts = elems.map((e) => ctx.finalType(e.id));
  if (ts.some((t) => !t)) return null;
  let i = elems.length - 2;
  while (i >= 0 && typeEquals(ts[i]!, ts[elems.length - 1]!)) i--;
  if (i < 0) return null;
  const x = types.term(ts[i]!, elems[i]!);
  const list1 = (t: TypeTerm): TypeTerm => ({ k: 'con', path: [], name: 'list', args: [t] });
  const rest = types.term(ts[elems.length - 1]!, elems[i + 1]!);
  // The kind of failure where x and the rest's elements meet ('Z[INT] against bool inside
  // lists), and what that unification bound before it failed ((1, 2) :: (3, "4") :: nil:
  // the 3 has become the 1's 'Z[INT]).
  const { sub, failed } = unifyTerms([[x, rest]]);
  const shown = (t: TypeTerm) => printTypeTerm(failed ? types.substitute(t, sub) : t);
  const domain = shown({ k: 'tuple', elems: [x, list1(x)] });
  const operand = shown({ k: 'tuple', elems: [x, list1(rest)] });
  const tag = failed
    ? failureTag(failed)
    : softCode(ctx, elems[i]!) || softCode(ctx, elems[i + 1]!)
      ? '[overload - bad instantiation]'
      : '[tycon mismatch]';
  const exp = [...elems.slice(i).map((e) => operand_(ctx, e)), 'nil'].join(' :: ');
  return [
    `operator and operand do not agree ${tag}`,
    `  operator domain: ${domain}`,
    `  operand:         ${operand}`,
    `  in expression: ${exp}`,
  ].join('\n');
}

/** The rule of a case, fn or handle whose arm is at `span`. */
function ruleWithArm(n: AnyNode, span: { start: number; end: number }): MatchRule | undefined {
  if (n.kind !== 'CaseExp' && n.kind !== 'FnExp' && n.kind !== 'HandleExp') return undefined;
  return n.rules.find((r) => r.exp.span.start === span.start && r.exp.span.end === span.end);
}

/**
 * The rule-type lines. SML/NJ types each rule on its own, unifies the first
 * rule's type with each later rule's, and prints the first rule's type (with
 * what the earlier rules added) against the rule that failed.
 */
function ruleLines(
  ctx: ExplainContext,
  types: SmlnjTypes,
  rule: MatchRule,
  earlier: AnyNode | null | undefined,
  earlierType: string,
): { lines: string[]; failed: readonly [TypeTerm, TypeTerm] | null } | null {
  const parent = ctx.parent(rule.id);
  let rules: readonly MatchRule[] =
    parent?.kind === 'CaseExp' || parent?.kind === 'FnExp' || parent?.kind === 'HandleExp'
      ? parent.rules
      : [];
  if (rules.indexOf(rule) < 1) {
    // No match to walk: the earlier rule inference names, if any.
    const e =
      earlier?.kind === 'MatchRule'
        ? earlier
        : earlier
          ? [...ctx.ancestors(earlier.id)].find((a): a is MatchRule => a.kind === 'MatchRule')
          : undefined;
    rules = e ? [e, rule] : [rule];
  }
  const terms: TypeTerm[] = [];
  for (const r of rules.slice(0, rules.indexOf(rule) + 1)) {
    const p = ctx.finalType(r.pat.id);
    const e = ctx.finalType(r.exp.id);
    if (!p || !e) return null;
    terms.push({ k: 'arrow', from: types.patTerm(p, r.pat), to: types.term(e, r.exp) });
  }
  const first = terms[0]!;
  if (terms.length === 1)
    return {
      lines: [`  earlier rule(s): ${earlierType}`, `  this rule: ${printTypeTerm(first)}`],
      failed: null,
    };
  const { sub: unified, failed } = unifyTerms(terms.slice(1).map((t) => [first, t] as const));
  const sub = failed ? unified : new Map<string, TypeTerm>();
  // The patterns disagree: SML/NJ never unified the bodies, so a literal there is still apart.
  const last = terms[terms.length - 1]!;
  if (
    failed &&
    first.k === 'arrow' &&
    last.k === 'arrow' &&
    unifyTerms([[first.from, last.from]]).failed
  ) {
    const r = rules[rules.indexOf(rule)]!;
    const e = ctx.finalType(r.exp.id)!;
    terms[terms.length - 1] = {
      k: 'arrow',
      from: last.from,
      to: types.separately(String(r.id), () => types.term(e, r.exp)),
    };
  }
  return {
    lines: [
      `  earlier rule(s): ${printTypeTerm(types.substitute(first, sub))}`,
      `  this rule: ${printTypeTerm(types.substitute(terms[terms.length - 1]!, sub))}`,
    ],
    failed,
  };
}

/** The rule of a fn whose pattern or body `n` is (the clauses of a fn are its rules). */
function fnRule(ctx: ExplainContext, n: AnyNode): MatchRule | null {
  const r = ctx.parent(n.id);
  if (r?.kind !== 'MatchRule' || (r.pat.id !== n.id && r.exp.id !== n.id)) return null;
  return ctx.parent(r.id)?.kind === 'FnExp' ? r : null;
}

function enclosing<K extends AnyNode['kind']>(
  ctx: ExplainContext,
  n: AnyNode,
  kind: K,
): Extract<AnyNode, { kind: K }> | null {
  if (n.kind === kind) return n as Extract<AnyNode, { kind: K }>;
  for (const a of ctx.ancestors(n.id))
    if (a.kind === kind) return a as Extract<AnyNode, { kind: K }>;
  return null;
}

const ARITHMETIC = new Set(['+', '-', '*', 'div', 'mod']);

/**
 * Code whose int type SML/NJ has not fixed yet: an integer literal, a
 * parameter without a written type, or arithmetic on those. SML/NJ shows
 * such a type as 'Z[INT] until the end of the declaration.
 */
function softCode(ctx: ExplainContext, n: AnyNode, depth = 0): boolean {
  if (depth > 20) return false;
  switch (n.kind) {
    case 'ConstExp':
    case 'ConstPat':
      return n.value.type === 'int';
    case 'InfixAppExp':
      return (
        ARITHMETIC.has(n.op.name) &&
        ctx.isBasis(n.op) &&
        softCode(ctx, n.left, depth + 1) &&
        softCode(ctx, n.right, depth + 1)
      );
    case 'IfExp':
      return softBranches(ctx, [n.then, n.else], depth);
    case 'CaseExp':
      return softBranches(
        ctx,
        n.rules.map((r) => r.exp),
        depth,
      );
    case 'HandleExp':
      return softBranches(ctx, [n.exp, ...n.rules.map((r) => r.exp)], depth);
    case 'LetExp':
      return n.body.length > 0 && softCode(ctx, n.body[n.body.length - 1]!, depth + 1);
    case 'AppExp': {
      const pair = opPair(ctx, n);
      if (pair)
        return (
          ARITHMETIC.has(pair.op) &&
          softCode(ctx, pair.left, depth + 1) &&
          softCode(ctx, pair.right, depth + 1)
        );
      // A recursive call has the result type of the clauses before its own (SML/NJ
      // unifies them first): still overloaded when they return literals (fun f 0 = 1 |
      // f n = n * f (n - 1): 'Z[INT]), a fresh variable in the first clause.
      const earlier = recursiveCall(ctx, n);
      if (earlier) return earlier.length === 0 || softBranches(ctx, earlier, depth);
      return (
        n.fn.kind === 'VarExp' &&
        (n.fn.name.name === '~' || n.fn.name.name === 'abs') &&
        n.fn.name.qualifiers.length === 0 &&
        softCode(ctx, n.arg, depth + 1)
      );
    }
    case 'VarExp': {
      const def = ctx.definitionOf(n);
      return (
        def.kind === 'pat' &&
        ctx.topDecOf(def.pat.id)?.id === ctx.topDecOf(n.id)?.id &&
        softCode(ctx, def.pat, depth + 1)
      );
    }
    case 'VarPat':
      // A constructor's argument of a type it fixes (x in Bad x for exception Bad of int)
      // has that type from the start.
      if (fixedByConstructor(ctx, n)) return false;
      // A parameter (of a fun clause, fn or case arm) without a written type.
      for (const a of ctx.ancestors(n.id)) {
        if (a.kind === 'AnnotPat') return false;
        if (a.kind === 'FunClause' || a.kind === 'MatchRule') return true;
        // val y = 5: overloaded, so not generalized, until the end of the declaration.
        if (a.kind === 'ValBind') return a.pat.id === n.id && softCode(ctx, a.exp, depth + 1);
      }
      return false;
    default:
      return false;
  }
}

/**
 * Whether pattern `p` sits in the argument of a constructor (through tuples) at a
 * place where the constructor's type is not a type variable: Bad x for
 * `exception Bad of int`, Node (l, x, r) for `Node of tree * int * tree`.
 */
function fixedByConstructor(ctx: ExplainContext, p: AnyNode): boolean {
  const path: number[] = [];
  let cur: AnyNode = p;
  for (let i = 0; i < 20; i++) {
    const up = ctx.parent(cur.id);
    if (up?.kind === 'TuplePat') {
      path.unshift(up.elems.findIndex((e) => e.id === cur.id));
      cur = up;
      continue;
    }
    if (up?.kind !== 'ConAppPat' || up.arg.id !== cur.id) return false;
    const scheme = constructorScheme(ctx, up.con.qualifiers, up.con.name);
    if (scheme?.body.tag !== 'arrow') return false;
    let t: Type = scheme.body.from;
    for (const k of path) {
      if (t.tag !== 'record' || !isTupleRecord(t)) return false;
      const f = t.fields[k];
      if (!f) return false;
      t = f.type;
    }
    return t.tag !== 'var';
  }
  return false;
}

/**
 * When `n` applies the function being declared inside its own declaration: the
 * results of the clauses (or rules of its fn) before the one the call is in.
 */
function recursiveCall(ctx: ExplainContext, n: AnyNode): AnyNode[] | null {
  if (n.kind !== 'AppExp') return null;
  let head: AnyNode = n;
  while (head.kind === 'AppExp') head = head.fn;
  if (head.kind !== 'VarExp') return null;
  const d = ctx.definitionOf(head);
  const before = <T extends AnyNode>(all: readonly T[], body: (x: T) => AnyNode) => {
    const k = all.findIndex((x) => ctx.within(n.id, x.id));
    return k < 0 ? null : all.slice(0, k).map(body);
  };
  // A written result type fixes the call's type for a function of one argument
  // (fun f x : int = 3.0 * (7 * f x): int). A curried function's is checked after
  // its body, so the call is still overloaded there (fun f x y : int = ... f x y).
  if (d.kind === 'fun' && ctx.within(n.id, d.bind.id))
    return d.bind.clauses.some((c) => c.resultTy !== null) &&
      d.bind.clauses.every((c) => c.params.length === 1)
      ? null
      : before(d.bind.clauses, (c) => c.body);
  if (d.kind === 'pat') {
    const vb = ctx.parent(d.pat.id);
    if (vb?.kind !== 'ValBind' || !vb.rec || !ctx.within(n.id, vb.id)) return null;
    return vb.exp.kind === 'FnExp' ? before(vb.exp.rules, (r) => r.exp) : null;
  }
  return null;
}

/** `op + (a, b)`: the Basis's overloaded operator applied to a pair, as a + b. */
function opPair(ctx: ExplainContext, n: AnyNode): { op: string; left: Exp; right: Exp } | null {
  if (
    n.kind !== 'AppExp' ||
    n.fn.kind !== 'VarExp' ||
    n.fn.name.qualifiers.length > 0 ||
    !OVERLOADED_OPS.has(n.fn.name.name) ||
    !ctx.isBasis(n.fn.name) ||
    n.arg.kind !== 'TupleExp' ||
    n.arg.elems.length !== 2
  )
    return null;
  return { op: n.fn.name.name, left: n.arg.elems[0]!, right: n.arg.elems[1]! };
}

/**
 * Branches SML/NJ unifies in order: the first one's type stays, so they are soft when
 * the first is and no later one fixes the int (one that is not an int at all fails to
 * unify and changes nothing).
 */
function softBranches(ctx: ExplainContext, exps: readonly AnyNode[], depth: number): boolean {
  if (exps.length === 0 || !softCode(ctx, exps[0]!, depth + 1)) return false;
  return exps.slice(1).every((e) => {
    if (softCode(ctx, e, depth + 1)) return true;
    const t = ctx.finalType(e.id);
    return t !== null && !isInt(t);
  });
}

/** The code each side of a constraint is the type of, for literal and overloaded types. */
function siteForSide(
  ctx: ExplainContext,
  c: Constraint,
  node: AnyNode,
  side: 'expected' | 'actual',
): AnyNode | null {
  const at = (span: { start: number; end: number }, within: AnyNode): AnyNode | null => {
    let found: AnyNode | null = null;
    for (const n of [within, ...descendants(ctx, within)])
      if (n.span.start === span.start && n.span.end === span.end && isExp(n)) found ??= n;
    return found;
  };
  switch (c.prov.reason) {
    case 'app-arg':
      return side === 'actual' && node.kind === 'AppExp' ? node.arg : null;
    case 'app-fn':
      return side === 'actual' && node.kind === 'AppExp' ? node.fn : null;
    case 'infix-operands':
      return side === 'actual' && node.kind === 'InfixAppExp'
        ? ({ kind: 'TupleExp', id: -1, span: node.span, elems: [node.left, node.right] } as Exp)
        : null;
    case 'val-binding':
      return side === 'actual' && node.kind === 'ValBind' ? node.exp : null;
    case 'annotation':
      return side === 'actual' && node.kind === 'AnnotExp' ? node.exp : null;
    case 'if-cond':
      return side === 'actual' && node.kind === 'IfExp' ? node.cond : null;
    case 'if-branches':
      return node.kind === 'IfExp' ? (side === 'expected' ? node.then : node.else) : null;
    case 'raise':
      return side === 'actual' && node.kind === 'RaiseExp' ? node.exp : null;
    case 'handle': {
      // The body of `e handle ...` against a handler's result.
      if (node.kind !== 'MatchRule') return null;
      const handle = ctx.parent(node.id);
      if (handle?.kind !== 'HandleExp') return null;
      return side === 'expected' ? handle.exp : node.exp;
    }
    case 'match-pattern': {
      // A case object is the expected side: the rules' patterns are checked against it.
      const object = c.prov.related[0] !== undefined ? ctx.node(c.prov.related[0]) : undefined;
      return side === 'expected' && object && isExp(object) ? object : null;
    }
    case 'bool-operand':
    case 'match-result':
    case 'clause-result':
    case 'fun-result':
      return side === 'actual'
        ? isExp(node) && sameSpan(node.span, c.prov.span)
          ? node
          : at(c.prov.span, node)
        : null;
    default:
      return null;
  }
}

const sameSpan = (a: { start: number; end: number }, b: { start: number; end: number }) =>
  a.start === b.start && a.end === b.end;

function descendants(ctx: ExplainContext, n: AnyNode): AnyNode[] {
  const out: AnyNode[] = [];
  for (const m of ctx.nodes.values()) if (m.id !== n.id && ctx.within(m.id, n.id)) out.push(m);
  return out;
}

// ---------------------------------------------------------------------------
// Printing code the way SML/NJ prints its abstract syntax
// ---------------------------------------------------------------------------

const PREC: Readonly<Record<string, number>> = {
  '::': 5,
  '@': 5,
  '+': 6,
  '-': 6,
  '^': 6,
  '*': 7,
  '/': 7,
  div: 7,
  mod: 7,
  '=': 4,
  '<>': 4,
  '<': 4,
  '>': 4,
  '<=': 4,
  '>=': 4,
  ':=': 3,
  o: 3,
  before: 0,
};
const RIGHT = new Set(['::', '@']);

function printAny(ctx: ExplainContext, n: AnyNode): string {
  switch (n.kind) {
    case 'MatchRule':
      return printRule(ctx, n);
    case 'FunClause':
    case 'FunBind': {
      const b = enclosing(ctx, n, 'FunBind');
      return b ? printFunBind(ctx, b) : ctx.text(n.id);
    }
    case 'ValBind':
      return `${printPat(ctx, n.pat)} = ${printExp(ctx, n.exp)}`;
    default:
      if (isExp(n)) return printExp(ctx, n);
      return ctx.text(n.id).replace(/\s+/g, ' ');
  }
}

const EXP_KINDS = new Set([
  'ConstExp',
  'VarExp',
  'RecordExp',
  'TupleExp',
  'ListExp',
  'SelectorExp',
  'SeqExp',
  'LetExp',
  'AppExp',
  'InfixAppExp',
  'AnnotExp',
  'AndalsoExp',
  'OrelseExp',
  'HandleExp',
  'RaiseExp',
  'IfExp',
  'WhileExp',
  'CaseExp',
  'FnExp',
]);

function isExp(n: AnyNode): n is Exp {
  return EXP_KINDS.has(n.kind);
}

export function printExp(ctx: ExplainContext, e: Exp): string {
  switch (e.kind) {
    case 'ConstExp':
      return e.value.text;
    case 'VarExp':
      // A name bound nowhere: SML/NJ has replaced it with an error variable.
      if (
        e.name.qualifiers.length === 0 &&
        ctx.definitionOf(e).kind === 'unknown' &&
        !ctx.input.env.values.has(e.name.name)
      )
        return '<errorvar>';
      // SML/NJ prints the data constructor's name without its access path.
      if (constructorScheme(ctx, e.name.qualifiers, e.name.name)) return e.name.name;
      return [...e.name.qualifiers, e.name.name].join('.');
    case 'TupleExp':
      return `(${e.elems.map((x) => printExp(ctx, x)).join(',')})`;
    case 'RecordExp':
      return `{${e.fields.map((f) => `${f.label.name}=${printExp(ctx, f.exp)}`).join(',')}}`;
    case 'ListExp':
      return [...e.elems.map((x) => operand(ctx, x, 5, false)), 'nil'].join(' :: ');
    case 'SelectorExp':
      // SML/NJ shows #l as the function it stands for.
      return `(fn {${e.label.name}=${e.label.name},...} => ${e.label.name})`;
    case 'SeqExp':
      return `(${e.exps.map((x) => printExp(ctx, x)).join(', ')})`;
    case 'LetExp':
      return `let ${e.decs.map((d) => printDec(ctx, d)).join('\n    ')} in ${e.body.map((x) => printExp(ctx, x)).join('; ')} end`;
    case 'AppExp': {
      // `op - (1, x)` is printed as SML/NJ prints any infix application: 1 - x.
      const f = e.fn;
      if (
        f.kind === 'VarExp' &&
        f.name.qualifiers.length === 0 &&
        PREC[f.name.name] !== undefined &&
        e.arg.kind === 'TupleExp' &&
        e.arg.elems.length === 2
      ) {
        const op = f.name.name;
        const p = PREC[op]!;
        const r = RIGHT.has(op);
        return `${operand(ctx, e.arg.elems[0]!, p, !r)} ${op} ${operand(ctx, e.arg.elems[1]!, p, r)}`;
      }
      return `${appFn(ctx, e.fn)} ${atomic(ctx, e.arg)}`;
    }
    case 'InfixAppExp': {
      const op = e.op.name;
      const p = PREC[op] ?? 0;
      const r = RIGHT.has(op);
      return `${operand(ctx, e.left, p, !r)} ${op} ${operand(ctx, e.right, p, r)}`;
    }
    case 'AnnotExp':
      return `${printExp(ctx, e.exp)}: ${printTy(ctx, e.ty)}`;
    case 'AndalsoExp':
      return `${atomicOrInfix(ctx, e.left)} andalso ${atomicOrInfix(ctx, e.right)}`;
    case 'OrelseExp':
      return `${atomicOrInfix(ctx, e.left)} orelse ${atomicOrInfix(ctx, e.right)}`;
    case 'HandleExp':
      // SML/NJ's layout, with the rule it adds to raise anything else again.
      return `${printExp(ctx, e.exp)}\n  handle${' '.repeat(1003)}${[...e.rules.map((r) => printRule(ctx, r)), 'exn => raise exn'].join('| ')}`;
    case 'RaiseExp':
      return `raise ${atomic(ctx, e.exp)}`;
    case 'IfExp':
      return `if ${printExp(ctx, e.cond)} then ${printExp(ctx, e.then)} else ${printExp(ctx, e.else)}`;
    case 'WhileExp':
      return `while ${printExp(ctx, e.cond)} do ${printExp(ctx, e.body)}`;
    case 'CaseExp':
      return printCase(
        atomic(ctx, e.scrutinee),
        e.rules.map((r) => printRule(ctx, r)),
      );
    case 'FnExp':
      return `(fn ${e.rules.map((r) => printRule(ctx, r)).join(' | ')})`;
  }
}

/** A case as SML/NJ 110.99.3 lays it out, with its long run of spaces before `of`. */
function printCase(object: string, rules: readonly string[]): string {
  return `(case ${object}${' '.repeat(1000)}of ${rules.join('   | ')})`;
}

/** A declaration in a let: `val x = e` as SML/NJ prints it, anything else as written. */
function printDec(ctx: ExplainContext, d: AnyNode): string {
  if (d.kind === 'ValDec' && d.tyvars.length === 0)
    return d.bindings
      .map((b) => `val ${b.rec ? 'rec ' : ''}${printPat(ctx, b.pat)} = ${printExp(ctx, b.exp)}`)
      .join('\n    ');
  return ctx.text(d.id).replace(/\s+/g, ' ');
}

function appFn(ctx: ExplainContext, e: Exp): string {
  return isAtomic(e) ? printExp(ctx, e) : `(${printExp(ctx, e)})`;
}

function isAtomic(e: Exp): boolean {
  if (e.kind === 'ListExp') return e.elems.length === 0;
  return [
    'ConstExp',
    'VarExp',
    'TupleExp',
    'RecordExp',
    'SelectorExp',
    'SeqExp',
    'LetExp',
    'CaseExp',
    'FnExp',
  ].includes(e.kind);
}

function atomic(ctx: ExplainContext, e: Exp): string {
  return isAtomic(e) ? printExp(ctx, e) : `(${printExp(ctx, e)})`;
}

/** An operand of andalso or orelse: SML/NJ parenthesizes anything but an atom. */
function atomicOrInfix(ctx: ExplainContext, e: Exp): string {
  return atomic(ctx, e);
}

/** An element of a list printed as a :: b :: nil. */
function operand_(ctx: ExplainContext, e: Exp): string {
  return operand(ctx, e, 5, false);
}

/**
 * An operand of an infix operator of precedence prec. As in SML/NJ, an infix operand is
 * parenthesized only when it binds less tightly; a nonempty list prints as a :: b :: nil.
 */
function operand(ctx: ExplainContext, e: Exp, prec: number, sameSideOk: boolean): string {
  const inner =
    e.kind === 'InfixAppExp'
      ? (PREC[e.op.name] ?? 0)
      : e.kind === 'ListExp' && e.elems.length > 0
        ? PREC['::']!
        : null;
  if (inner !== null) {
    if (inner > prec || (inner === prec && sameSideOk)) return printExp(ctx, e);
    return `(${printExp(ctx, e)})`;
  }
  if (e.kind === 'AppExp' || isAtomic(e)) return printExp(ctx, e);
  return `(${printExp(ctx, e)})`;
}

function printRule(ctx: ExplainContext, r: MatchRule): string {
  return `${printPat(ctx, r.pat)} => ${printExp(ctx, r.exp)}`;
}

export function printPat(ctx: ExplainContext, p: Pat): string {
  switch (p.kind) {
    case 'WildPat':
      return '_';
    case 'ConstPat':
      return p.value.text;
    case 'VarPat':
      return [...p.name.qualifiers, p.name.name].join('.');
    case 'TuplePat':
      return `(${p.elems.map((x) => printPat(ctx, x)).join(',')})`;
    case 'ListPat':
      return p.elems.length === 0
        ? 'nil'
        : [...p.elems.map((x) => operandPat(ctx, x)), 'nil'].join(' :: ');
    case 'RecordPat':
      return `{${[...p.fields.map((f) => `${f.label.name}=${printPat(ctx, f.pat)}`), ...(p.flexible ? ['...'] : [])].join(',')}}`;
    case 'ConAppPat':
      return `${p.con.name} ${atomicPat(ctx, p.arg)}`;
    case 'InfixConPat':
      return `${operandPat(ctx, p.left)} ${p.op.name} ${printPat(ctx, p.right)}`;
    case 'AnnotPat':
      return `${printPat(ctx, p.pat)} : ${printTy(ctx, p.ty)}`;
    case 'AsPat':
      return `${p.name.name} as ${printPat(ctx, p.pat)}`;
  }
}

/** The left operand of an infix constructor: an application binds tighter (SOME 1 :: xs). */
function operandPat(ctx: ExplainContext, p: Pat): string {
  return p.kind === 'InfixConPat' || p.kind === 'AnnotPat' || p.kind === 'AsPat'
    ? `(${printPat(ctx, p)})`
    : printPat(ctx, p);
}

function atomicPat(ctx: ExplainContext, p: Pat): string {
  return p.kind === 'ConAppPat' ||
    p.kind === 'InfixConPat' ||
    p.kind === 'AnnotPat' ||
    p.kind === 'AsPat'
    ? `(${printPat(ctx, p)})`
    : printPat(ctx, p);
}

function printTy(ctx: ExplainContext, t: TyExp): string {
  return ctx.text(t.id).replace(/\s+/g, ' ');
}

/** The clauses of a fun as the rules of a match: `(p1,p2) => e`. */
function funRules(
  ctx: ExplainContext,
  b: { clauses: readonly { params: readonly Pat[]; body: Exp; resultTy: TyExp | null }[] },
): string[] {
  return b.clauses.map((cl) => {
    const pat =
      cl.params.length === 1
        ? printPat(ctx, cl.params[0]!)
        : `(${cl.params.map((p) => printPat(ctx, p)).join(',')})`;
    const body = cl.resultTy
      ? `${printExp(ctx, cl.body)}: ${printTy(ctx, cl.resultTy)}`
      : printExp(ctx, cl.body);
    return `${pat} => ${body}`;
  });
}

/** Whether a clause's first pattern failed against the function's input (SML/NJ's case object). */
function caseObjectFailed(ctx: ExplainContext, clause: AnyNode): boolean {
  return ctx.input.clashes.some((cl) => {
    const c = 'constraint' in cl ? ctx.constraints.get(cl.constraint) : undefined;
    return (
      c?.prov.reason === 'fun-param' &&
      enclosing(ctx, ctx.node(c.prov.node) ?? clause, 'FunClause')?.id === clause.id
    );
  });
}

function printFunBind(
  ctx: ExplainContext,
  b: {
    name: { name: string };
    clauses: readonly { params: readonly Pat[]; body: Exp; resultTy: TyExp | null }[];
  },
): string {
  const rules = funRules(ctx, b);
  // SML/NJ reads fun f p1 p2 = e as fn arg => fn arg => case (arg,arg) of (p1,p2) => e.
  const n = b.clauses[0]?.params.length ?? 1;
  if (n > 1) {
    const object = `(${Array.from({ length: n }, () => 'arg').join(',')})`;
    const inner = printCase(object, rules);
    return `${b.name.name} = ${'(fn arg => '.repeat(n)}${inner}${')'.repeat(n)}`;
  }
  return `${b.name.name} = (fn ${rules.join('  | ')})`;
}

export { OVERLOADED_OPS };

/**
 * SML/NJ 110.99.3's grammar has no real constants in patterns, so it reports
 * a syntax error; ML-Yacc's repair (measured on 110.99.3) depends on where
 * the constant is: in a rule of a fn, case or handle it replaces the constant
 * with _, in a fun clause it inserts =, in a val it inserts = after a
 * constructor written without parentheses (val SOME 1.0 = ...), else replaces
 * a top-level val with = and the constant inside let, local or struct with _.
 * The engine reports the real constant itself ("real constant in pattern");
 * this is what SML/NJ says.
 */
export function realPatternMessage(program: Program, at: Span): string | null {
  const parents = new Map<NodeId, AnyNode | null>();
  let pat = null as AnyNode | null;
  forEachNode(program, (n, parent) => {
    parents.set(n.id, parent);
    if (n.kind === 'ConstPat' && n.span.start === at.start && n.span.end === at.end) pat ??= n;
  });
  const WILD = 'syntax error: replacing  REAL with  WILD';
  const INSERT = 'syntax error: inserting  EQUALOP';
  let child: AnyNode | null = pat;
  for (let n = child ? parents.get(child.id) : null; n && child; child = n, n = parents.get(n.id)) {
    if (n.kind === 'MatchRule' && n.pat.id === child.id) return WILD;
    if (n.kind === 'FunClause' && n.params.some((p) => p.id === child!.id)) return INSERT;
    if (n.kind === 'ValBind' && n.pat.id === child.id) {
      const up = pat ? parents.get(pat.id) : null;
      if (
        up?.kind === 'ConAppPat' &&
        up.arg.id === pat!.id &&
        up.id === n.pat.id &&
        n.span.start === n.pat.span.start
      )
        return INSERT;
      for (let a = parents.get(n.id); a; a = parents.get(a.id))
        if (a.kind === 'LetExp' || a.kind === 'LocalDec' || a.kind === 'StructStrExp') return WILD;
      return 'syntax error: replacing  VAL with  EQUALOP';
    }
  }
  return null;
}
