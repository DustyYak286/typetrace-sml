/**
 * The "Type variables" table: every type variable of a derivation, what it
 * stands for, and what the derivation knows about it at a step. Worked out
 * from the trace lines alone (no extra data from the engine).
 */
import {
  printType,
  TypeNamer,
  type DecTrace,
  type Fact,
  type Scheme,
  type Type,
  type TyVarId,
} from '@typetrace/engine';
import { shorten } from './nodes';
import { applySubst, learnedUpTo, traceNamer } from './trace';

/** Plain text mixed with code, e.g. ["elements of ", { code: "map" }, "'s 2nd input"]. */
export type Phrase = readonly (string | { readonly code: string })[];

export type VarValue =
  /** Nothing has fixed it (yet). */
  | { readonly kind: 'unknown' }
  /** The derivation is over and the final type is polymorphic in it. */
  | { readonly kind: 'polymorphic' }
  /** A type variable written in the code ('a in `x : 'a`): nothing may narrow it. */
  | { readonly kind: 'written' }
  /** It was unified with another type variable. */
  | { readonly kind: 'same'; readonly as: string }
  | { readonly kind: 'type'; readonly text: string };

export interface TypeVarRow {
  readonly id: TyVarId;
  /** As the derivation prints it: 'a, ''b, ... */
  readonly name: string;
  /** Code whose type is exactly this variable (`x` for `x : 'a`), if any. */
  readonly subject: string | null;
  /** Where it sits in a bigger type: "map's 1st input", "in this use of ::". */
  readonly role: Phrase | null;
  /** The line where it first appears. */
  readonly introduced: number;
  readonly value: VarValue;
  /** The line that gave it a value, if one did. */
  readonly learnedAt: number | null;
  /** Latest line resolving this value, including through another variable. */
  readonly resolvedAt: number | null;
  /** Introduced or given a value by the current line. */
  readonly touched: boolean;
}

/** How SML/NJ prints the answer, and the new names it gives the polymorphic variables. */
export interface Renaming {
  readonly printed: string;
  readonly renames: readonly { readonly from: string; readonly to: string }[];
}

const CODE_MAX = 24;
const code = (text: string) => ({ code: shorten(text, CODE_MAX) });

export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
}

/** `map`'s input, or "the input of <phrase>" when the owner is not plain code. */
function possessive(owner: Phrase, what: string): Phrase {
  const only = owner.length === 1 ? owner[0] : undefined;
  return typeof only === 'object' ? [only, `'s ${what}`] : [`the ${what} of `, ...owner];
}

/** Type variables of a type, in order of first appearance. */
export function typeVars(t: Type, out: TyVarId[] = []): TyVarId[] {
  switch (t.tag) {
    case 'var':
      if (!out.includes(t.id)) out.push(t.id);
      break;
    case 'rigid':
      break;
    case 'con':
      t.args.forEach((a) => typeVars(a, out));
      break;
    case 'arrow':
      typeVars(t.from, out);
      typeVars(t.to, out);
      break;
    case 'record':
      // The "..." of a flexible record is not a type variable a student sees.
      t.fields.forEach((f) => typeVars(f.type, out));
      break;
  }
  return out;
}

function factTypes(fact: Fact): Type[] {
  switch (fact.kind) {
    case 'has-type':
      return [fact.type];
    case 'has-scheme':
      return [fact.scheme.body];
    case 'equal':
    case 'clash':
      return [fact.left, fact.right];
    default:
      return [];
  }
}

/** Type variables written in the code ('a in `x : 'a`), in order of first appearance. */
function writtenVars(t: Type, out: Map<TyVarId, string>): void {
  switch (t.tag) {
    case 'rigid':
      if (!out.has(t.id)) out.set(t.id, t.name);
      break;
    case 'con':
      t.args.forEach((a) => writtenVars(a, out));
      break;
    case 'arrow':
      writtenVars(t.from, out);
      writtenVars(t.to, out);
      break;
    case 'record':
      t.fields.forEach((f) => writtenVars(f.type, out));
      break;
    case 'var':
      break;
  }
}

