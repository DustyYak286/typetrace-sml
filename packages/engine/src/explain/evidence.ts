/**
 * Evidence chains: why each side of a conflict has the type it has.
 *
 * Starting from the clash, each side is traced back to the code that forced
 * it, root cause first:
 *
 * - through the solver log: a type variable was bound while solving some
 *   constraint, whose other side came from somewhere else (an operator, a
 *   literal, an annotation, another variable, ...);
 * - through definitions: a name defined in an earlier declaration has the type
 *   found there, so the chain continues inside that declaration.
 *
 * Each step points at one piece of code and states one fact in plain
 * English, like a line of a derivation.
 */
import type {
  AnyNode,
  Exp,
  FunBind,
  FunClause,
  InfixAppExp,
  LongId,
  NodeId,
} from '../contracts/ast.js';
import type { Constraint, ConstraintId, RawClash } from '../contracts/constraints.js';
import type { EvidenceChain, EvidenceStep } from '../contracts/diagnostics.js';
import { freeVars, typeEquals, type Type, type TyVarId } from '../contracts/types.js';
import type { TypeNamer } from '../types/print.js';
import type { Definition, ExplainContext } from './context.js';
import {
  aType,
  basisFact,
  excerpt,
  literalReason,
  operatorAction,
  operatorFact,
  ordinal,
  show,
  typePlural,
  worksOn,
} from './english.js';
import { intoFn, siteOf, type Side, type Site } from './sites.js';
import { parseSegment, pathsOfVar, Subst, typeAt } from './subst.js';

/** A step plus what the explainer knows about it, used to word summaries and messages. */
export interface StepInfo {
  readonly step: EvidenceStep;
  readonly kind: StepKind;
  /** The site's node. */
  readonly node: AnyNode;
  /** For operand steps: the infix application. */
  readonly infix?: InfixAppExp;
  /** For definition steps: the definition and the line it is on. */
  readonly definition?: Definition;
  /** True when this step is inside another declaration than the clash. */
  readonly elsewhere?: boolean;
  /** For "f is applied to x" steps: the code f is applied to. */
  readonly other?: AnyNode;
}

export type StepKind =
  | 'literal'
  | 'operand'
  | 'argument'
  | 'function'
  | 'basis'
  | 'annotation'
  | 'definition'
  | 'constructor'
  | 'branch'
  | 'pattern'
  | 'condition'
  | 'other';

export interface SideEvidence {
  readonly side: Side;
  readonly site: Site;
  /** The type of this side at the failing position, resolved. */
  readonly type: Type;
  readonly steps: readonly StepInfo[];
  readonly chain: EvidenceChain;
}

const MAX_STEPS = 6;

const BOOKKEEPING = new Set<string>([
  'fun-result',
  'fun-param',
  'match-result',
  'if-branches',
  'clause-result',
  'clause-params',
  'list-elems',
  'match-pattern',
  'val-binding',
]);

export class EvidenceBuilder {
  constructor(
    private readonly ctx: ExplainContext,
    private readonly namer: TypeNamer,
  ) {}

  /** Evidence for one side of a constraint that failed, at `path`. */
  side(
    clash: RawClash,
    c: Constraint,
    side: Side,
    path: readonly string[],
    resolved: Type,
  ): SideEvidence {
    const site = intoFn(siteOf(this.ctx, c, side, path));
    // Inside a fn, a result is explained by its body's own type, not by the link
    // from the body to the result.
    const body = site.role === 'fn result' ? this.bodyType(site) : null;
    const raw =
      body ??
      (c.kind === 'equal' ? typeAt(side === 'expected' ? c.expected : c.actual, path) : null);
    const other = this.otherType(clash, side);
    const steps: StepInfo[] = [];
    const seen = new Set<string>();

    // What forced the type of this side before it met the other side. A written
    // type needs no reason: the annotation itself is where the type comes from.
    const written = site.role === 'annotation' || site.node.kind === 'AnnotPat';
    if (written) void 0;
    else if (raw && raw.tag === 'var') steps.push(...this.followVar(raw.id, seen, 0));
    else if (raw) for (const v of freeVars(raw)) steps.push(...this.followVar(v, seen, 0));
    // A step that only finds another unknown (x : 'a) says nothing about the type's shape:
    // as the reason for 'a list it would be read as the reason for the list.
    for (let i = steps.length - 1; i >= 0; i--)
      if (this.ctx.finalSubst.apply(steps[i]!.step.type).tag === 'var') steps.splice(i, 1);
    // "true is a pattern of this fn, so its argument is a bool" explains the fn by this very
    // pattern: as a reason for the pattern's own type it goes round in a circle.
    for (let i = steps.length - 1; i >= 0; i--)
      if (steps[i]!.step.reason === 'match-pattern' && steps[i]!.node.id === site.node.id)
        steps.splice(i, 1);
    if (steps.length === 0 && !written) steps.push(...this.definitionSteps(site, c, side, path));
    steps.push(this.siteStep(c, site, side, resolved, other, steps.length > 0));

    const trimmed = steps.slice(Math.max(0, steps.length - MAX_STEPS));
    return {
      side,
      site,
      type: resolved,
      steps: trimmed,
      chain: {
        summary: this.summary(site, side, resolved, trimmed, other),
        steps: trimmed.map((s) => s.step),
      },
    };
  }

