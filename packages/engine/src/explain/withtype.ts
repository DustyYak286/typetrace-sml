/** SML/NJ names a withtype constructor's expanded domain in the visible environment. */
import type { StructureEnv, TypeBinding } from '../contracts/env.js';
import { typeEquals, type Type } from '../contracts/types.js';
import type { ExplainContext } from './context.js';

export function withtypeDomain(
  ctx: ExplainContext,
  domain: Type,
  result: Type,
  origin?: number | null,
): Type {
  if (result.tag !== 'con') return domain;
  // The trace retains the constructor's declaration even for a local datatype
  // or a constructor subsequently shadowed in the final environment.
  let group: number | undefined;
  let aliases: readonly string[] = [];
  const findGroup = (id: number) => {
    const dec = [...ctx.ancestors(id)].find((n) => n.kind === 'DatatypeDec');
    if (dec?.kind === 'DatatypeDec' && dec.withtype.length > 0) {
      group = dec.id;
      aliases = dec.withtype.map((b) => b.name.name);
    }
  };
  if (origin != null) findGroup(origin);
  for (const trace of ctx.input.traces) {
    for (const line of trace.lines) {
      const f = line.fact;
      if (line.rule !== 'datatype' || f.kind !== 'has-scheme') continue;
      const body = f.scheme.body;
      const r = body.tag === 'arrow' ? body.to : body;
      if (r.tag !== 'con' || r.con.stamp !== result.con.stamp) continue;
      findGroup(f.subject.node);
    }
  }
  if (group === undefined) return domain;
  const candidates: { name: string; path: string[]; binding: TypeBinding }[] = [];
  const collect = (env: StructureEnv, path: string[]) => {
    for (const [name, binding] of env.types) {
      if (binding.origin === null || ctx.parent(binding.origin)?.id !== group) continue;
      candidates.push({ name, path, binding });
    }
    for (const [name, env0] of env.structures) collect(env0, [...path, name]);
  };
  collect(ctx.input.env, []);
  candidates.sort((a, b) => (b.binding.origin ?? 0) - (a.binding.origin ?? 0));
  const rename = (t: Type): Type => {
    if (t.tag === 'var' || t.tag === 'rigid') return t;
    const { alias, ...bare } = t;
    // Compare type functions with their parameters in declaration order. A
    // permutation or a different arity is not the same abbreviation, even
    // when this particular application happens to produce the same type.
    const args = alias?.args ?? (t.tag === 'con' ? t.args : []);
    for (const { name, path, binding } of alias || t.tag === 'con' ? candidates : []) {
      if (binding.params.length !== args.length) continue;
      const params = new Map(binding.params.map((id, i) => [id, args[i]!]));
      if (typeEquals(instantiate(binding.body, params), t))
        return { ...bare, alias: { name, path, args } };
    }
    if (alias && !aliases.includes(alias.name)) return t;
    switch (bare.tag) {
      case 'con':
        return { ...bare, args: bare.args.map(rename) };
      case 'arrow':
        return { ...bare, from: rename(bare.from), to: rename(bare.to) };
      case 'record':
        return { ...bare, fields: bare.fields.map((f) => ({ ...f, type: rename(f.type) })) };
    }
  };
  return rename(domain);
}

/** Semantic substitution for comparing abbreviation bodies, ignoring display aliases. */
function instantiate(t: Type, params: ReadonlyMap<number, Type>): Type {
  switch (t.tag) {
    case 'var':
      return params.get(t.id) ?? t;
    case 'rigid':
      return t;
    case 'con':
      return { ...t, args: t.args.map((a) => instantiate(a, params)) };
    case 'arrow':
      return { ...t, from: instantiate(t.from, params), to: instantiate(t.to, params) };
    case 'record':
      return { ...t, fields: t.fields.map((f) => ({ ...f, type: instantiate(f.type, params) })) };
  }
}