interface Draft {
  id: TyVarId;
  name: string;
  eq: boolean;
  subject: string | null;
  role: Phrase | null;
  /** 2 for roles tied to the declaration's own inputs and result, 1 for the rest. */
  rank: number;
  introduced: number;
  learnedAt: number | null;
  resolvedAt: number | null;
  /** Written in the code rather than made up by the derivation. */
  written: boolean;
}

export function typeVarRows(trace: DecTrace, step: number): TypeVarRow[] {
  const drafts = new Map<TyVarId, Draft>();
  const namer = traceNamer(trace);
  // Generalizing turns a written 'a into a fresh variable, still named 'a: same row.
  const sameAsWritten = new Map<TyVarId, TyVarId>();

  const describe = (id: TyVarId, role: Phrase, rank: number) => {
    const d = drafts.get(id);
    if (d && (d.role === null || rank > d.rank)) {
      d.role = role;
      d.rank = rank;
    }
  };
  // Roles for the variables directly inside `ty`, given what `owner` is.
  const roles = (ty: Type, owner: Phrase, rank: number) => {
    if (ty.tag === 'arrow') {
      const inputs: Type[] = [];
      let t: Type = ty;
      while (t.tag === 'arrow') {
        inputs.push(t.from);
        t = t.to;
      }
      inputs.forEach((a, i) => {
        const what = inputs.length === 1 ? 'input' : `${ordinal(i + 1)} input`;
        if (a.tag === 'var') describe(a.id, possessive(owner, what), rank);
      });
      if (t.tag === 'var') describe(t.id, possessive(owner, 'result'), rank);
    } else if (ty.tag === 'record') {
      const tuple = ty.fields.every((f, i) => f.label === String(i + 1));
      ty.fields.forEach((f, i) => {
        if (f.type.tag !== 'var') return;
        const what = tuple ? `${ordinal(i + 1)} component of ` : `field ${f.label} of `;
        describe(f.type.id, [what, ...owner], rank);
      });
    } else if (ty.tag === 'con' && ty.con.name === 'list' && ty.args[0]?.tag === 'var') {
      describe(ty.args[0].id, ['elements of ', ...owner], rank);
    }
  };

  for (const line of trace.lines) {
    if (line.index > step) break;
    const fact = line.fact;
    for (const t of factTypes(fact)) {
      const written = new Map<TyVarId, string>();
      writtenVars(t, written);
      for (const [id, raw] of written) {
        // Two different 'a in one derivation: the inner one is shown as 'a2.
        const name = namer.written(id, raw);
        if (drafts.has(id)) continue;
        drafts.set(id, {
          id,
          name,
          eq: name.startsWith("''"),
          subject: null,
          role: ['written in the code'],
          rank: 3,
          introduced: line.index,
          learnedAt: null,
          resolvedAt: null,
          written: true,
        });
      }
      for (const id of typeVars(t)) {
        if (drafts.has(id) || sameAsWritten.has(id)) continue;
        const equality = new Map<TyVarId, boolean>();
        collectEq(t, equality);
        const eq = equality.get(id) ?? false;
        const name = namer.name(id, eq);
        const w = [...drafts.values()].find((d) => d.written && d.name === name);
        if (w) {
          sameAsWritten.set(id, w.id);
          continue;
        }
        drafts.set(id, {
          id,
          name,
          eq,
          subject: null,
          role: null,
          rank: 0,
          introduced: line.index,
          learnedAt: null,
          resolvedAt: null,
          written: false,
        });
      }
    }
    if (fact.kind === 'has-type') {
      const t = fact.type;
      const fresh = typeVars(t).filter((id) => drafts.get(id)?.introduced === line.index);
      if (t.tag === 'var' || t.tag === 'rigid') {
        const d = drafts.get(t.id);
        if (d && d.subject === null) d.subject = fact.subject.text;
      } else if (
        line.rule !== 'start-general' &&
        line.from.length === 0 &&
        t.tag === 'arrow' &&
        fresh.length > 0
      ) {
        for (const id of fresh) describe(id, ['in this use of ', code(fact.subject.text)], 1);
      } else {
        roles(t, [code(fact.subject.text)], line.rule === 'start-general' ? 2 : 1);
      }
    } else if (fact.kind === 'equal' && fact.left.tag === 'var') {
      const d = drafts.get(fact.left.id);
      if (d && (d.subject !== null || d.role !== null)) {
        const owner = d.subject !== null ? [code(d.subject)] : (d.role as Phrase);
        roles(fact.right, owner, d.subject !== null || d.rank >= 2 ? 2 : 1);
      }
    }
  }

  const subst = new Map<TyVarId, Type>();
  for (const { binding, line } of learnedUpTo(trace, step)) {
    // A later equation may resolve a variable through several earlier equations.
    const affected = [...drafts.values()].filter((d) =>
      typeVars(applySubst({ tag: 'var', id: d.id, eq: d.eq, overload: null }, subst)).includes(
        binding.var,
      ),
    );
    subst.set(binding.var, binding.to);
    for (const d of affected) d.resolvedAt = line;
    const direct = drafts.get(binding.var);
    if (direct) direct.learnedAt = line;
  }

  // Polymorphic: only what the final schemes really quantify (not, say, a value-restricted one).
  const quantified = new Set<TyVarId>(
    step >= trace.lines.length ? finalSchemes(trace).flatMap((s) => s.quantified) : [],
  );

  return [...drafts.values()].map((d): TypeVarRow => {
    const now = applySubst({ tag: 'var', id: d.id, eq: d.eq, overload: null }, subst);
    let value: VarValue;
    if (d.written) {
      const generalized = [...sameAsWritten].some(([v, w]) => w === d.id && quantified.has(v));
      value = generalized ? { kind: 'polymorphic' } : { kind: 'written' };
    } else if (now.tag === 'var' && now.id === d.id) {
      value = quantified.has(d.id) ? { kind: 'polymorphic' } : { kind: 'unknown' };
    } else if (now.tag === 'var') {
      value = { kind: 'same', as: namer.name(now.id, now.eq) };
    } else {
      value = { kind: 'type', text: printType(now, { namer }) };
    }
    return {
      id: d.id,
      name: d.name,
      subject: d.subject === null ? null : shorten(d.subject, CODE_MAX),
      role: d.role,
      introduced: d.introduced,
      value,
      learnedAt: d.learnedAt,
      resolvedAt: d.resolvedAt,
      touched: d.introduced === step || d.resolvedAt === step,
    };
  });
}