  /** The type of a fn's body as generated (the actual side of its fun-result constraint). */
  private bodyType(site: Site): Type | null {
    for (const c of this.ctx.constraints.values())
      if (c.kind === 'equal' && c.prov.reason === 'fun-result' && c.prov.node === site.node.id)
        return typeAt(c.actual, site.rest);
    return null;
  }

  private otherType(clash: RawClash, side: Side): Type | null {
    if (clash.kind !== 'mismatch') return null;
    return side === 'expected'
      ? this.ctx.finalSubst.apply(clash.right)
      : this.ctx.finalSubst.apply(clash.left);
  }

  // -------------------------------------------------------------------------
  // Following the solver log
  // -------------------------------------------------------------------------

  /** Steps explaining why variable `v` ended up with its type, root cause first. */
  followVar(v: TyVarId, seen: Set<string>, depth: number): StepInfo[] {
    if (depth > 4) return [];
    const b = this.ctx.finalSubst.binding(v);
    if (!b) return [];
    const c = this.ctx.constraints.get(b.cause);
    if (!c || c.kind !== 'equal') return [];
    const key = `${c.id}:${v}`;
    if (seen.has(key)) return [];
    seen.add(key);

    // Where does v occur in the constraint as generated?
    let side: Side = 'actual';
    let path = pathsOfVar(c.actual, v)[0];
    if (!path) {
      side = 'expected';
      path = pathsOfVar(c.expected, v)[0];
    }
    const resolved = this.ctx.finalSubst.apply({ tag: 'var', id: v, eq: false, overload: null });
    if (!path) {
      // Bound indirectly (through another variable of the constraint): one generic step,
      // unless all it found is another unknown, which explains nothing.
      const node = this.ctx.node(c.prov.node);
      if (!node || resolved.tag === 'var') return [];
      return [
        this.make(
          c,
          node,
          `${excerpt(this.ctx.text(node.id))} makes it ${aType(resolved, this.namer)}`,
          resolved,
          'other',
        ),
      ];
    }
    const vSite = siteOf(this.ctx, c, side, path);
    const otherSide: Side = side === 'actual' ? 'expected' : 'actual';
    const oSite = siteOf(this.ctx, c, otherSide, path);
    const otherRaw = typeAt(otherSide === 'actual' ? c.actual : c.expected, path);

    const prior: StepInfo[] = [];
    if (otherRaw)
      for (const u of freeVars(otherRaw))
        if (u !== v) prior.push(...this.followVar(u, seen, depth + 1));
    // One unknown equated with another by a rule that only links types (a body
    // and its function's result, two branches): the reason is wherever the
    // other unknown was decided, so this link adds nothing to read.
    if (otherRaw?.tag === 'var' && BOOKKEEPING.has(c.prov.reason)) return prior;
    // A pattern typed on its own, before the value it matches meets it: nothing to add.
    if (
      c.prov.reason === 'match-pattern' &&
      vSite.node.id === oSite.node.id &&
      vSite.role === 'pattern'
    )
      return prior;
    if (prior.length === 0 && depth === 0 && otherRaw && freeVars(otherRaw).length === 0) {
      prior.push(
        ...this.definitionSteps(oSite, c, otherSide, path).filter(
          (s) => s.kind === 'definition' || s.elsewhere,
        ),
      );
    }
    return [...prior, this.bindingStep(c, vSite, oSite, resolved)];
  }

