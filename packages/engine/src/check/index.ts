/**
 * Type checking entry point.
 *
 * Pipeline: parse -> elaborate core and modules with
 * provenance and trace lines -> explain clashes -> CheckResult.
 */
import { nameOrder, nameTraces } from './name-traces.js';
import type { NodeId, Pat, Program, TopDec } from '../contracts/ast.js';
import type { RawClash } from '../contracts/constraints.js';
import type { Diagnostic } from '../contracts/diagnostics.js';
import type { Env, StructureEnv } from '../contracts/env.js';
import type { CheckOptions, CheckResult, ParseResult } from '../contracts/result.js';
import type { Span } from '../contracts/span.js';
import type { DecTrace, TraceLine } from '../contracts/trace.js';
import type { Type } from '../contracts/types.js';
import { forEachNode, nodeSpans } from '../ast/nodes.js';
import { initialEnv } from '../basis/initial.js';
import { checkDeclaration, explainClashes } from '../explain/index.js';
import { coreApi, type CoreApi, type Supply } from '../infer/api.js';
import { extendEnv } from '../infer/env.js';
import { Elaborator, isCoreDec, type DecResult } from '../infer/elaborate.js';
import {
  afterCmMake,
  Diagnostics,
  elabTopModuleDec,
  type Libraries,
  type TopModuleDec,
  type TopModuleResult,
} from '../modules/index.js';
import { realPatternMessage } from '../explain/smlnj.js';
import { parse } from '../parse/index.js';
import { lex } from '../parse/lexer.js';
import { NUMERIC_TYCONS } from '../types/builtins.js';
import { printType } from '../types/print.js';

export interface CheckProgramOptions extends CheckOptions {
  /** Start from this environment instead of the Basis. */
  readonly env?: Env;
  /** Libraries `CM.make "path"` can load, by file name (`queue.cm`). None by default. */
  readonly libraries?: Libraries;
}

export function check(source: string, options: CheckProgramOptions = {}): CheckResult {
  const parsed = parse(source, options.fileName ?? 'input.sml');
  return checkParsed(source, parsed, options);
}

