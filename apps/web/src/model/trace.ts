/**
 * Display helpers for trace lines: the fact as text, its type variables, and
 * the substitution learned so far. Pure functions over the contract types.
 */
import {
  printType,
  TypeNamer,
  type Binding,
  type DecTrace,
  type Fact,
  type TraceLine,
  type Type,
  type TypeAlias,
  type TyVarId,
} from '@typetrace/engine';

/** A fact split into the code it is about and the type statement, for styling. */
export interface FactParts {
  /** Left-hand side: code (`x mod 2`) or a type (`'a`). */
  readonly left: string;
  readonly leftIsCode: boolean;
  /** ":", "=" or "≠". */
  readonly relation: ':' | '=' | '≠' | 'is';
  readonly right: string;
}

export function factParts(fact: Fact, namer: TypeNamer): FactParts {
  switch (fact.kind) {
    case 'name-error':
      return { left: fact.subject.text, leftIsCode: true, relation: 'is', right: 'not defined' };
    case 'has-type':
      return {
        left: fact.subject.text,
        leftIsCode: true,
        relation: ':',
        right: printType(fact.type, { namer }),
      };
    case 'has-scheme':
      return {
        left: fact.subject.text,
        leftIsCode: true,
        relation: ':',
        right: printType(fact.scheme.body, { namer }),
      };
    case 'equal':
      return {
        left: printType(fact.left, { namer }),
        leftIsCode: false,
        relation: '=',
        right: printType(fact.right, { namer }),
      };
    case 'clash':
      return {
        left: printType(fact.left, { namer }),
        leftIsCode: false,
        relation: '≠',
        right: printType(fact.right, { namer }),
      };
    default: {
      // A fact kind added to the contract after this was written: show what we can.
      const f = fact as { subject?: { text?: string } };
      return { left: f.subject?.text ?? '…', leftIsCode: true, relation: ':', right: '…' };
    }
  }
}

/** A piece of a printed type; type variables are marked so they can be coloured and matched. */
export interface TypePiece {
  readonly text: string;
  readonly tyvar: boolean;
}

/** Splits a printed type around its type variables: "'a -> int" gives 'a, " -> int". */
export function typePieces(printed: string): TypePiece[] {
  const out: TypePiece[] = [];
  let last = 0;
  for (const m of printed.matchAll(/''?[A-Za-z][A-Za-z0-9_']*/g)) {
    if (m.index > last) out.push({ text: printed.slice(last, m.index), tyvar: false });
    out.push({ text: m[0], tyvar: true });
    last = m.index + m[0].length;
  }
  if (last < printed.length) out.push({ text: printed.slice(last), tyvar: false });
  return out;
}

export function factText(fact: Fact, namer: TypeNamer): string {
  const p = factParts(fact, namer);
  return `${p.left} ${p.relation} ${p.right}`;
}

/** A namer seeded with the trace's own names, so 'a means the same thing on every line. */
export function traceNamer(trace: DecTrace): TypeNamer {
  return new TypeNamer(trace.varNames);
}

export interface LearnedBinding {
  readonly binding: Binding;
  /** The trace line that made it. */
  readonly line: number;
}

/** Substitution bindings made by lines 1..step, in order. */
export function learnedUpTo(trace: DecTrace, step: number): LearnedBinding[] {
  const out: LearnedBinding[] = [];
  for (const line of trace.lines) {
    if (line.index > step) break;
    for (const binding of line.bindings) out.push({ binding, line: line.index });
  }
  return out;
}

/**
 * Apply a substitution until nothing changes (bounded, in case of a cycle).
 * Display aliases are kept, with their arguments substituted too.
 */
export function applySubst(t: Type, subst: ReadonlyMap<TyVarId, Type>, depth = 0): Type {
  if (depth > 50) return t;
  const go = (u: Type) => applySubst(u, subst, depth + 1);
  switch (t.tag) {
    case 'var': {
      const to = subst.get(t.id);
      return to ? go(to) : t;
    }
    case 'rigid':
      return t;
    case 'con':
      return withAlias({ ...t, args: t.args.map(go) }, t.alias, go);
    case 'arrow':
      return withAlias({ ...t, from: go(t.from), to: go(t.to) }, t.alias, go);
    case 'record': {
      // `{a:int, ...}` whose "..." a step bound to more fields (`{b:bool}`):
      // the record gets them, and is closed if they close it.
      let fields = t.fields;
      let rest = t.rest;
      for (let guard = 0; rest !== null && guard < 50; guard++) {
        const more = subst.get(rest);
        if (more?.tag !== 'record') break;
        fields = [...fields, ...more.fields];
        rest = more.rest;
      }
      const sorted = [...fields].sort((a, b) => compareLabels(a.label, b.label));
      return withAlias(
        { ...t, fields: sorted.map((f) => ({ ...f, type: go(f.type) })), rest },
        t.alias,
        go,
      );
    }
  }
}

/** SML orders record labels: numbers by value, before names in alphabetical order. */
function compareLabels(a: string, b: string): number {
  const na = /^[0-9]+$/.test(a);
  const nb = /^[0-9]+$/.test(b);
  if (na && nb) return Number(a) - Number(b);
  if (na !== nb) return na ? -1 : 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

function withAlias<T extends Type & { alias?: TypeAlias }>(
  t: T,
  alias: TypeAlias | undefined,
  go: (u: Type) => Type,
): T {
  return alias ? { ...t, alias: { ...alias, args: alias.args.map(go) } } : t;
}

/** Lines referenced by `from`, that exist in the trace. */
export function validRefs(line: TraceLine, trace: DecTrace): number[] {
  const earlier = new Set(trace.lines.filter((l) => l.index < line.index).map((l) => l.index));
  return [...new Set(line.from)].filter((n) => earlier.has(n));
}