  /** "x is the left operand of ^, and ^ joins two strings, so x : string". */
  private bindingStep(c: Constraint, v: Site, o: Site, t: Type): StepInfo {
    const ctx = this.ctx;
    const vText = excerpt(ctx.text(v.node.id));
    const oText = excerpt(ctx.text(o.node.id));
    const T = show(t, this.namer);
    // When the site could not be narrowed to the exact part, state the type of the whole site.
    const whole = v.rest.length > 0 ? ctx.finalType(v.node.id) : null;
    const vT = whole ? show(whole, this.namer) : T;
    const fnName = (n: AnyNode): string => {
      for (const a of [n, ...ctx.ancestors(n.id)]) {
        if (a.kind === 'FunBind') return a.name.name;
        if (a.kind === 'FnExp') return 'this fn';
      }
      return 'the function';
    };
    switch (c.prov.reason) {
      case 'infix-operands': {
        const infix = ctx.node(c.prov.node);
        if (infix?.kind !== 'InfixAppExp') break;
        const op = infix.op.name;
        const domain = c.kind === 'equal' ? ctx.substAt(c.id).apply(c.expected) : null;
        if (v.role === 'left operand' || v.role === 'right operand')
          return this.make(
            c,
            v.node,
            `${vText} is the ${v.role} of ${op}, and ${operatorFactAt(ctx, infix.op, domain, this.namer)}, so ${vText} : ${vT}`,
            t,
            'operand',
            { infix },
          );
        const operand = ctx.within(o.node.id, infix.left.id)
          ? infix.left
          : ctx.within(o.node.id, infix.right.id)
            ? infix.right
            : null;
        if (v.role === 'operator' && operand) {
          const ot = ctx.finalType(operand.id) ?? t;
          const which = operand.id === infix.left.id ? 'left operand' : 'right operand';
          return this.make(
            c,
            operand,
            `${excerpt(ctx.text(operand.id))} is the ${which} of ${op} and is ${aType(ot, this.namer)}, so ${op} ${ctx.isBasis(infix.op) ? worksOn(op, ot) : 'here works on'} ${typePlural(ot, this.namer)}`,
            ot,
            'operand',
            { infix },
          );
        }
        if (v.role === 'operator')
          return this.make(
            c,
            v.node,
            `${op} ${ctx.isBasis(infix.op) ? worksOn(op, t) : 'here works on'} ${typePlural(t, this.namer)}`,
            t,
            'operand',
            {
              infix,
            },
          );
        break;
      }
      case 'app-arg':
        if (v.role === 'argument') {
          const fnText = excerpt(ctx.text(o.node.id));
          // What the function takes is its whole parameter type, not the part at the path
          // (List.exists takes a function of type 'a -> bool, not a bool).
          const param =
            c.kind === 'equal' ? Subst.until(ctx.input.solverLog, c.id - 1).apply(c.expected) : t;
          const takes = typeEquals(ctx.finalSubst.apply(param), t) ? t : param;
          return this.make(
            c,
            v.node,
            `${vText} is passed to ${fnText}, which takes ${aType(takes, this.namer)}, so ${vText} : ${vT}`,
            t,
            'argument',
          );
        }
        if (v.role === 'function')
          return this.make(
            c,
            v.node,
            `${vText} is applied to ${oText}, which is ${aType(ctx.finalType(o.node.id) ?? t, this.namer)}`,
            t,
            'function',
            { other: o.node },
          );
        break;
      case 'app-fn':
        if (v.role === 'applied')
          return this.make(
            c,
            v.node,
            `${vText} is applied to an argument, so it is a function: ${vText} : ${vT}`,
            t,
            'function',
          );
        break;
      case 'if-cond':
        return this.make(
          c,
          v.node,
          `${vText} is the condition of an if, so ${vText} : bool`,
          t,
          'condition',
        );
      case 'if-branches':
      case 'match-result':
      case 'clause-result':
      case 'list-elems': {
        const what = {
          'if-branches': 'both branches of an if have the same type',
          'match-result': 'all arms of a case have the same type',
          'clause-result': 'all clauses of a function return the same type',
          'list-elems': 'all elements of a list have the same type',
        }[c.prov.reason];
        const oWhole = ctx.finalType(o.node.id);
        return this.make(
          c,
          v.node,
          `${what}, and ${oText} is ${aType(oWhole ?? t, this.namer)}, so ${vText} : ${whole ? vT : show(oWhole ?? t, this.namer)}`,
          t,
          'branch',
        );
      }
      case 'match-pattern': {
        const vW = show(ctx.finalType(v.node.id) ?? t, this.namer);
        const oW = show(ctx.finalType(o.node.id) ?? t, this.namer);
        // A pattern of a fn gives the fn's argument its type, not the fn's own.
        if (v.role === 'fn')
          return this.make(
            c,
            o.node,
            `${oText} is a pattern of ${vText}, so the argument of ${vText} is ${aType(ctx.finalType(o.node.id) ?? t, this.namer)}`,
            t,
            'pattern',
          );
        if (o.role === 'fn')
          return this.make(
            c,
            v.node,
            `${vText} is a pattern of ${oText}, whose argument is ${aType(t, this.namer)}, so ${vText} : ${vW}`,
            t,
            'pattern',
          );
        if (v.role === 'scrutinee')
          return this.make(
            c,
            v.node,
            `${oText} is matched against ${vText}, so ${vText} : ${oW}`,
            t,
            'pattern',
          );
        if (o.role === 'scrutinee')
          return this.make(
            c,
            v.node,
            `${vText} is matched against ${oText}, so ${vText} : ${vW}`,
            t,
            'pattern',
          );
        return this.make(
          c,
          v.node,
          `${vText} and ${oText} are patterns for the same value, so ${vText} : ${vW}`,
          t,
          'pattern',
        );
      }
      case 'clause-params':
        return this.make(
          c,
          v.node,
          `${vText} and ${oText} are both patterns for the argument of ${fnName(v.node)}, so ${vText} : ${show(ctx.finalType(v.node.id) ?? t, this.namer)}`,
          t,
          'pattern',
        );
      case 'fun-param': {
        const p = c.prov.node === v.node.id ? v : o;
        const pText = excerpt(ctx.text(p.node.id));
        const pT = ctx.finalType(p.node.id);
        return this.make(
          c,
          p.node,
          `the argument of ${fnName(p.node)} is matched against the pattern ${pText}, so it is ${aType(pT ?? t, this.namer)}`,
          pT ?? t,
          'pattern',
        );
      }
      case 'fun-result': {
        const body = ctx.node(c.prov.node);
        const bText = body ? excerpt(ctx.text(body.id)) : oText;
        const bT = body ? ctx.finalType(body.id) : null;
        return this.make(
          c,
          body ?? v.node,
          `${fnName(body ?? v.node)} returns ${bText}, which is ${aType(bT ?? t, this.namer)}`,
          bT ?? t,
          'other',
        );
      }
      case 'annotation': {
        const node = ctx.node(c.prov.node);
        const written =
          node?.kind === 'FunClause' && node.resultTy
            ? `you wrote the result type ${excerpt(ctx.text(node.resultTy.id))} for ${node.name.name}`
            : `you wrote ${excerpt(ctx.text(c.prov.span))}`;
        return this.make(
          c,
          v.node,
          v.role === 'annotation' ? written : `${written}, so ${vText} : ${vT}`,
          t,
          'annotation',
        );
      }
      case 'constructor': {
        // The first element of a list pattern: the list's elements have its type.
        const list = ctx.node(c.prov.node);
        if (list?.kind === 'ListPat') {
          const el = list.elems.find((e) => e.span.start === c.prov.span.start) ?? null;
          const elText = el ? excerpt(ctx.text(el.id)) : vText;
          return this.make(
            c,
            el ?? v.node,
            `${elText} is the first element of the list pattern ${excerpt(ctx.text(list.id))}, so its elements are ${typePlural(t, this.namer)}`,
            t,
            'constructor',
          );
        }
        return this.make(
          c,
          v.node,
          `${vText} is the argument of the constructor ${oText}, so ${vText} : ${vT}`,
          t,
          'constructor',
        );
      }
      case 'val-binding':
        if (ctx.node(c.prov.node)?.kind === 'VarPat')
          // Inference's value-restriction step: the variable's leftover type variables become dummies.
          return this.make(
            c,
            v.node,
            `${vText} could not be made polymorphic, so its unknown type became the placeholder ${vT}`,
            t,
            'other',
          );
        return this.make(
          c,
          v.node,
          `${vText} is bound to ${oText}, so ${vText} : ${vT}`,
          t,
          'other',
        );
      case 'bool-operand':
        return this.make(
          c,
          v.node,
          `${vText} is an operand of andalso/orelse, so ${vText} : bool`,
          t,
          'condition',
        );
      case 'equality':
        return this.make(c, v.node, `${vText} is compared with =, so ${vText} : ${vT}`, t, 'other');
      case 'literal':
        return this.make(c, v.node, `${vText} is ${aType(t, this.namer)} literal`, t, 'literal');
      case 'overload-default':
        return this.make(
          c,
          v.node,
          `nothing else fixes the type of ${vText}, so SML uses ${T}`,
          t,
          'other',
        );
      default:
        break;
    }
    return this.make(c, v.node, `${vText} : ${vT}`, t, 'other');
  }

