/**
 * Checks a derivation the way a teacher reads it: every type variable a line
 * mentions was introduced by an earlier line (or is introduced by this one,
 * for the lines whose job that is), and no line restates a fact already
 * written.
 */
import type { DecTrace, DerivationRule, TraceLine } from '../../src/contracts/trace.js';
import type { TopBinding } from '../../src/contracts/result.js';
import type { Type } from '../../src/contracts/types.js';
import { printType, TypeNamer } from '../../src/types/print.js';
import { TYCONS } from '../../src/types/builtins.js';
import { factText } from './helpers.js';

/** Lines whose job is to bring in fresh type variables. */
const INTRODUCES: ReadonlySet<DerivationRule> = new Set<DerivationRule>([
  'start-general',
  'known-types',
  'patterns',
  'literals',
  'instantiate',
  'annotation',
  'datatype',
  'type-abbreviation',
  'exception',
  'list-elements',
  'tuples',
  // `'c = ''e`: an equality variable takes the place of an ordinary one.
  'equality-type',
  // Modules: a spec's or structure's type is stated as it is.
  'signature-spec',
  'signature-type',
  'signature-match',
  'opaque',
  'functor-argument',
]);

/** Rules of lines whose left side is the name a declaration introduces. */
const DECLARES: ReadonlySet<DerivationRule> = new Set<DerivationRule>([
  'type-abbreviation',
  'signature-spec',
  'signature-type',
  'signature-match',
  'opaque',
  'functor-argument',
]);

/** Rules of lines that work out a type from the parts of an expression. */
const CHECKS: ReadonlySet<DerivationRule> = new Set<DerivationRule>([
  'known-types',
  'tuples',
  'list-elements',
  'clauses-agree',
  'if-branches',
  'case-arms',
]);