/** Check an already parsed program (tests build ASTs by hand and come in here). */
export function checkParsed(
  source: string,
  parsed: ParseResult,
  options: CheckProgramOptions = {},
): CheckResult {
  const env0 = options.env ?? initialEnv();
  const wideNumbers = reachesWideNumbers(source);
  let el = new Elaborator({ source, trace: options.trace !== false, wideNumbers });
  let env = env0;
  if (parsed.program) {
    const first = elaborateProgram(
      el,
      source,
      parsed.program,
      env0,
      parsed.diagnostics,
      options.libraries,
    );
    env = first.env;
    // A curried function used inside its own declaration: when that
    // declaration fails, which errors SML/NJ reports depends on its order of
    // typing (fn x => fn y => case (x, y) of ...), so check again that way.
    // A declaration that type checks gets the same types either way.
    const curried = first.failed.flatMap(curriedRecursive);
    if (curried.length > 0) {
      el = new Elaborator({
        source,
        trace: options.trace !== false,
        curriedAsFn: new Set(curried),
        wideNumbers,
      });
      env = elaborateProgram(
        el,
        source,
        parsed.program,
        env0,
        parsed.diagnostics,
        options.libraries,
      ).env;
    }
  }

  const constraints = el.constraints;
  const nodeTypes = new Map([...el.nodeTypes].map(([id, t]) => [id, el.solver.resolve(t)]));
  const nodeSchemes = new Map(
    [...el.nodeSchemes].map(([id, sc]) => [
      id,
      { quantified: sc.quantified, body: el.solver.resolve(sc.body) },
    ]),
  );
  const traces = el.trace.traces;
  const clashDiags = explain(source, parsed, el, constraints, nodeTypes, env, traces, options);

  // Preserve the order in which elaboration found errors. Source positions
  // cannot represent it: a bad argument is checked before its application,
  // and case arms are checked before the scrutinee is compared with them.
  const diagnostics: Diagnostic[] = [...parsed.diagnostics];
  const extra = clashDiags.slice(el.clashes.length);
  const appendClash = (i: number) => {
    const diagnostic = clashDiags[i]!;
    // Explanation can expand a handler clash into its hidden-rule check,
    // followed by the expression/handler check. Both keep the same conflict.
    diagnostics.push(
      ...extra.filter((d) => d.conflict !== null && d.conflict === diagnostic.conflict),
    );
    diagnostics.push(diagnostic);
  };
  let nextClash = 0;
  el.diagnostics.forEach((d, i) => {
    const before = el.diagnosticClashCounts[i] ?? 0;
    while (nextClash < before) appendClash(nextClash++);
    diagnostics.push(smlnjSyntax(d, parsed.program));
  });
  while (nextClash < el.clashes.length) appendClash(nextClash++);
  diagnostics.push(...extra.filter((d) => !diagnostics.includes(d)));
  // Keep module-only diagnostic presentation unchanged; expression clashes
  // still retain their discovery order, including inside structures.
  const moduleSlots = diagnostics.flatMap((d, i) => (d.phase === 'module' ? [i] : []));
  const moduleDiagnostics = moduleSlots
    .map((i) => diagnostics[i]!)
    .sort((a, b) => a.span.start - b.span.start);
  moduleSlots.forEach((slot, i) => {
    diagnostics[slot] = moduleDiagnostics[i]!;
  });
  // SML/NJ resolves names before type checking.
  const order =
    parsed.program && diagnostics.some((d) => d.code.startsWith('UNBOUND_'))
      ? nameOrder(parsed.program)
      : new Map<number, number>();
  for (const td of parsed.program?.decs ?? []) {
    if (!isCoreDec(td.dec)) continue;
    const slots = diagnostics.flatMap((d, i) =>
      i >= parsed.diagnostics.length && d.span.start >= td.span.start && d.span.end <= td.span.end
        ? [i]
        : [],
    );
    const within = slots
      .map((i) => diagnostics[i]!)
      .sort(
        (a, b) =>
          Number(!a.code.startsWith('UNBOUND_')) - Number(!b.code.startsWith('UNBOUND_')) ||
          (a.code.startsWith('UNBOUND_') && b.code.startsWith('UNBOUND_')
            ? (order.get(a.span.start) ?? 0) - (order.get(b.span.start) ?? 0)
            : 0),
      );
    slots.forEach((slot, i) => {
      diagnostics[slot] = within[i]!;
    });
  }
  linkClashLines(el.trace.allClashLines, clashDiags, diagnostics);
  const presented = nameTraces(parsed.program, source, el, traces, diagnostics, constraints);

  return {
    parse: parsed,
    bindings: el.topBindings,
    traces: presented.traces,
    nodeTypes,
    nodeSchemes,
    constraints: presented.constraints,
    solverLog: el.solver.log,
    clashes: el.clashes,
    diagnostics,
    env,
  };
}

function elaborateProgram(
  el: Elaborator,
  source: string,
  program: Program,
  env0: Env,
  syntaxErrors: readonly Diagnostic[],
  libraries?: Libraries,
): { env: Env; failed: TopDec[] } {
  const api = coreApi(el);
  const spans = nodeSpans(program);
  // `env` holds what the declarations that type checked bind. SML/NJ
  // compiles the declarations up to a `;` (a phrase) together: in the rest
  // of the phrase, a name whose declaration failed keeps the type it got
  // (the error type where the failure was), so its uses raise no new error;
  // after the `;` it is unbound. `live` is `env` plus those names.
  let env = env0;
  let live = env0;
  const failed: TopDec[] = [];
  program.decs.forEach((td, i) => {
    const next = program.decs[i + 1];
    const phraseEnds = next === undefined || hasSemicolon(source, td.span.end, next.span.start);
    el.beginTopDec(td, el.titleOf(td));
    // SML/NJ binds nothing from a declaration with a syntax error in it.
    const syntaxError = syntaxErrors.some(
      (d) => d.severity === 'error' && d.span.start >= td.span.start && d.span.start < td.span.end,
    );
    if (syntaxError) el.markFailed();
    if (!isCoreDec(td.dec)) {
      const before = live;
      live = elaborateModuleDec(
        el,
        source,
        api,
        spans,
        td,
        td.dec as TopModuleDec,
        live,
        syntaxError,
        program,
      );
      if (el.failed) failed.push(td);
      else env = env === before ? live : extendWithNew(env, before, live);
      if (phraseEnds) live = env;
      return;
    }
    let r: DecResult;
    try {
      r = el.elabAnyDec(td.dec, { env: live, level: 0, tyvars: new Map(), path: [] }, true);
    } catch (e) {
      // Never let one declaration take the whole program down.
      internalError(el, td, e);
      r = { delta: { values: [], types: [], structures: [] }, values: [], things: [] };
    }
    const after = extendEnv(live, r.delta);
    const envBefore = live;
    el.endTopDec(td, r, {
      printEnv: after,
      afterFinalize: () => checkMatches(el, source, td, envBefore, syntaxError, { program, after }),
    });
    if (!el.failed) {
      // `CM.make "lib/queue.cm"` also binds what the library exports.
      const bound = afterCmMake(td.dec, after, api, libraries);
      env = env === live ? bound : extendWithNew(env, live, bound);
      live = bound;
    } else {
      failed.push(td);
      // Without a syntax error, the rest of the phrase sees the names.
      if (!syntaxError) {
        live = after;
        el.noteFailedBinders(r.delta.values);
      }
    }
    if (phraseEnds) live = env;
  });
  return { env, failed };
}