  // -------------------------------------------------------------------------
  // Following definitions into earlier declarations
  // -------------------------------------------------------------------------

  /**
   * When a site is a use of a name defined elsewhere (an earlier `fun` or
   * `val`), explain the relevant part of its type from that definition.
   */
  private definitionSteps(s: Site, c: Constraint, side: Side, path: readonly string[]): StepInfo[] {
    const n = s.node;
    if (n.kind !== 'VarExp') return [];
    const def = this.ctx.definitionOf(n);
    if (def.kind !== 'fun' && def.kind !== 'pat') return [];
    const defNode = def.kind === 'fun' ? def.bind : def.pat;
    // Same declaration and not polymorphic: the solver log already covers it.
    if (
      this.ctx.topDecOf(defNode.id)?.id === this.ctx.topDecOf(n.id)?.id &&
      !this.isLetBound(defNode.id, n.id)
    )
      return [];
    const start = this.initialType(def);
    if (!start) return [];
    // Which part of the name's type is in conflict: for a called function, its parameter.
    const part =
      s.role === 'function' || s.role === 'operator' ? ['arrow.from', ...s.rest] : [...s.rest];
    const raw = typeAt(start, part);
    if (!raw) return [];
    const seen = new Set<string>();
    const inner =
      raw.tag === 'var'
        ? this.followVar(raw.id, seen, 1)
        : freeVars(raw).flatMap((v) => this.followVar(v, seen, 1));
    void c;
    void side;
    void path;
    return inner.map((st) => ({ ...st, elsewhere: true, definition: def }));
  }

