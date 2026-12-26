/**
 * The solver's substitution, rebuilt from its log, so types recorded in
 * constraints (as generated) can be shown as they were at any point.
 */
import type { Binding, ConstraintId } from '../contracts/constraints.js';
import { record, type Type, type TyVarId } from '../contracts/types.js';

export class Subst {
  private readonly map = new Map<TyVarId, Binding>();

  constructor(log: readonly Binding[], keep: (b: Binding) => boolean = () => true) {
    for (const b of [...log].sort((x, y) => x.seq - y.seq)) {
      if (keep(b) && !this.map.has(b.var)) this.map.set(b.var, b);
    }
  }

  /** The bindings made while solving constraints up to and including `upTo`. */
  static until(log: readonly Binding[], upTo: ConstraintId): Subst {
    return new Subst(log, (b) => b.cause <= upTo);
  }

  binding(v: TyVarId): Binding | undefined {
    return this.map.get(v);
  }

  /** Apply the substitution everywhere (with a depth guard against cyclic logs). */
  apply(t: Type, depth = 0): Type {
    if (depth > 200) return t;
    switch (t.tag) {
      case 'var': {
        const b = this.map.get(t.id);
        return b ? this.apply(b.to, depth + 1) : t;
      }
      case 'rigid':
        return t;
      case 'con':
        return { ...t, args: t.args.map((a) => this.apply(a, depth + 1)) };
      case 'arrow':
        return {
          tag: 'arrow',
          from: this.apply(t.from, depth + 1),
          to: this.apply(t.to, depth + 1),
        };
      case 'record': {
        const fields = t.fields.map((f) => ({
          label: f.label,
          type: this.apply(f.type, depth + 1),
        }));
        if (t.rest === null) return { ...t, fields };
        // A flexible record's row variable may have been bound to a record with more fields.
        const b = this.map.get(t.rest);
        if (b && b.to.tag === 'record') {
          const more = this.apply(b.to, depth + 1) as typeof t;
          const labels = new Set(fields.map((f) => f.label));
          return record([...fields, ...more.fields.filter((f) => !labels.has(f.label))], more.rest);
        }
        return { ...t, fields };
      }
    }
  }
}

/**
 * Follow a path such as ["arrow.from", "tuple.2"] into a type. Segments are
 * matched loosely ("from"/"to" for arrows, a number or label for record
 * fields and constructor arguments) so small naming differences in the
 * solver's paths do not break explanations.
 */
export function typeAt(t: Type, path: readonly string[], subst?: Subst): Type | null {
  let cur: Type = subst ? subst.apply(t) : t;
  for (const seg of path) {
    const step = parseSegment(seg);
    if (step === null) return null;
    if (step.kind === 'from' || step.kind === 'to') {
      if (cur.tag !== 'arrow') return null;
      cur = step.kind === 'from' ? cur.from : cur.to;
    } else if (cur.tag === 'record') {
      const f = cur.fields.find((x) => x.label === step.label);
      if (!f) return null;
      cur = f.type;
    } else if (cur.tag === 'con') {
      const i = Number(step.label);
      const a = Number.isInteger(i) ? (cur.args[i] ?? cur.args[i - 1]) : undefined;
      if (!a) return null;
      cur = a;
    } else return null;
  }
  return cur;
}

export type Segment = { kind: 'from' } | { kind: 'to' } | { kind: 'field'; label: string };

export function parseSegment(seg: string): Segment | null {
  if (/(^|\.)(from|dom|domain|arg)$/.test(seg) && seg.includes('arrow')) return { kind: 'from' };
  if (/(^|\.)(to|ran|range|result)$/.test(seg) && seg.includes('arrow')) return { kind: 'to' };
  if (seg === 'from') return { kind: 'from' };
  if (seg === 'to') return { kind: 'to' };
  const m = /^(?:tuple|record|field|con|args?|list)?\.?(.+)$/.exec(seg);
  return m ? { kind: 'field', label: m[1] as string } : null;
}

/** All paths at which a variable occurs in a type (without applying any substitution). */
export function pathsOfVar(
  t: Type,
  v: TyVarId,
  prefix: string[] = [],
  out: string[][] = [],
): string[][] {
  switch (t.tag) {
    case 'var':
      if (t.id === v) out.push(prefix);
      return out;
    case 'rigid':
      return out;
    case 'con':
      t.args.forEach((a, i) => pathsOfVar(a, v, [...prefix, `con.${i}`], out));
      return out;
    case 'arrow':
      pathsOfVar(t.from, v, [...prefix, 'arrow.from'], out);
      pathsOfVar(t.to, v, [...prefix, 'arrow.to'], out);
      return out;
    case 'record':
      for (const f of t.fields) pathsOfVar(f.type, v, [...prefix, `tuple.${f.label}`], out);
      if (t.rest === v) out.push(prefix);
      return out;
  }
}