/** Names through which a program reaches integer or word types besides int and word. */
const WIDE_NUMBER_NAMES = new Set([
  'IntInf',
  'LargeInt',
  'Int32',
  'Int64',
  'Position',
  'Word8',
  'Word32',
  'Word64',
  'LargeWord',
  'toLarge',
  'toLargeX',
  'fromLarge',
  'toLargeInt',
  'toLargeIntX',
  'fromLargeInt',
  'toLargeWord',
  'toLargeWordX',
  'fromLargeWord',
]);

/**
 * Can the program reach IntInf.int, Word8.word, ...? Only then can an int
 * literal be anything but an int, so only then does it need SML/NJ's
 * overloaded literal type (which the derivation shows as a type variable
 * until something fixes it). Decided from the names the program mentions:
 * the names above, a Basis value or type whose type has such a number in it
 * (`Time.fromSeconds`, `Word8Vector.vector`), and a Basis structure named
 * whole (`open Time`) that has one.
 */
function reachesWideNumbers(source: string): boolean {
  const basis = initialEnv();
  return lex(source).tokens.some((t) => {
    if (t.kind !== 'ID') return false;
    if (WIDE_NUMBER_NAMES.has(t.name) || t.qualifiers.some((q) => WIDE_NUMBER_NAMES.has(q)))
      return true;
    let s: StructureEnv | undefined = basis;
    for (const q of t.qualifiers) s = s?.structures.get(q);
    if (!s) return false;
    const v = s.values.get(t.name);
    const ty = s.types.get(t.name);
    const sub = s.structures.get(t.name);
    return (
      (v !== undefined && hasWideNumber(v.scheme.body)) ||
      (ty !== undefined && hasWideNumber(ty.body)) ||
      (sub !== undefined && structureHasWideNumber(sub))
    );
  });
}

const WIDE_STAMPS = new Set(Object.values(NUMERIC_TYCONS).map((c) => c.stamp));

function hasWideNumber(t: Type): boolean {
  switch (t.tag) {
    case 'var':
    case 'rigid':
      return false;
    case 'con':
      return WIDE_STAMPS.has(t.con.stamp) || t.args.some(hasWideNumber);
    case 'arrow':
      return hasWideNumber(t.from) || hasWideNumber(t.to);
    case 'record':
      return t.fields.some((f) => hasWideNumber(f.type));
  }
}

const wideStructures = new WeakMap<StructureEnv, boolean>();

function structureHasWideNumber(s: StructureEnv): boolean {
  let wide = wideStructures.get(s);
  if (wide === undefined) {
    wide =
      [...s.values.values()].some((v) => hasWideNumber(v.scheme.body)) ||
      [...s.types.values()].some((b) => hasWideNumber(b.body)) ||
      [...s.structures.values()].some(structureHasWideNumber);
    wideStructures.set(s, wide);
  }
  return wide;
}

/** Is there a `;` (outside comments) in source[from, to)? It ends an SML/NJ phrase. */
function hasSemicolon(source: string, from: number, to: number): boolean {
  let depth = 0;
  for (let i = from; i < to; i++) {
    if (source[i] === '(' && source[i + 1] === '*') {
      depth++;
      i++;
    } else if (depth > 0 && source[i] === '*' && source[i + 1] === ')') {
      depth--;
      i++;
    } else if (depth === 0 && source[i] === ';') return true;
  }
  return false;
}

/**
 * `env` extended with what `after` added to `before` (`after` extends
 * `before`, which extends `env` with the names of failed declarations).
 */
