/** Present name resolution separately from typing, without exposing recovery types. */
import type { AnyNode, Program } from '../contracts/ast.js';
import type { Constraint } from '../contracts/constraints.js';
import type { Diagnostic } from '../contracts/diagnostics.js';
import type { DecTrace, Fact, DerivationRule, TraceLine } from '../contracts/trace.js';
import { printType, TypeNamer } from '../types/print.js';
import type { Type } from '../contracts/types.js';
import { forEachNode } from '../ast/nodes.js';
import { isCoreDec, type Elaborator } from '../infer/elaborate.js';

/**
 * Rules whose lines may bring in a type variable (the same list as the
 * derivation checker, packages/engine/test/infer/trace-check.ts).
 */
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
  'equality-type',
  'signature-spec',
  'signature-type',
  'signature-match',
  'opaque',
  'functor-argument',
]);

/** The ids of the type variables a type mentions. */
function varIds(t: Type, out: number[] = []): number[] {
  if (t.tag === 'var') out.push(t.id);
  else if (t.tag === 'arrow') {
    varIds(t.from, out);
    varIds(t.to, out);
  } else if (t.tag === 'record') t.fields.forEach((f) => varIds(f.type, out));
  else if (t.tag === 'con') t.args.forEach((a) => varIds(a, out));
  return out;
}

/** The name pass visits list/record elements from the right, applications from the left. */
export function nameOrder(program: Program): Map<number, number> {
  const children = new Map<number, AnyNode[]>();
  forEachNode(program, (n, p) => {
    if (p) {
      let list = children.get(p.id);
      if (!list) children.set(p.id, (list = []));
      list.push(n);
    }
  });
  const order = new Map<number, number>();
  let rank = 0;
  const stack = [program as AnyNode];
  while (stack.length) {
    const n = stack.pop()!;
    order.set(n.span.start, rank++);
    let cs = [...(children.get(n.id) ?? [])].sort((a, b) => a.span.start - b.span.start);
    if (['TupleExp', 'ListExp', 'RecordExp', 'SeqExp'].includes(n.kind)) cs.reverse();
    if (n.kind === 'InfixAppExp') cs = [n.op, n.right, n.left];
    stack.push(...cs.reverse());
  }
  return order;
}

