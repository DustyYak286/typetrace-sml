/**
 * Builds the initial environment (the SML Basis as SML/NJ's REPL starts with
 * it) from the signature text in basis.ts (top level) and structures.ts
 * (Basis structures, as SML/NJ prints their signatures).
 */
import type { Env, StructureEnv, TypeBinding, ValueBinding } from '../contracts/env.js';
import {
  arrow,
  con,
  record,
  tvar,
  unitType,
  type Scheme,
  type TyCon,
  type Type,
  type TyVarId,
} from '../contracts/types.js';
import { NUMERIC_TYCONS, TYCONS } from '../types/builtins.js';
import { parseTypeTerm, type TypeTerm } from '../types/term.js';
import { TOP_LEVEL, type BasisValue } from './basis.js';
import { STRUCTURE_ALIASES, STRUCTURE_SPECS } from './structures.js';
import { withBasisSignatures } from '../modules/basis-signatures.js';

/** Basis types a spec may name before their structure is built (they are top-level types). */
const RENAMED_TOP_TYPES: Readonly<Record<string, string>> = {
  Int: 'int',
  Word: 'word',
  Real: 'real',
  Char: 'char',
  String: 'string',
};

/**
 * Basis schemes quantify over negative ids so they can never be confused with
 * the variables of a program (which count up from 0).
 */
let nextGenericId = -1;
const genericId = (): TyVarId => nextGenericId--;

/** Abstract Basis stamps are negative and disjoint from user and signature stamps. */
let nextBasisStamp = -100_000;

/** Resolves a (possibly qualified) type constructor name applied to arguments. */
type TypeResolver = (path: readonly string[], name: string, args: readonly Type[]) => Type | null;

/** Constructor names of the built-in datatypes (for exhaustiveness and printing). */
export const BUILTIN_CONSTRUCTORS: Readonly<Record<string, readonly string[]>> = {
  bool: ['false', 'true'],
  list: ['::', 'nil'],
  option: ['NONE', 'SOME'],
  order: ['EQUAL', 'GREATER', 'LESS'],
  ref: ['ref'],
};

/** Internal implementation paths that SML/NJ exposes in inferred types. */
function representationPath(path: readonly string[], name: string): readonly string[] {
  if (path.join('.') === 'TextIO.StreamIO' && ['instream', 'outstream', 'out_pos'].includes(name))
    return ['?', 'TextIO'];
  if (path.join('.') === 'OS.IO' && ['poll_desc', 'poll_info', 'iodesc_kind'].includes(name))
    return ['?', 'OS_IO'];
  return path;
}

function datatypeBinding(c: TyCon, constructors: readonly string[]): TypeBinding {
  const params = Array.from({ length: c.arity }, () => genericId());
  return {
    params,
    body: con(
      c,
      params.map((p) => tvar(p)),
    ),
    tycon: c,
    constructors,
    origin: null,
  };
}

function topTypes(): Map<string, TypeBinding> {
  const types = new Map<string, TypeBinding>();
  for (const c of Object.values(TYCONS))
    types.set(c.name, datatypeBinding(c, BUILTIN_CONSTRUCTORS[c.name] ?? []));
  types.set('unit', { params: [], body: unitType, tycon: null, constructors: [], origin: null });
  return types;
}

function applyBinding(b: TypeBinding, args: readonly Type[]): Type | null {
  if (b.params.length !== args.length) return null;
  if (b.params.length === 0) return b.body;
  const sub = new Map(b.params.map((p, i) => [p, args[i] as Type]));
  const go = (t: Type): Type => {
    let out: Type;
    switch (t.tag) {
      case 'var':
        return sub.get(t.id) ?? t;
      case 'rigid':
        return t;
      case 'con':
        out = con(t.con, t.args.map(go));
        break;
      case 'arrow':
        out = arrow(go(t.from), go(t.to));
        break;
      case 'record':
        out = record(
          t.fields.map((f) => ({ label: f.label, type: go(f.type) })),
          t.rest,
        );
        break;
    }
    return t.alias ? { ...out, alias: { ...t.alias, args: t.alias.args.map(go) } } : out;
  };
  return go(b.body);
}

/** Turn a type written as text into a type over the given variables. */
function typeFromText(
  text: string,
  resolve: TypeResolver,
  vars: Map<string, TyVarId>,
  overload?: BasisValue['overload'],
): Type {
  const conv = (t: TypeTerm): Type => {
    switch (t.k) {
      case 'var': {
        let id = vars.get(t.name);
        if (id === undefined) {
          id = genericId();
          vars.set(t.name, id);
        }
        return tvar(id, t.name.startsWith("''"), overload && t.name === "'a" ? overload : null);
      }
      case 'con': {
        if (t.path.length === 0 && t.name === 'unit' && t.args.length === 0) return unitType;
        const args = t.args.map(conv);
        const r = resolve(t.path, t.name, args);
        if (!r) throw new Error(`basis: unknown type ${[...t.path, t.name].join('.')} in ${text}`);
        return r;
      }
      case 'arrow':
        return arrow(conv(t.from), conv(t.to));
      case 'tuple':
        return record(t.elems.map((e, i) => ({ label: String(i + 1), type: conv(e) })));
      case 'record':
        return record(t.fields.map((f) => ({ label: f.label, type: conv(f.type) })));
    }
  };
  return conv(parseTypeTerm(text));
}

