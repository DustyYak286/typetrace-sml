/**
 * Greedy shrinking of generated programs on the IR: remove declarations,
 * replace an expression by one of its parts or by a literal, drop let
 * declarations. A candidate is kept only if it prints shorter and the caller's
 * predicate (usually "the engine still disagrees with SML/NJ the same way")
 * still holds, so shrinking always ends.
 */
import { printProgram, type Dec, type Expr, type Program } from './ir.js';

const LITERALS: readonly Expr[] = [
  { k: 'int', v: 0 },
  { k: 'bool', v: true },
  { k: 'string', v: '' },
  { k: 'list', elems: [] },
];

const isLiteral = (e: Expr) =>
  e.k === 'int' ||
  e.k === 'real' ||
  e.k === 'bool' ||
  e.k === 'string' ||
  (e.k === 'list' && e.elems.length === 0);

function children(e: Expr): Expr[] {
  switch (e.k) {
    case 'app':
      return [e.fn, e.arg];
    case 'binop':
      return [e.l, e.r];
    case 'if':
      return [e.c, e.t, e.e];
    case 'tuple':
    case 'list':
      return [...e.elems];
    case 'fn':
      return [e.body];
    case 'let':
      return [e.body];
    case 'case':
      return [e.scrut, ...e.rules.map(([, b]) => b)];
    case 'annot':
      return [e.e];
    default:
      return [];
  }
}

function* each<T>(xs: readonly T[], variants: (x: T) => Iterable<T>): Generator<T[]> {
  for (let i = 0; i < xs.length; i++)
    for (const y of variants(xs[i] as T)) yield xs.map((x, j) => (j === i ? y : x));
}

/** Expressions like e with one part made smaller, biggest cuts first. */
export function* exprVariants(e: Expr): Generator<Expr> {
  yield* children(e);
  if (!isLiteral(e)) yield* LITERALS;
  switch (e.k) {
    case 'app':
      for (const fn of exprVariants(e.fn)) yield { ...e, fn };
      for (const arg of exprVariants(e.arg)) yield { ...e, arg };
      return;
    case 'binop':
      for (const l of exprVariants(e.l)) yield { ...e, l };
      for (const r of exprVariants(e.r)) yield { ...e, r };
      return;
    case 'if':
      for (const c of exprVariants(e.c)) yield { ...e, c };
      for (const t of exprVariants(e.t)) yield { ...e, t };
      for (const x of exprVariants(e.e)) yield { ...e, e: x };
      return;
    case 'tuple':
    case 'list':
      for (const elems of each(e.elems, exprVariants)) yield { ...e, elems };
      if (e.k === 'list')
        for (let i = 0; i < e.elems.length; i++)
          yield { ...e, elems: e.elems.filter((_, j) => j !== i) };
      return;
    case 'fn':
      for (const body of exprVariants(e.body)) yield { ...e, body };
      return;
    case 'let':
      if (e.decs.length > 1)
        for (let i = 0; i < e.decs.length; i++)
          yield { ...e, decs: e.decs.filter((_, j) => j !== i) };
      for (const decs of each(e.decs, decVariants)) yield { ...e, decs };
      for (const body of exprVariants(e.body)) yield { ...e, body };
      return;
    case 'case':
      for (const scrut of exprVariants(e.scrut)) yield { ...e, scrut };
      for (const rules of each(e.rules, ([p, b]) =>
        [...exprVariants(b)].map((b2) => [p, b2] as const),
      ))
        yield { ...e, rules };
      return;
    case 'annot':
      for (const x of exprVariants(e.e)) yield { ...e, e: x };
      return;
    default:
      return;
  }
}

export function* decVariants(d: Dec): Generator<Dec> {
  if (d.k === 'val') {
    for (const e of exprVariants(d.e)) yield { ...d, e };
  } else {
    if (d.result) yield { ...d, result: null };
    for (const body of exprVariants(d.body)) yield { ...d, body };
  }
}

/** Programs like p with one thing removed or made smaller. */
export function* programVariants(p: Program): Generator<Program> {
  for (let i = 0; i < p.decs.length; i++) yield { ...p, decs: p.decs.filter((_, j) => j !== i) };
  for (const decs of each(p.decs, decVariants)) yield { ...p, decs };
}

export interface ShrinkResult {
  readonly program: Program;
  /** Predicate evaluations spent. */
  readonly tries: number;
}

/**
 * The smallest program reachable from p by greedy steps that keep `holds`
 * true, trying at most `budget` candidates.
 */
export function shrinkProgram(
  p: Program,
  holds: (candidate: Program) => boolean,
  budget = 300,
): ShrinkResult {
  let cur = p;
  let size = printProgram(p).length;
  let tries = 0;
  for (;;) {
    let improved = false;
    for (const c of programVariants(cur)) {
      const n = printProgram(c).length;
      if (c.decs.length === 0 || n >= size) continue;
      if (tries >= budget) return { program: cur, tries };
      tries++;
      if (holds(c)) {
        cur = c;
        size = n;
        improved = true;
        break;
      }
    }
    if (!improved) return { program: cur, tries };
  }
}