export function nameTraces(
  program: Program | null,
  source: string,
  el: Elaborator,
  traces: readonly DecTrace[],
  diagnostics: Diagnostic[],
  constraints: readonly Constraint[],
): { traces: DecTrace[]; constraints: Constraint[] } {
  if (!diagnostics.some((d) => d.code.startsWith('UNBOUND_')))
    return { traces: [...traces], constraints: [...constraints] };
  const nodes: AnyNode[] = [];
  if (program) forEachNode(program, (n) => nodes.push(n));
  const maps = new Map<number, Map<number, number>>();
  const containsError = (t: Type): boolean => {
    if (t.tag === 'var') {
      const p = el.solver.prune(t);
      return el.solver.isError(t.id) || (p !== t && containsError(p));
    }
    if (t.tag === 'arrow') return containsError(t.from) || containsError(t.to);
    if (t.tag === 'record') return t.fields.some((f) => containsError(f.type));
    if (t.tag === 'con')
      return el.solver.isErrorConstructor(t.con.stamp) || t.args.some(containsError);
    return false;
  };
  const types = (f: Fact): Type[] =>
    f.kind === 'has-type'
      ? [f.type]
      : f.kind === 'has-scheme'
        ? [f.scheme.body]
        : f.kind === 'name-error'
          ? []
          : [f.left, f.right];
  const result = traces.map((t) => {
    const dec = nodes.find((n) => n.id === t.dec);
    if (!dec || dec.kind !== 'TopDec' || !isCoreDec(dec.dec)) return t;
    const errors = diagnostics.flatMap((d, i) =>
      d.code.startsWith('UNBOUND_') &&
      (d.code !== 'UNBOUND_CONSTRUCTOR' || d.message.includes('is not a defined constructor')) &&
      dec.span.start <= d.span.start &&
      d.span.end <= dec.span.end
        ? [{ d, i }]
        : [],
    );
    if (!errors.length) return t;
    const lines: TraceLine[] = errors.map(({ d, i }, k) => {
      const node = nodes
        .filter((n) => n.span.start <= d.span.start && d.span.end <= n.span.end)
        .sort((a, b) => a.span.end - a.span.start - (b.span.end - b.span.start))[0];
      diagnostics[i] = { ...d, traceRef: { dec: t.dec, line: k + 1 } };
      return {
        index: k + 1,
        fact: {
          kind: 'name-error',
          subject: { node: node?.id ?? t.dec, text: source.slice(d.span.start, d.span.end) },
          diagnostic: i,
        },
        rule: 'name-resolution',
        from: [],
        focus: [node?.id ?? t.dec],
        note: `SML/NJ reports this before it checks types. Checking continues without learning a type from this name.${d.detail.match(/ A possible fix.*$/)?.[0] ?? ''}`,
        bindings: [],
        constraint: null,
      };
    });
    const map = new Map<number, number>();
    maps.set(t.dec, map);
    // Recovery variables accept anything. They are not ordinary type variables
    // and must never enter the derivation or the website's type variable table.
    // Type variables shown by the lines kept so far.
    const seen = new Set<number>();
    for (const l of t.lines) {
      // Failed declarations do not reach the final overloading/defaulting phase.
      if (l.rule === 'overload-default') continue;
      const ts = types(l.fact);
      const typed =
        l.fact.kind === 'has-type' || l.fact.kind === 'has-scheme' || l.fact.kind === 'equal';
      if (
        l.fact.kind === 'has-type' &&
        errors.some(({ d }) => {
          const n = nodes.find(
            (n) => n.id === (l.fact.kind === 'has-type' ? l.fact.subject.node : -1),
          );
          return n && n.span.start === d.span.start && n.span.end === d.span.end;
        })
      )
        continue;
      // A name inside the declaration bound to an unknown value (`let val buf =
      // missing 1`): its type is the placeholder, which never enters the
      // derivation or the Type variables table.
      if (
        l.fact.kind === 'has-type' &&
        l.index > 1 &&
        l.rule === 'start-general' &&
        l.fact.type.tag === 'var' &&
        containsError(l.fact.type)
      )
        continue;
      if (typed && l.index > 1) {
        // A line left without its premises goes too, as the derivation
        // checker requires: one that mentions a variable only dropped lines
        // introduced (missing 1 : 'b once buf : 'b went), and an equation
        // whose cited evidence was dropped. The declaration's start line (1)
        // and clash lines stay.
        const unseen = (u: Type) => varIds(u).some((v) => !seen.has(v));
        const orphan =
          l.fact.kind === 'equal'
            ? unseen(l.fact.left) || l.from.some((i) => !map.has(i) && i < l.index)
            : !INTRODUCES.has(l.rule) && ts.some(unseen);
        if (orphan) continue;
      }
      for (const u of ts) for (const v of varIds(u)) seen.add(v);
      map.set(l.index, lines.length + 1);
      lines.push({
        ...l,
        index: lines.length + 1,
        note:
          l.fact.kind === 'clash' && types(l.fact).some(containsError)
            ? `${l.note}. SML/NJ writes the unknown written type as [E].`
            : l.note,
        from: l.from.flatMap((i) => (map.has(i) ? [map.get(i)!] : [])),
      });
    }
    // Removed recovery placeholders must not leave gaps in the visible letters.
    const namer = new TypeNamer();
    const written = new Set<string>();
    const visit = (u: Type): void => {
      if (u.tag === 'rigid') written.add(u.name);
      else if (u.tag === 'arrow') {
        visit(u.from);
        visit(u.to);
      } else if (u.tag === 'record') u.fields.forEach((f) => visit(f.type));
      else if (u.tag === 'con') u.args.forEach(visit);
    };
    lines.forEach((l) => types(l.fact).forEach(visit));
    namer.reserve(written);
    for (const [id, name] of Object.entries(t.varNames))
      if (written.has(name)) namer.assign(Number(id), name);
    lines.forEach((l) => types(l.fact).forEach((type) => printType(type, { namer })));
    const varNames = namer.toRecord();
    const renamed = new Map(
      Object.entries(varNames).map(([id, name]) => [t.varNames[Number(id)]!, name]),
    );
    return {
      ...t,
      varNames,
      lines: lines.map((l) => ({
        ...l,
        note: l.note.replace(/''?[A-Za-z][A-Za-z0-9_']*/g, (name) => renamed.get(name) ?? name),
      })),
    };
  });
  diagnostics.forEach((d, i) => {
    if (!d.traceRef || d.code.startsWith('UNBOUND_')) return;
    const map = maps.get(d.traceRef.dec);
    if (map)
      diagnostics[i] = {
        ...d,
        traceRef: map.has(d.traceRef.line)
          ? { ...d.traceRef, line: map.get(d.traceRef.line)! }
          : null,
      };
  });
  return {
    traces: result,
    constraints: constraints.map((c) => {
      if (c.prov.traceLine === null) return c;
      const t = traces.find((t) => {
        const dec = nodes.find((n) => n.id === t.dec);
        return dec && dec.span.start <= c.prov.span.start && c.prov.span.end <= dec.span.end;
      });
      const map = t && maps.get(t.dec);
      return map ? { ...c, prov: { ...c.prov, traceLine: map.get(c.prov.traceLine) ?? null } } : c;
    }),
  };
}
