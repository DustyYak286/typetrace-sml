/**
 * Error explanation entry point.
 *
 * Turns each RawClash from inference into a Diagnostic with a specific code,
 * the two chains of evidence, ranked suspects and verified fix suggestions:
 *
 *   classify.ts   RawClash -> DiagnosticCode
 *   sites.ts      which code stands behind each side of a constraint
 *   evidence.ts   why each side has its type (solver log + definitions)
 *   messages.ts   headline and explanation templates
 *   smlnj.ts      what SML/NJ would print
 *   blame.ts      suspects, by re-checking the program with holes and fixes
 *   fixes.ts      the catalog of common mistakes
 *   warnings.ts   per-declaration checks: redundant and nonexhaustive matches,
 *                 val bindings, the value restriction, polyEqual
 */
import type { NodeId, Program } from '../contracts/ast.js';
import type { Binding, Constraint, RawClash } from '../contracts/constraints.js';
import type { Diagnostic } from '../contracts/diagnostics.js';
import type { Env } from '../contracts/env.js';
import type { CheckResult } from '../contracts/result.js';
import type { Span } from '../contracts/span.js';
import type { DecTrace } from '../contracts/trace.js';
import { freeVars, typeEquals, type Type } from '../contracts/types.js';
import { check } from '../check/index.js';
import { TypeNamer } from '../types/print.js';
import { blame, spent, type Spend } from './blame.js';
import { classify, handlerPattern } from './classify.js';
import { ExplainContext } from './context.js';
import { EvidenceBuilder, type SideEvidence } from './evidence.js';
import { renderMessage } from './messages.js';
import { recheckWith, type Recheck } from './recheck.js';
import { aType, excerpt, typePlural } from './english.js';
import { hiddenRuleMessage, smlnjMessage } from './smlnj.js';
import { typeAt } from './subst.js';

export interface ExplainInput {
  readonly source: string;
  readonly program: Program;
  readonly constraints: readonly Constraint[];
  readonly solverLog: readonly Binding[];
  readonly clashes: readonly RawClash[];
  readonly nodeTypes: ReadonlyMap<NodeId, Type>;
  readonly env: Env;
  readonly traces: readonly DecTrace[];
}

export interface ExplainOptions {
  /**
   * How edited programs are re-checked for blame and fix verification.
   * Defaults to the engine's own `check`. Pass `null` to skip blame and fixes.
   */
  readonly recheck?: Recheck | null;
  /** Where the student last edited, if known (the website knows). */
  readonly lastEdit?: Span | null;
  /**
   * The most work blame and fix verification may do for the whole request:
   * re-checked programs, and milliseconds. When it runs out, the remaining
   * errors are explained without suspects and fixes.
   */
  readonly budget?: { readonly rechecks?: number; readonly ms?: number };
}

/** Re-checks for a whole request: many errors in a long file must not take long. */
const REQUEST_RECHECKS = 6000;
const REQUEST_MS = 3000;

export type { Recheck, RecheckResult } from './recheck.js';
export { recheckWith } from './recheck.js';
export type { DeclarationInput } from './warnings.js';
export { checkDeclaration } from './warnings.js';

export function defaultRecheck(): Recheck {
  return recheckWith((src, o) => check(src, o) as CheckResult);
}

export function explainClashes(input: ExplainInput, options: ExplainOptions = {}): Diagnostic[] {
  const ctx = new ExplainContext(input);
  const recheck = options.recheck === undefined ? defaultRecheck() : options.recheck;
  const spend: Spend = {
    rechecks: options.budget?.rechecks ?? REQUEST_RECHECKS,
    deadline: Date.now() + (options.budget?.ms ?? REQUEST_MS),
  };
  const out = input.clashes.map((clash) => explainOne(ctx, clash, recheck, options, spend));
  // After the per-clash diagnostics, so each clash keeps its index (trace lines link to it).
  const extra = out.flatMap((d, i) => hiddenRuleError(ctx, input.clashes[i]!, d));
  return [...out, ...extra];
}

/**
 * A handler whose first pattern does not match exceptions: SML/NJ reports
 * the mistake twice, first as a disagreement with the hidden last rule of
 * every handler, `exn => raise exn`. The engine does too, so each error the
 * student sees in the REPL has its explanation here.
 */