function extendWithNew(env: Env, before: Env, after: Env): Env {
  const added = <T>(a: ReadonlyMap<string, T>, b: ReadonlyMap<string, T>) =>
    [...a].filter(([k, v]) => b.get(k) !== v);
  return {
    ...extendEnv(env, {
      values: added(after.values, before.values),
      types: added(after.types, before.types),
      structures: added(after.structures, before.structures),
    }),
    signatures: new Map([...env.signatures, ...added(after.signatures, before.signatures)]),
    functors: new Map([...env.functors, ...added(after.functors, before.functors)]),
    fixity: after.fixity,
  };
}

/** Curried functions (FunBind nodes) in `td` that are used inside their own declaration. */
function curriedRecursive(td: TopDec): NodeId[] {
  const out: NodeId[] = [];
  forEachNode(td, (n) => {
    if (n.kind !== 'FunDec') return;
    const names = new Set(n.bindings.map((b) => b.name.name));
    const used = new Set<string>();
    for (const b of n.bindings)
      for (const c of b.clauses)
        forEachNode(c.body, (x) => {
          if (x.kind === 'VarExp' && x.name.qualifiers.length === 0 && names.has(x.name.name))
            used.add(x.name.name);
        });
    for (const b of n.bindings)
      if ((b.clauses[0]?.params.length ?? 0) > 1 && used.has(b.name.name)) out.push(b.id);
  });
  return out;
}

/** A top-level structure, signature or functor declaration, elaborated by modules/. */
function elaborateModuleDec(
  el: Elaborator,
  source: string,
  api: CoreApi & Supply,
  spans: ReadonlyMap<NodeId, Span>,
  td: TopDec,
  dec: TopModuleDec,
  env: Env,
  syntaxError: boolean,
  program: Program,
): Env {
  const diags = new Diagnostics();
  let res: TopModuleResult | null = null;
  try {
    res = elabTopModuleDec(dec, env, {
      core: api,
      supply: api,
      diags,
      spanOf: (id) => spans.get(id),
    });
  } catch (e) {
    internalError(el, td, e);
  }
  for (const d of diags.list) el.addDiagnostic(d);
  checkMatches(el, source, td, env, syntaxError, { program, after: res?.env ?? env });
  // The module lines (signature matches, functor arguments) follow the core
  // lines for the structure's body, so their "from" references shift.
  let offset: number | null = null;
  for (const l of res?.lines ?? []) {
    const index = el.trace.emit({
      fact: l.fact,
      rule: l.rule,
      from: l.from.map((n) => n + (offset ?? 0)),
      focus: l.focus,
      note: l.note,
    });
    if (index === null) break;
    offset ??= index - l.index;
  }
  el.endModuleDec(
    td,
    res?.bindings ?? [],
    res?.coreDelta ?? { values: new Map(), types: new Map(), structures: new Map() },
    res?.env,
  );
  return res && !el.failed ? res.env : env;
}

/**
 * The checks SML/NJ runs on a declaration that type checked: redundant
 * and nonexhaustive matches, the value restriction, polyEqual. A redundant
 * match is an error in SML/NJ, so it fails the declaration.
 */
function checkMatches(
  el: Elaborator,
  source: string,
  td: TopDec,
  env: Env,
  syntaxError: boolean,
  /** The whole program and the environment after `td` (aliases of =, datatypes). */
  more: { readonly program: Program | null; readonly after: Env },
): void {
  // SML/NJ checks matches only in declarations that type check, but warns
  // about the value restriction while it types one, errors or not. A real
  // constant in a pattern is a syntax error to SML/NJ: it types nothing.
  const realPattern = el.diagnostics.some(
    (d) =>
      d.smlnjMessage === REAL_PATTERN &&
      d.span.start >= td.span.start &&
      d.span.start < td.span.end,
  );
  if (syntaxError || realPattern) return;
  // After an error only the value restriction is checked: where inference fixed type variables
  // (dummies), or a val whose pattern can fail (val [a] = 1).
  if (el.failed && el.decDummies.size === 0 && !refutableVal(td)) return;
  try {
    const found = checkDeclaration(td, {
      source,
      nodeTypes: el.resolvedNodeTypes,
      env,
      dummies: el.decDummies,
      ...(more.program ? { program: more.program } : {}),
      after: more.after,
      failed: el.failed,
      isError: (v) => el.solver.isError(v),
    });
    const failed = el.failed;
    for (const d of found) if (!failed || d.code === 'VALUE_RESTRICTION') el.addDiagnostic(d);
  } catch {
    // A failure here must not hide the declaration's types.
  }
}