/** A scheme from text; `overload` marks 'a as one type of an overloading class. */
function schemeFromText(
  text: string,
  resolve: TypeResolver,
  overload?: BasisValue['overload'],
): Scheme {
  const vars = new Map<string, TyVarId>();
  const body = typeFromText(text, resolve, vars, overload);
  return { quantified: [...vars.values()], body };
}

/** Does a constructor argument type admit equality (parameters assumed to)? */
function admits(t: Type, self: number): boolean {
  switch (t.tag) {
    case 'var':
    case 'rigid':
      return true;
    case 'arrow':
      return false;
    case 'record':
      return t.fields.every((f) => admits(f.type, self));
    case 'con':
      if (t.con.stamp === self) return t.args.every((a) => admits(a, self));
      if (t.con.equality === 'never') return false;
      if (t.con.equality === 'ifArgs') return t.args.every((a) => admits(a, self));
      return true;
  }
}

function paramsOf(text: string | undefined): string[] {
  if (!text) return [];
  return text
    .replace(/[()]/g, '')
    .split(',')
    .map((x) => x.trim())
    .filter((x) => x !== '');
}

/**
 * Build a structure from spec lines as SML/NJ prints them:
 * `val f : ty`, `type 'a t`, `eqtype t`, `type t = ty`, `datatype t = A | B of ty`,
 * `datatype t = ...` (abstract), `exception E of ty`, `structure M = Other`.
 */