function hiddenRuleError(ctx: ExplainContext, clash: RawClash, d: Diagnostic): Diagnostic[] {
  const c = 'constraint' in clash ? ctx.constraints.get(clash.constraint) : undefined;
  const pat = c ? ctx.node(c.prov.node) : undefined;
  if (!c || !pat || c.prov.reason !== 'handle' || c.prov.related.length > 0) return [];
  if (!handlerPattern(ctx, pat)) return [];
  const handle = ctx.parent(ctx.parent(pat.id)!.id);
  if (handle?.kind !== 'HandleExp') return [];
  const text = hiddenRuleMessage(ctx, handle);
  const t = ctx.finalType(pat.id);
  if (!text || !t) return [];
  const namer = new TypeNamer();
  const p = excerpt(ctx.text(pat.id), 30);
  return [
    {
      ...d,
      span: handle.span,
      message: `This handler's patterns match ${typePlural(t, namer)}, but its hidden last rule matches exceptions`,
      detail:
        'SML/NJ ends every handler with a hidden rule, exn => raise exn, which passes any other exception on. ' +
        "All rules of a match take the same type of value, so the handler's own patterns must match exceptions (type exn) too. " +
        `This is the same mistake as the next error: ${p} is ${aType(t, namer)}, not an exception.`,
      smlnjMessage: text,
    },
  ];
}

function explainOne(
  ctx: ExplainContext,
  clash: RawClash,
  recheck: Recheck | null,
  options: ExplainOptions,
  spend: Spend,
): Diagnostic {
  const c = 'constraint' in clash ? ctx.constraints.get(clash.constraint) : undefined;
  const ref = traceRef(ctx, clash);
  const trace = ctx.input.traces.find((t) => t.dec === ref?.dec);
  const fact = trace?.lines.find((l) => l.index === ref?.line)?.fact;
  const visible =
    fact?.kind === 'clash'
      ? new Set([...freeVars(fact.left), ...freeVars(fact.right)])
      : new Set<number>();
  const names = Object.fromEntries(
    Object.entries(trace?.varNames ?? {}).filter(([id]) => visible.has(Number(id))),
  );
  if (clash.kind === 'circular') {
    // Later checking may alias the variable after the derivation stopped.
    // Its explanation still uses the name visible at the conflict.
    const resolved = ctx.finalSubst.apply({ tag: 'var', id: clash.var, eq: false, overload: null });
    if (resolved.tag === 'var' && names[clash.var]) names[resolved.id] = names[clash.var]!;
  }
  const namer = new TypeNamer(names);
  namer.reserve(Object.values(names));
  const evidence = new EvidenceBuilder(ctx, namer);

  // The two sides of the conflict.
  let E: SideEvidence | null = null;
  let A: SideEvidence | null = null;
  let expected: Type | null = null;
  let actual: Type | null = null;
  if (c && c.kind === 'equal') {
    if (clash.kind === 'mismatch') {
      expected = ctx.substAt(c.id).apply(clash.left);
      actual = ctx.substAt(c.id).apply(clash.right);
      E = evidence.side(clash, c, 'expected', clash.path, expected);
      A = evidence.side(clash, c, 'actual', clash.path, actual);
    } else if (clash.kind === 'circular' || clash.kind === 'rigid') {
      // No path is given: find where the two sides part (the rigid variable, or the variable
      // that would contain itself), so each side is about one piece of code.
      const sub = ctx.substAt(c.id);
      const whole = {
        e:
          clash.kind === 'rigid'
            ? ctx.finalSubst.apply(sub.apply(c.expected))
            : sub.apply(c.expected),
        a: clash.kind === 'rigid' ? ctx.finalSubst.apply(sub.apply(c.actual)) : sub.apply(c.actual),
      };
      const path =
        clash.kind === 'rigid'
          ? fact?.kind === 'clash' &&
            typeEquals(fact.left, whole.e) &&
            typeEquals(fact.right, whole.a)
            ? []
            : partPath(whole.e, whole.a, (t) => t.tag === 'rigid' && t.name === clash.rigidName)
          : partPath(whole.e, whole.a, (t) => {
              const variable = sub.apply({ tag: 'var', id: clash.var, eq: false, overload: null });
              return t.tag === 'var' && variable.tag === 'var' && t.id === variable.id;
            });
      expected = typeAt(whole.e, path) ?? whole.e;
      actual = typeAt(whole.a, path) ?? whole.a;
      E = evidence.side(clash, c, 'expected', path, expected);
      A = evidence.side(clash, c, 'actual', path, actual);
      // The infinite-type equation always puts the variable before the type containing it.
      if (clash.kind === 'circular' && actual.tag === 'var') {
        [expected, actual] = [actual, expected];
        [E, A] = [A, E];
      }
      if (clash.kind === 'circular') {
        // RawClash records the equation at the failure, before later aliases.
        expected = { tag: 'var', id: clash.var, eq: false, overload: null };
        actual = clash.type;
      }
    }
  } else if (c && (clash.kind === 'not-equality' || clash.kind === 'not-in-overload-class')) {
    actual = ctx.finalSubst.apply(clash.type);
  }

  const cls = classify(ctx, clash, c, expected, actual);
  const node = c ? ctx.node(c.prov.node) : 'node' in clash ? ctx.node(clash.node) : undefined;
  const span = c?.prov.span ?? node?.span ?? { start: 0, end: 0 };
  // Out of budget: the error keeps its explanation, without suspects and fixes.
  const blamed =
    recheck && !spent(spend)
      ? blame(
          ctx,
          namer,
          { clash, constraint: c, expected: E, actual: A, span },
          { recheck, lastEdit: options.lastEdit ?? null, spend },
        )
      : { suspects: [], fixes: [] };
  // After blame: a rewrite the explanation suggests is labelled by its verified fix.
  const msg = renderMessage({
    ctx,
    namer,
    evidence,
    code: cls.code,
    clash,
    constraint: c,
    expected: E,
    actual: A,
    app: cls.app,
    fixes: blamed.fixes,
  });

  return {
    severity: 'error',
    phase: 'type',
    code: cls.code,
    span,
    message: msg.message,
    detail: msg.detail,
    conflict:
      E && A && expected && actual
        ? { expected, actual, expectedEvidence: E.chain, actualEvidence: A.chain }
        : null,
    suspects: blamed.suspects,
    fixes: blamed.fixes,
    traceRef: traceRef(ctx, clash),
    smlnjMessage: safe(() => smlnjMessage(ctx, cls.code, clash, c, E, A)),
  };
}