function internalError(el: Elaborator, td: TopDec, e: unknown): void {
  el.fillAbandonedConstraints(td.id, td.span);
  // Recursion deeper than the JavaScript stack: `1 + 1 + ... ` with hundreds of operands.
  if (e instanceof RangeError) {
    el.error(
      'OTHER',
      td.span,
      'this declaration is too long for TypeTrace to check',
      'It has too many operators or parts nested in one expression. Split it into smaller ' +
        'val declarations. This is a limit of TypeTrace, not a mistake in your code.',
      null,
    );
    return;
  }
  el.error(
    'OTHER',
    td.span,
    'the checker could not handle this declaration',
    `This is a bug in the checker, not in your code: ${(e as Error)?.message ?? String(e)}`,
    null,
  );
}

function explain(
  source: string,
  parsed: ParseResult,
  el: Elaborator,
  constraints: CheckResult['constraints'],
  nodeTypes: CheckResult['nodeTypes'],
  env: Env,
  traces: readonly DecTrace[],
  options: CheckOptions,
): Diagnostic[] {
  if (el.clashes.length === 0) return [];
  if (options.explain !== false && parsed.program) {
    try {
      const out = explainClashes({
        source,
        program: parsed.program,
        constraints,
        solverLog: el.solver.log,
        clashes: el.clashes,
        nodeTypes,
        env,
        traces,
      });
      if (out.length >= el.clashes.length) return out;
    } catch {
      // Fall through to plain diagnostics: a failure to explain must not hide the error.
    }
  }
  const byId = new Map(constraints.map((c) => [c.id, c]));
  const spans = parsed.program ? nodeSpans(parsed.program) : new Map<NodeId, Span>();
  return el.clashes.map((c) => plainDiagnostic(c, byId, spans));
}

/** A minimal diagnostic for a clash, used when explanation is off or failed. */
function plainDiagnostic(
  clash: RawClash,
  byId: ReadonlyMap<number, CheckResult['constraints'][number]>,
  spans: ReadonlyMap<NodeId, Span>,
): Diagnostic {
  const c = 'constraint' in clash ? byId.get(clash.constraint) : undefined;
  let span = c?.prov.span ?? { start: 0, end: 0 };
  let message = 'type error';
  switch (clash.kind) {
    case 'mismatch':
      message = `expected ${printType(clash.left)} but found ${printType(clash.right)}`;
      break;
    case 'circular':
      message = 'this would need an infinite type';
      break;
    case 'unresolved-flex-record':
      span = spans.get(clash.node) ?? span;
      message = 'the fields of this record are not known';
      break;
    default:
      break;
  }
  return {
    severity: 'error',
    phase: 'type',
    code: 'OTHER',
    span,
    message,
    detail: '',
    conflict: null,
    suspects: [],
    fixes: [],
    traceRef: null,
    smlnjMessage: null,
  };
}

/** A top-level val whose pattern is more than names in tuples and records: it can fail. */
function refutableVal(td: TopDec): boolean {
  if (td.dec.kind !== 'ValDec') return false;
  const simple = (p: Pat): boolean =>
    p.kind === 'VarPat' ||
    p.kind === 'WildPat' ||
    (p.kind === 'TuplePat' && p.elems.every(simple)) ||
    (p.kind === 'RecordPat' && p.fields.every((f) => simple(f.pat))) ||
    (p.kind === 'AnnotPat' && simple(p.pat));
  return td.dec.bindings.some((b) => !simple(b.pat));
}

/** What the elaborator says SML/NJ says about a real constant in a pattern. */
const REAL_PATTERN = 'real constant in pattern';

/** A real constant in a pattern is a syntax error to SML/NJ 110.99.3: say which. */
function smlnjSyntax(d: Diagnostic, program: Program | null): Diagnostic {
  if (d.smlnjMessage !== REAL_PATTERN || !program) return d;
  return { ...d, smlnjMessage: realPatternMessage(program, d.span) };
}

/** Point each clash line of the trace at the diagnostic that explains it. */
function linkClashLines(
  clashLines: readonly { line: TraceLine; clash: number }[],
  clashDiags: readonly Diagnostic[],
  all: readonly Diagnostic[],
): void {
  for (const { line, clash } of clashLines) {
    const d = clashDiags[clash];
    const idx = d ? all.indexOf(d) : -1;
    if (line.fact.kind === 'clash') (line.fact as { diagnostic: number }).diagnostic = idx;
  }
}