  private isLetBound(defId: NodeId, useId: NodeId): boolean {
    for (const a of this.ctx.ancestors(useId)) {
      if (
        a.kind === 'LetExp' &&
        a.decs.some(
          (d) =>
            d.span.start <= this.ctx.node(defId)!.span.start &&
            this.ctx.node(defId)!.span.end <= d.span.end,
        )
      )
        return true;
    }
    return false;
  }

  /** The type a name started with in its own declaration ("(1) shout : 'a -> 'b"). */
  initialType(def: Definition): Type | null {
    const nameNode: NodeId | null =
      def.kind === 'fun' ? def.bind.name.id : def.kind === 'pat' ? def.pat.id : null;
    if (nameNode === null) return null;
    const ids = new Set<NodeId>([nameNode]);
    if (def.kind === 'fun') {
      ids.add(def.bind.id);
      for (const cl of def.bind.clauses) ids.add(cl.name.id);
    }
    if (def.kind === 'pat' && def.pat.kind === 'VarPat') ids.add(def.pat.name.id);
    for (const t of this.ctx.input.traces) {
      for (const line of t.lines) {
        if (
          line.fact.kind === 'has-type' &&
          ids.has(line.fact.subject.node) &&
          line.rule === 'start-general'
        )
          return line.fact.type;
      }
    }
    for (const t of this.ctx.input.traces) {
      for (const line of t.lines) {
        if (line.fact.kind === 'has-type' && ids.has(line.fact.subject.node)) return line.fact.type;
      }
    }
    return null;
  }

  // -------------------------------------------------------------------------
  // The step at the clash itself
  // -------------------------------------------------------------------------