/**
 * The path to the first place where two types differ and one of them is
 * `target` (for a rigid clash: the user's type variable), as segments for
 * typeAt: ["tuple.1"], ["arrow.from"], ...
 */
function partPath(a: Type, b: Type, target: (t: Type) => boolean): string[] {
  const go = (x: Type, y: Type, path: string[]): string[] | null => {
    if (target(x) !== target(y)) return path;
    if (x.tag === 'arrow' && y.tag === 'arrow')
      return go(x.from, y.from, [...path, 'arrow.from']) ?? go(x.to, y.to, [...path, 'arrow.to']);
    if (x.tag === 'record' && y.tag === 'record') {
      for (const f of x.fields) {
        const g = y.fields.find((h) => h.label === f.label);
        const r = g ? go(f.type, g.type, [...path, `tuple.${f.label}`]) : null;
        if (r) return r;
      }
      return null;
    }
    if (x.tag === 'con' && y.tag === 'con' && x.con.stamp === y.con.stamp) {
      for (let i = 0; i < x.args.length; i++) {
        const r = go(x.args[i]!, y.args[i]!, [...path, `con.${i}`]);
        if (r) return r;
      }
    }
    return null;
  };
  return go(a, b, []) ?? [];
}

function traceRef(ctx: ExplainContext, clash: RawClash): Diagnostic['traceRef'] {
  if (!('constraint' in clash)) return null;
  let fallback: Diagnostic['traceRef'] = null;
  for (const t of ctx.input.traces) {
    for (const line of t.lines) {
      if (line.constraint !== clash.constraint) continue;
      if (line.fact.kind === 'clash') return { dec: t.dec, line: line.index };
      fallback ??= { dec: t.dec, line: line.index };
    }
  }
  return fallback;
}

function safe<T>(f: () => T): T | null {
  try {
    return f();
  } catch {
    return null;
  }
}