function buildStructure(
  path: readonly string[],
  specs: readonly string[],
  topValues: ReadonlyMap<string, ValueBinding>,
  topTypeMap: ReadonlyMap<string, TypeBinding>,
  built: ReadonlyMap<string, StructureEnv>,
): StructureEnv {
  const types = new Map<string, TypeBinding>();
  const values = new Map<string, ValueBinding>();
  const structures = new Map<string, StructureEnv>();
  const resolve: TypeResolver = (p, name, args) => {
    let b: TypeBinding | undefined;
    if (p.length === 0) b = types.get(name) ?? topTypeMap.get(name);
    else if (p.length === 1 && p[0] === '?') {
      // A hidden integer or word type (?.intinf, ?.word8).
      const c = (NUMERIC_TYCONS as Record<string, TyCon>)[name];
      return c && args.length === 0 ? con(c) : null;
    } else {
      let s: StructureEnv | undefined = built.get(p[0] as string);
      for (const seg of p.slice(1)) s = s?.structures.get(seg);
      b = s?.types.get(name);
      if (!b && p.length === 1 && !built.has(p[0] as string))
        if (RENAMED_TOP_TYPES[p[0] as string] === name) b = topTypeMap.get(name);
    }
    return b ? applyBinding(b, args) : null;
  };
  for (const spec of specs) {
    let m: RegExpExecArray | null;
    if ((m = /^val (\S+) : (.*)$/.exec(spec))) {
      values.set(m[1] as string, {
        scheme: schemeFromText(m[2] as string, resolve),
        status: 'var',
        origin: null,
        siblings: null,
      });
    } else if ((m = /^(type|eqtype) (?:(\([^)]*\)|'\S+) )?(\S+)(?: = (.*))?$/.exec(spec))) {
      const params = paramsOf(m[2]);
      const name = m[3] as string;
      if (m[4] !== undefined) {
        const vars = new Map<string, TyVarId>();
        const ids = params.map((p) => {
          const id = genericId();
          vars.set(p, id);
          return id;
        });
        const body = typeFromText(m[4], resolve, vars);
        // SML/NJ prints an abbreviation by its name (StringCvt.reader,
        // TextIO.vector), except one that only renames a type (Int.int).
        const renames = m[4].trim() === (m[2] ? `${m[2]} ${name}` : name);
        const alias = { name, path, args: ids.map((id) => tvar(id)) };
        types.set(name, {
          params: ids,
          body: renames || body.tag === 'var' ? body : ({ ...body, alias } as Type),
          tycon: null,
          constructors: [],
          origin: null,
        });
      } else {
        const builtin = (TYCONS as Record<string, TyCon>)[name];
        const c: TyCon =
          builtin && builtin.arity === params.length && name !== 'array'
            ? builtin
            : {
                name,
                stamp: nextBasisStamp--,
                arity: params.length,
                path: representationPath(path, name),
                equality: m[1] === 'eqtype' ? (params.length === 0 ? 'always' : 'ifArgs') : 'never',
              };
        types.set(name, datatypeBinding(c, BUILTIN_CONSTRUCTORS[c.name] ?? []));
      }
    } else if ((m = /^datatype (?:(\([^)]*\)|'\S+) )?(\S+) = (.*)$/.exec(spec))) {
      const params = paramsOf(m[1]);
      const name = m[2] as string;
      const rhs = m[3] as string;
      const builtin = (TYCONS as Record<string, TyCon>)[name];
      if (builtin && builtin.arity === params.length && BUILTIN_CONSTRUCTORS[name]) {
        // A replication of a top-level datatype (List.list, Option.option, ...).
        types.set(name, topTypeMap.get(name) as TypeBinding);
        for (const c of BUILTIN_CONSTRUCTORS[name] ?? []) {
          const v = topValues.get(c);
          if (v) values.set(c, v);
        }
        continue;
      }
      const tc = {
        name,
        stamp: nextBasisStamp--,
        arity: params.length,
        path: representationPath(path, name),
        equality: (rhs === '...'
          ? ['Time.time', 'Date.date', 'OS.FileSys.file_id', 'OS.IO.iodesc_kind'].includes(
              [...path, name].join('.'),
            )
            ? 'always'
            : 'never'
          : 'ifArgs') as TyCon['equality'],
      };
      const cons = rhs === '...' ? [] : rhs.split(' | ').map((c) => c.trim());
      const names = cons.map((c) => (c.split(' of ')[0] as string).trim()).sort();
      const binding = datatypeBinding(tc, names);
      types.set(name, binding);
      const vars = new Map<string, TyVarId>(
        params.map((p, i) => [p, binding.params[i] as TyVarId]),
      );
      const result = binding.body;
      const argTypes: Type[] = [];
      for (const c of cons) {
        const [cname, arg] = c.split(' of ');
        const argT = arg ? typeFromText(arg, resolve, vars) : null;
        if (argT) argTypes.push(argT);
        values.set((cname as string).trim(), {
          scheme: { quantified: binding.params, body: argT ? arrow(argT, result) : result },
          status: 'con',
          origin: null,
          siblings: names,
        });
      }
      if (rhs !== '...')
        tc.equality = argTypes.every((a) => admits(a, tc.stamp))
          ? tc.arity === 0
            ? 'always'
            : 'ifArgs'
          : 'never';
    } else if ((m = /^exception (\S+)(?: of (.*))?$/.exec(spec))) {
      const top = topValues.get(m[1] as string);
      const scheme =
        top && top.status === 'exn'
          ? top.scheme
          : schemeFromText(m[2] ? `${m[2]} -> exn` : 'exn', resolve);
      values.set(m[1] as string, { scheme, status: 'exn', origin: null, siblings: null });
    } else if ((m = /^structure (\S+) = (\S+)$/.exec(spec))) {
      const [first, ...rest] = (m[2] as string).split('.');
      let s = built.get(first!);
      for (const seg of rest) s = s?.structures.get(seg);
      if (s) structures.set(m[1] as string, s);
    } else {
      throw new Error(`basis: cannot read spec "${spec}" in ${path.join('.')}`);
    }
  }
  return { values, types, structures };
}

function topValueBinding(v: BasisValue, types: ReadonlyMap<string, TypeBinding>): ValueBinding {
  const resolve: TypeResolver = (p, name, args) => {
    const b = p.length === 0 ? types.get(name) : undefined;
    return b ? applyBinding(b, args) : null;
  };
  let siblings: readonly string[] | null = null;
  if (v.status === 'con')
    for (const names of Object.values(BUILTIN_CONSTRUCTORS))
      if (names.includes(v.name)) siblings = names;
  return {
    scheme: schemeFromText(v.type, resolve, v.overload),
    status: v.status,
    origin: null,
    siblings,
  };
}

let cached: Env | null = null;

/** The environment every program starts in. Built once and shared (it is immutable). */
export function initialEnv(): Env {
  if (cached) return cached;
  const types = topTypes();
  const values = new Map<string, ValueBinding>();
  const fixity = new Map<string, { assoc: 'left' | 'right'; prec: number }>();
  for (const v of TOP_LEVEL) {
    values.set(v.name, topValueBinding(v, types));
    if (v.infix) fixity.set(v.name, v.infix);
  }
  // Structures in order (later ones may refer to earlier ones, e.g. Real.Math);
  // nested structures (Control.Print) are built inside their parents.
  const structures = new Map<string, StructureEnv>();
  for (const [name, specs] of Object.entries(STRUCTURE_SPECS)) {
    const path = name.split('.');
    const s = buildStructure(path, specs, values, types, structures);
    if (path.length === 1) {
      structures.set(name, s);
      continue;
    }
    let parentMap = structures;
    for (const seg of path.slice(0, -1)) {
      let p = parentMap.get(seg);
      if (!p) {
        p = { values: new Map(), types: new Map(), structures: new Map() };
        parentMap.set(seg, p);
      }
      parentMap = p.structures as Map<string, StructureEnv>;
    }
    parentMap.set(path[path.length - 1] as string, s);
  }
  for (const [alias, target] of Object.entries(STRUCTURE_ALIASES)) {
    const s = structures.get(target);
    if (s) structures.set(alias, s);
  }
  // The Basis signatures (INTEGER, LIST, ...), elaborated as signatures are.
  cached = withBasisSignatures({
    values,
    types,
    structures,
    signatures: new Map(),
    functors: new Map(),
    fixity,
  });
  return cached;
}