  private siteStep(
    c: Constraint,
    s: Site,
    side: Side,
    t: Type,
    other: Type | null,
    hasPrior: boolean,
  ): StepInfo {
    const ctx = this.ctx;
    const n = s.node;
    const text = excerpt(ctx.text(n.id));
    const T = show(t, this.namer);

    if (n.kind === 'ConstExp' || n.kind === 'ConstPat')
      return this.make(c, n, literalReason(text, n.value.type, other), t, 'literal');
    if (n.kind === 'AnnotPat') return this.make(c, n, `you wrote ${text}`, t, 'annotation');
    if (s.role === 'curried clause' && n.kind === 'FunClause')
      return this.make(c, n, curriedText(n, show(t, this.namer)), t, 'other');

    if (s.role === 'function' && (c.prov.reason === 'app-arg' || c.prov.reason === 'constructor')) {
      const fnType = n.kind === 'VarExp' || n.kind === 'LongId' ? this.useType(n.id) : null;
      const fnT = fnType ? show(fnType, this.namer) : null;
      const must = this.param(s, t).must;
      if (n.kind === 'VarExp') {
        const def = ctx.definitionOf(n);
        if (def.kind === 'fun' || def.kind === 'pat') {
          const defLine = ctx.line(def.kind === 'fun' ? def.bind.id : def.pat.id);
          const sameLine = defLine === ctx.line(n.id);
          const where = sameLine ? '' : ` (line ${defLine})`;
          const head = fnT
            ? `${text} : ${fnT}${where}`
            : `${text} is defined${where ? ` on line ${defLine}` : ' here'}`;
          return this.make(c, n, `${hasPrior ? 'so ' : ''}${head}, and ${must}`, t, 'function', {
            definition: def,
          });
        }
        const fact = basisFact(def.name);
        if (fact)
          return this.make(c, n, `${fact}, so ${must}`, t, 'basis', {
            definition: def,
          });
        if (fnT)
          return this.make(c, n, `${text} : ${fnT}, so ${must}`, t, 'basis', {
            definition: def,
          });
      }
      return this.make(c, n, `${text} ${this.param(s, t).takes}`, t, 'function');
    }

    if (s.role === 'application' && c.prov.reason === 'app-fn' && n.kind === 'AppExp')
      return this.make(
        c,
        n,
        `${excerpt(ctx.text(n.fn.id))} is applied to ${excerpt(ctx.text(n.arg.id))}, so it must be a function`,
        t,
        'function',
      );

    if (side === 'expected') {
      const rule = ruleText(n, c.prov.reason);
      if (rule) return this.make(c, n, rule, t, 'condition');
    }
    if (s.role === 'fn' && c.prov.reason === 'fun-result')
      return this.make(
        c,
        n,
        `${hasPrior ? 'so ' : ''}this fn must return ${aType(t, this.namer)}`,
        t,
        'other',
      );

    if (s.role === 'operator' && n.kind === 'LongId') {
      const domain = c.kind === 'equal' ? ctx.substAt(c.id).apply(c.expected) : null;
      return this.make(c, n, operatorFactAt(ctx, n, domain, this.namer), t, 'basis');
    }

    if (s.role === 'annotation') {
      const p = ctx.parent(n.id);
      return this.make(
        c,
        n,
        p?.kind === 'FunClause' && p.resultTy?.id === n.id
          ? `you wrote the result type ${text} for ${p.name.name}`
          : `you wrote the type ${text}`,
        t,
        'annotation',
      );
    }

    const prefix = hasPrior ? 'so ' : '';
    // The type stated must be the type of the code named (SOME 1 is an int option, not an int).
    const subj = subject(ctx, s, t);
    const aT = aType(subj.type, this.namer);
    if (subj.text !== null) {
      const kind: StepKind = s.role === 'argument' ? 'argument' : 'other';
      return this.make(c, n, `${prefix}${subj.text} is ${aT}`, t, kind);
    }
    switch (s.role) {
      case 'argument':
        return this.make(c, n, `${prefix}the argument ${text} is ${aT}`, t, 'argument');
      case 'fn result':
        return this.make(c, n, `${prefix}this fn returns ${text}, which is ${aT}`, t, 'other');
      case 'fn parameter':
        return this.make(c, n, `${prefix}this fn takes ${text}, which is ${aT}`, t, 'pattern');
      case 'left operand':
      case 'right operand':
        return this.make(c, n, `${prefix}the ${s.role} ${text} is ${aT}`, t, 'operand');
      case 'condition':
        return this.make(c, n, `${prefix}the condition ${text} is ${aT}`, t, 'condition');
      case 'if':
        return this.make(c, n, 'the condition of an if must be a bool', t, 'condition');
      case 'then branch':
      case 'else branch':
      case 'earlier arm':
      case 'arm':
      case 'earlier clause':
      case 'clause':
      case 'earlier element':
      case 'element':
        return this.make(c, n, `${prefix}${roleName(s.role)} ${text} is ${aT}`, t, 'branch');
      case 'pattern':
      case 'scrutinee':
      case 'binding pattern':
        return this.make(c, n, `${prefix}the ${s.role} ${text} is ${aT}`, t, 'pattern');
      default:
        return this.make(c, n, `${prefix}${text} is ${aT}`, t, 'other');
    }
    void T;
  }

  /**
   * What a called function's parameter must be, from its whole type: "takes a
   * string list", or for one component of a tuple argument "takes an int list
   * list as the second component of its argument".
   */
  private param(s: Site, leaf: Type): { takes: string; must: string } {
    const n = s.node;
    const fnType =
      n.kind === 'VarExp' || n.kind === 'LongId' ? this.useType(n.id) : this.ctx.finalType(n.id);
    const from = fnType?.tag === 'arrow' ? fnType.from : null;
    const seg = s.rest[0] ? parseSegment(s.rest[0]) : null;
    if (from && seg?.kind === 'field' && /^\d+$/.test(seg.label) && from.tag === 'record') {
      const f = from.fields.find((x) => x.label === seg.label);
      if (f) {
        const ord = ordinal(Number(seg.label));
        return {
          takes: `takes ${aType(f.type, this.namer)} as the ${ord} component of its argument`,
          must: `the ${ord} component of its argument must be ${aType(f.type, this.namer)}`,
        };
      }
    }
    const t = from ?? leaf;
    return {
      takes: `takes ${aType(t, this.namer)}`,
      must: `its argument must be ${aType(t, this.namer)}`,
    };
  }