/**
 * The declaration's results: the has-scheme lines it ends on (one per name
 * of `fun f ... and g ...` or `val a = ... and b = ...`).
 */
export function finalSchemes(trace: DecTrace): Scheme[] {
  const out: Scheme[] = [];
  for (let i = trace.lines.length - 1; i >= 0; i--) {
    const fact = trace.lines[i]?.fact;
    if (fact?.kind !== 'has-scheme') break;
    out.push(fact.scheme);
  }
  return out;
}

/**
 * The derivation's last line names the answer's type variables as the
 * derivation did ('c list -> int); SML/NJ renames them ('a list -> int).
 * Returns the renaming when the two printings agree apart from the names,
 * and null when there is nothing to rename or they cannot be matched up.
 */
export function replRenaming(trace: DecTrace, printed: string): Renaming | null {
  const last = trace.lines[trace.lines.length - 1];
  if (!last || last.fact.kind !== 'has-scheme') return null;
  const body = last.fact.scheme.body;
  const fresh = new TypeNamer();
  if (printType(body, { namer: fresh }) !== printed) return null;
  const ours = traceNamer(trace);
  const renames: { from: string; to: string }[] = [];
  const eqOf = new Map<TyVarId, boolean>();
  collectEq(body, eqOf);
  for (const id of typeVars(body)) {
    const eq = eqOf.get(id) ?? false;
    const from = ours.name(id, eq);
    const to = fresh.name(id, eq);
    if (from !== to) renames.push({ from, to });
  }
  return renames.length > 0 ? { printed, renames } : null;
}

function collectEq(t: Type, out: Map<TyVarId, boolean>): void {
  switch (t.tag) {
    case 'var':
      out.set(t.id, t.eq);
      break;
    case 'con':
      t.args.forEach((a) => collectEq(a, out));
      break;
    case 'arrow':
      collectEq(t.from, out);
      collectEq(t.to, out);
      break;
    case 'record':
      t.fields.forEach((f) => collectEq(f.type, out));
      break;
    case 'rigid':
      break;
  }
}