function names(t: Type, show: (t: Type) => string): string[] {
  return show(t).match(/''?[A-Za-z][A-Za-z0-9_']*/g) ?? [];
}

/** Problems with a derivation, as readable strings (empty when it reads well). */
export function derivationProblems(t: DecTrace): string[] {
  const namer = new TypeNamer(t.varNames);
  const show = (x: Type) => printType(x, { namer });
  const seen = new Set<string>();
  const stated = new Map<string, number>();
  const out: string[] = [];
  let previous: string | null = null;
  const where = (l: TraceLine) => `${t.title} (${l.index}) ${factText(t, l)}`;
  for (const l of t.lines) {
    const f = l.fact;
    const sides: Type[] =
      f.kind === 'has-type'
        ? [f.type]
        : f.kind === 'has-scheme'
          ? [f.scheme.body]
          : f.kind === 'name-error'
            ? []
            : [f.left, f.right];
    if (f.kind === 'equal' || f.kind === 'clash') {
      // The left side of an equation is a variable some earlier line showed
      // (not so for a declaration's own name: `'a p = 'a * 'a`).
      if (f.kind === 'equal' && !DECLARES.has(l.rule))
        for (const n of names(f.left, show))
          if (!seen.has(n)) out.push(`${where(l)}: ${n} appears from nowhere`);
      // A line may bring in a variable when its note says so (a _ in a tuple).
      if (!INTRODUCES.has(l.rule) && !l.note.includes('new type variable'))
        for (const n of names(f.right, show))
          if (!seen.has(n)) out.push(`${where(l)}: ${n} appears from nowhere`);
    } else if (
      f.kind === 'has-type' &&
      !INTRODUCES.has(l.rule) &&
      // A name whose declaration failed earlier in the phrase: its type comes from there.
      !l.note.includes('declaration failed')
    ) {
      for (const n of names(f.type, show))
        if (!seen.has(n)) out.push(`${where(l)}: ${n} appears from nowhere`);
    }
    for (const s of sides) for (const n of names(s, show)) seen.add(n);
    // The same fact about the same code (two different 1s may follow each
    // other), unless the second works it out on its own (a check).
    const text = `${f.kind === 'has-type' || f.kind === 'name-error' ? f.subject.node : ''}:${factText(t, l)}`;
    const own = CHECKS.has(l.rule) && !l.from.includes(l.index - 1);
    if (text === previous && !own) out.push(`${where(l)}: repeats the line before`);
    if (f.kind === 'has-type') {
      const key = `${f.subject.node}:${show(f.type)}`;
      const earlier = stated.get(key);
      // Working out an expression whose type was announced ("the body is the
      // result") and finding the same type is a check, not a repetition.
      const check = CHECKS.has(l.rule) && earlier !== undefined && !l.from.includes(earlier);
      if (earlier !== undefined && !check)
        out.push(`${where(l)}: states again what line ${earlier} stated`);
      if (earlier === undefined) stated.set(key, l.index);
    }
    previous = text;
  }
  return out;
}

/** Every reference exists earlier in this derivation. */
export function citationProblems(t: DecTrace): string[] {
  const seen = new Set<number>();
  const out: string[] = [];
  for (const l of t.lines) {
    for (const n of l.from)
      if (!seen.has(n) || n >= l.index)
        out.push(
          `${t.title} (${l.index}): cites ${n === l.index ? 'itself' : `missing or later line ${n}`}`,
        );
    seen.add(l.index);
  }
  return out;
}

/** Notes explain the mathematics; structured references supply the citations. */
export function noteProblems(t: DecTrace): string[] {
  return t.lines.flatMap((l) => {
    const out: string[] = [];
    if (/\b(fresh|unification|constraints?|instantiat\w*|solver)\b/i.test(l.note))
      out.push(`${t.title} (${l.index}): machinery in note: ${l.note}`);
    if (/\bfrom\s+\(\d+\)/i.test(l.note))
      out.push(`${t.title} (${l.index}): citation repeated in note: ${l.note}`);
    return out;
  });
}

export function ruleShapeProblems(t: DecTrace): string[] {
  return t.lines
    .filter((l) => l.rule === 'unify' && l.fact.kind === 'has-type')
    .map((l) => `${t.title} (${l.index}): a type assertion is labelled unify`);
}

/** Types mentioned by a fact, including their component types. */
function mentionedTypes(l: TraceLine): Type[] {
  const f = l.fact;
  const roots =
    f.kind === 'has-type'
      ? [f.type]
      : f.kind === 'has-scheme'
        ? [f.scheme.body]
        : f.kind === 'name-error'
          ? []
          : [f.left, f.right];
  const all: Type[] = [];
  const visit = (t: Type) => {
    all.push(t);
    if (t.tag === 'arrow') {
      visit(t.from);
      visit(t.to);
    } else if (t.tag === 'con') t.args.forEach(visit);
    else if (t.tag === 'record') t.fields.forEach((f) => visit(f.type));
  };
  roots.forEach(visit);
  return all;
}

/**
 * Necessary evidence, not a second type checker. A citation supplies its type
 * and every component, including either side of an equation. Tuples, records
 * and arrows may be built from those components; a named constructor must
 * also occur in the evidence (by stamp, never just its printed name). Thus
 * cited equations supply substitutions without requiring the substituted
 * compound to have been printed verbatim. Definitions and written types are
 * ordinary evidence, not permission to invent arbitrary types.
 *
 * Introduction rules supply only their new right-side variables. Defaults,
 * equality restrictions and declarations supply their right side by rule.
 * Boolean syntax supplies bool for its operand check, handlers supply exn, and sequencing supplies
 * unit. Record labels and invisible flexible-row ids describe syntax, not
 * additional type premises. These implicit premises have no earlier line to cite.
 *
 * Conversely, flag citations with no component used by either side or a cited
 * substitution chain, unless they name a focused subject (context). This is
 * deliberately a relevance check, not minimal set cover: halved needs BOTH
 * x facts even though a single int component would cover its right side.
 * It cannot distinguish two unrelated occurrences of the same ground type.
 */
export function equationEvidenceProblems(t: DecTrace): string[] {
  const namer = new TypeNamer(t.varNames);
  const show = (x: Type) => printType(x, { namer });
  const key = (x: Type): string => {
    switch (x.tag) {
      case 'var':
        return `v:${x.id}`;
      case 'rigid':
        return `r:${x.id}`;
      case 'con':
        return `c:${x.con.stamp}`;
      case 'arrow':
        return 'arrow';
      case 'record':
        return x.fields.length === 0 ? 'unit' : 'record';
    }
  };
  const atoms = (types: Type[]) =>
    new Set(
      types
        .filter(
          (x) =>
            x.tag !== 'arrow' && (x.tag !== 'record' || (x.fields.length === 0 && x.rest === null)),
        )
        .map(key),
    );
  const out: string[] = [];
  const byIndex = new Map(t.lines.map((l) => [l.index, l]));
  const components = new Map(t.lines.map((l) => [l.index, atoms(mentionedTypes(l))]));
  const seen = new Set<string>();
  for (const l of t.lines) {
    const here = components.get(l.index)!;
    if (l.fact.kind !== 'equal') {
      for (const k of here) seen.add(k);
      continue;
    }
    const refs = [...new Set(l.from)].flatMap((n) => {
      const r = byIndex.get(n);
      return r && n < l.index ? [r] : [];
    });
    const mentioned = new Set(refs.flatMap((r) => [...components.get(r.index)!]));
    const introduced =
      DECLARES.has(l.rule) ||
      ['overload-default', 'value-restriction', 'equality-type'].includes(l.rule);
    const fresh = l.rule === 'start-general' || l.note.includes('new type variable');

    const evidenced = (x: Type, right: boolean): boolean => {
      if (x.tag === 'arrow') return evidenced(x.from, right) && evidenced(x.to, right);
      if (x.tag === 'record')
        return x.fields.length === 0 && x.rest === null
          ? mentioned.has('unit') || /must (?:have type|be) unit/.test(l.note)
          : x.fields.every((f) => evidenced(f.type, right));
      if (x.tag === 'con')
        return (
          (mentioned.has(key(x)) ||
            (x.con.stamp === TYCONS.bool.stamp &&
              /^the operands of (andalso|orelse) are bools$/.test(l.note)) ||
            (x.con.stamp === TYCONS.exn.stamp &&
              ((l.rule === 'patterns' && l.note === 'handlers match exceptions') ||
                l.note === 'raise needs an exception'))) &&
          x.args.every((a) => evidenced(a, right))
        );
      return mentioned.has(key(x)) || (right && fresh && !seen.has(key(x)));
    };
    for (const [side, type] of [
      ['left', l.fact.left],
      ['right', l.fact.right],
    ] as const)
      if (
        !(introduced && side === 'right') &&
        !(DECLARES.has(l.rule) && side === 'left') &&
        !evidenced(type, side === 'right')
      )
        out.push(
          `${t.title} (${l.index}) ${factText(t, l)}: citations do not evidence ${side} side ${show(type)}`,
        );
    const used = new Set(here);
    // Follow cited equations connecting required components or subject context.
    // Shared ground types are intentionally conservative, as documented above.
    for (const r of refs)
      if (
        (r.fact.kind === 'has-type' || r.fact.kind === 'has-scheme') &&
        l.focus.includes(r.fact.subject.node)
      )
        for (const k of components.get(r.index)!) used.add(k);
    const usefulEquations = new Set<number>();
    let changed = true;
    while (changed) {
      changed = false;
      for (const r of refs) {
        if (r.fact.kind !== 'equal' || usefulEquations.has(r.index)) continue;
        const parts = components.get(r.index)!;
        if ([...parts].some((k) => used.has(k))) {
          usefulEquations.add(r.index);
          for (const k of parts) used.add(k);
          changed = true;
        }
      }
    }
    for (const r of refs) {
      const context =
        (r.fact.kind === 'has-type' || r.fact.kind === 'has-scheme') &&
        l.focus.includes(r.fact.subject.node);
      if (
        !context &&
        !usefulEquations.has(r.index) &&
        ![...components.get(r.index)!].some((k) => used.has(k))
      )
        out.push(`${t.title} (${l.index}) ${factText(t, l)}: citation (${r.index}) is unrelated`);
    }
    for (const k of here) seen.add(k);
  }
  return out;
}

/** Repeating the same source occurrence is useful only with new evidence or a new binding. */
export function redundancyProblems(t: DecTrace): string[] {
  const seen = new Map<string, TraceLine>();
  const out: string[] = [];
  for (const l of t.lines) {
    const f = l.fact;
    // A final scheme records generalization, even if its body is unchanged.
    if (f.kind === 'has-scheme' || f.kind === 'clash') continue;
    const key = `${f.kind}:${f.kind === 'has-type' || f.kind === 'name-error' ? f.subject.node : ''}:${factText(t, l)}`;
    const earlier = seen.get(key);
    if (
      earlier &&
      l.bindings.length === 0 &&
      l.from.every((n) => n === earlier.index || earlier.from.includes(n))
    )
      out.push(`${t.title} (${l.index}): repeats (${earlier.index}) without new evidence`);
    seen.set(key, l);
  }
  return out;
}

/** Successful value declarations end with each bound name's printed type. */
export function finalBindingProblems(t: DecTrace, bindings: readonly TopBinding[]): string[] {
  if (!/^(val|fun)\b/.test(t.title) || t.lines.some((l) => l.fact.kind === 'clash')) return [];
  const finals: TraceLine[] = [];
  for (let i = t.lines.length - 1; i >= 0 && t.lines[i]!.fact.kind === 'has-scheme'; i--)
    finals.push(t.lines[i]!);
  return bindings
    .filter((b) => b.dec === t.dec && b.kind === 'val')
    .flatMap((b) => {
      const last = finals.find(
        (l) => l.fact.kind === 'has-scheme' && l.fact.subject.text === b.name,
      );
      if (!last || last.fact.kind !== 'has-scheme')
        return [`${t.title}: no final type for ${b.name}`];
      const printed = printType(last.fact.scheme.body);
      return alphaType(printed) === alphaType(b.printed)
        ? []
        : [`${t.title} (${last.index}): final ${b.name} is ${printed}, binding is ${b.printed}`];
    });
}

/** Rename only variables, preserving equality marks, sharing and all type constructors. */
function alphaType(printed: string): string {
  const names = new Map<string, number>();
  return printed.replace(/(''?)?[A-Za-z][A-Za-z0-9_']*/g, (word, quotes: string | undefined) => {
    if (!quotes) return word;
    if (!names.has(word)) names.set(word, names.size);
    return `${quotes}${names.get(word)}`;
  });
}