  private reasonOf(steps: readonly StepInfo[]): string | undefined {
    return steps[steps.length - 1]?.step.reason;
  }

  /** The type of a name at a use, as the use saw it (resolved). */
  private useType(id: NodeId): Type | null {
    const n = this.ctx.node(id);
    if (!n) return null;
    const direct = this.ctx.finalType(id);
    if (direct) return direct;
    if (n.kind === 'VarExp') return this.ctx.finalType(n.name.id);
    return null;
  }

  // -------------------------------------------------------------------------
  // Summaries
  // -------------------------------------------------------------------------

  private summary(
    s: Site,
    side: Side,
    t: Type,
    steps: readonly StepInfo[],
    other: Type | null,
  ): string {
    const ctx = this.ctx;
    const n = s.node;
    const text = excerpt(ctx.text(n.id));
    const aT = aType(t, this.namer);
    const root = steps[0];
    void other;
    if (n.kind === 'ConstExp' || n.kind === 'ConstPat') return `${text} is ${aT} literal`;
    if (s.role === 'curried clause' && n.kind === 'FunClause')
      return curriedText(n, show(t, this.namer));
    if (s.role === 'operator' && n.kind === 'LongId') {
      const last = steps[steps.length - 1];
      // "n is the left operand of :: and is an int, so :: here works on ints" says it all.
      const operand = steps[steps.length - 2];
      if (operand?.kind === 'operand' && operand.infix?.op.id === n.id) return operand.step.text;
      const because = root && root !== last ? this.because(root) : null;
      return because ?? (last ? last.step.text : `${text} takes ${aT}`);
    }
    if (s.role === 'function') {
      const because = root && root !== steps[steps.length - 1] ? this.because(root) : null;
      const takes = this.param(s, t).takes;
      return because ? `${text} ${takes} because ${because}` : `${text} ${takes}`;
    }
    if (s.role === 'annotation' || n.kind === 'AnnotPat') return `you wrote ${text}`;
    if (s.role === 'application' && n.kind === 'AppExp')
      return `${excerpt(ctx.text(n.fn.id))} is applied to ${excerpt(ctx.text(n.arg.id))}, so it must be a function`;
    if (side === 'expected') {
      const rule = ruleText(n, this.reasonOf(steps));
      if (rule) return rule;
    }
    if (s.role === 'fn' && this.reasonOf(steps) === 'fun-result') {
      const because = root && root !== steps[steps.length - 1] ? this.because(root) : null;
      return because ? `this fn must return ${aT} because ${because}` : `this fn must return ${aT}`;
    }
    const because = root && root !== steps[steps.length - 1] ? this.because(root) : null;
    const subj = subject(ctx, s, t);
    const what = subj.text ?? text;
    const it = aType(subj.type, this.namer);
    return because ? `${what} is ${it} because ${because}` : `${what} is ${it}`;
  }

  /** "its body joins x with "!" using ^", "you wrote x : int", ... */
  because(root: StepInfo): string {
    const ctx = this.ctx;
    if (root.kind === 'operand' && root.infix) {
      const inf = root.infix;
      const action = (ctx.isBasis(inf.op) ? operatorAction : appliedAction)(
        inf.op.name,
        excerpt(ctx.text(inf.left.id), 20),
        excerpt(ctx.text(inf.right.id), 20),
      );
      return root.elsewhere
        ? `its body ${action}`
        : `${excerpt(ctx.text(inf.id))} ${action.replace(/^\w+/, (w) => w)}`;
    }
    if (root.kind === 'literal')
      return `${excerpt(ctx.text(root.node.id))} is ${aType(root.step.type, this.namer)} literal`;
    if (root.kind === 'annotation') return root.step.text;
    return root.step.text;
  }

  /** "its body uses x ^ "!" (line 1), and ^ joins two strings": the root cause, for details. */
  rootPhrase(root: StepInfo): string {
    const ctx = this.ctx;
    if (root.kind === 'operand' && root.infix) {
      const inf = root.infix;
      const c = ctx.constraints.get(root.step.constraint);
      const domain = c && c.kind === 'equal' ? ctx.substAt(c.id).apply(c.expected) : null;
      const where = root.elsewhere ? 'its body uses' : 'it uses';
      return `${where} ${excerpt(ctx.text(inf.id))} (line ${ctx.line(inf.id)}), and ${operatorFactAt(ctx, inf.op, domain, this.namer)}`;
    }
    return root.step.text;
  }

  private make(
    c: Constraint,
    node: AnyNode,
    text: string,
    type: Type,
    kind: StepKind,
    extra: { infix?: InfixAppExp; definition?: Definition; other?: AnyNode } = {},
  ): StepInfo {
    return {
      step: {
        constraint: c.id as ConstraintId,
        reason: c.prov.reason,
        node: node.id,
        span: node.span,
        text,
        type,
      },
      kind,
      node,
      ...extra,
    };
  }
}

/** The rule an expected side stands for, when it is a fixed type rather than code. */
function ruleText(n: AnyNode, reason: string | undefined): string | null {
  if (reason === 'bool-operand') {
    if (n.kind === 'AndalsoExp') return 'andalso needs two bools';
    if (n.kind === 'OrelseExp') return 'orelse needs two bools';
    if (n.kind === 'WhileExp') return 'the condition of a while loop must be a bool';
  }
  if (reason === 'raise' && n.kind === 'RaiseExp')
    return 'raise needs an exception, a value of type exn';
  if (reason === 'handle' && n.kind === 'HandleExp')
    return 'a handler matches exceptions, values of type exn';
  return null;
}

function roleName(role: string): string {
  switch (role) {
    case 'then branch':
      return 'the then branch';
    case 'else branch':
      return 'the else branch';
    case 'earlier arm':
      return 'an earlier arm';
    case 'arm':
      return 'this arm';
    case 'earlier clause':
      return 'an earlier clause';
    case 'clause':
      return 'this clause';
    case 'earlier element':
      return 'an earlier element';
    case 'element':
      return 'the element';
    default:
      return role;
  }
}

/** The function a FunBind defines, by name, for messages. */
export function funName(b: FunBind): string {
  return b.name.name;
}

/**
 * How to state the type of a site's code truthfully. The conflict may be about
 * a part of the code's type (the int in int option); a sentence that names
 * the code must then give the code's own type, or name the part: "SOME 1 is
 * an int option", "the second component of f x is an int". `text` is null
 * when the code itself is named; `type` is the type to state.
 */
export function subject(
  ctx: ExplainContext,
  s: Site,
  part: Type,
): { readonly text: string | null; readonly type: Type } {
  if (s.rest.length === 0) return { text: null, type: part };
  const own = ctx.finalType(s.node.id);
  if (!own || typeEquals(own, part)) return { text: null, type: part };
  const labels = s.rest.map((r) => parseSegment(r));
  const fields = labels.every((l) => l?.kind === 'field' && own.tag === 'record');
  const at = fields ? typeAt(own, s.rest) : null;
  if (at && typeEquals(at, part)) {
    let text = excerpt(ctx.text(s.node.id));
    for (const l of labels) {
      const label = (l as { label: string }).label;
      text = /^\d+$/.test(label)
        ? `the ${ordinal(Number(label))} component of ${text}`
        : `the field ${label} of ${text}`;
    }
    return { text, type: part };
  }
  return { text: null, type: own };
}

/**
 * What an infix operator needs, as a fact: the Basis's own operator by what it
 * does ("^ joins two strings"), the program's own by its type ("+ here is the
 * + defined on line 1, which takes a string * string").
 */
export function operatorFactAt(
  ctx: ExplainContext,
  op: LongId,
  domain: Type | null,
  namer: TypeNamer,
): string {
  if (ctx.isBasis(op)) return operatorFact(op.name, domain, namer);
  const use = { kind: 'VarExp', id: op.id, span: op.span, name: op } as Exp & { kind: 'VarExp' };
  const def = ctx.definitionOf(use);
  const node = def.kind === 'fun' ? def.bind : def.kind === 'pat' ? def.pat : null;
  const where = node ? ` defined on line ${ctx.line(node.id)}` : ' of this program';
  return domain
    ? `${op.name} here is the ${op.name}${where}, which takes ${aType(domain, namer)}`
    : `${op.name} here is the ${op.name}${where}`;
}

/** What code does with an operator that is not the Basis's: it applies it. */
function appliedAction(op: string, left: string, right: string): string {
  return `applies ${op} to ${left} and ${right}`;
}

/** "map takes 2 arguments, so map applied to 1 is a function: 'a list -> 'b list". */
function curriedText(clause: FunClause, t: string): string {
  const k = clause.params.length;
  const f = clause.name.name;
  return `${f} takes ${k} arguments, so ${f} applied to 1 is a function: ${t}`;
}
