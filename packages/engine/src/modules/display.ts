/**
 * Printing types with the names SML/NJ would use at a given point.
 *
 * SML/NJ prints a type constructor by the shortest suffix of its full path
 * that still means the same constructor in the current environment:
 *
 *   structure T = struct datatype d = A | B of int  val z = B 3 end
 *   val z1 = T.z      (* val z1 = B 3 : T.d *)
 *   open T
 *   val z2 = z        (* val z2 = B 3 : d *)
 *   datatype d = Q
 *   val z3 = T.z      (* val z3 = B 3 : T.d *)
 *
 * and a constructor no name reaches any more (a datatype declared in `local`
 * or shadowed) as `?.d`. Abbreviations (display aliases) are resolved the
 * same way. `displayType` rewrites a type's names accordingly; print the
 * result with printType / printScheme as usual.
 */
import type { LongId } from '../contracts/ast.js';
import type { Env, TypeBinding } from '../contracts/env.js';
import type { Scheme, TyCon, Type, TypeAlias } from '../contracts/types.js';
import { printType, TypeNamer, type PrintOptions } from '../types/print.js';
import { lookupLongType, scopeOf } from './env.js';
import {
  applyTypeFn,
  ERROR_STAMP,
  isSpecScheme,
  mapType,
  sameType,
  stripAlias,
  typeFnOf,
} from './semantics.js';

const fakeId = (path: readonly string[], name: string): LongId => ({
  kind: 'LongId',
  id: -1,
  span: { start: 0, end: 0 },
  qualifiers: path,
  name,
});

/** Suffixes of a long name, shortest first: d, T.d, A.T.d. */
function suffixes(path: readonly string[], name: string): [readonly string[], string][] {
  const out: [readonly string[], string][] = [];
  for (let k = path.length; k >= 0; k--) out.push([path.slice(k), name]);
  return out;
}

function resolve(env: Env, path: readonly string[], name: string): TypeBinding | undefined {
  const r = lookupLongType(scopeOf(env), fakeId(path, name));
  return r.ok ? r.value : undefined;
}

/** The path (qualifiers) to print for a type constructor, or ['?', ...] when unreachable. */
export function displayPath(env: Env, tc: TyCon): readonly string[] {
  // SML/NJ's error type prints as itself.
  if (tc.stamp === ERROR_STAMP) return tc.path;
  for (const [p, n] of suffixes(tc.path, tc.name)) {
    const b = resolve(env, p, n);
    if (b?.tycon?.stamp === tc.stamp) return p;
    // Opening a Basis structure installs its identity abbreviation, replacing
    // the pervasive binding. It still names exactly the same constructor.
    if (
      b?.body.tag === 'con' &&
      b.body.con.stamp === tc.stamp &&
      b.body.args.length === b.params.length &&
      b.body.args.every((a, i) => a.tag === 'var' && a.id === b.params[i])
    )
      return p;
  }
  // Already marked as unnamed (the value restriction's ?.X1).
  if (tc.path[0] === '?') return tc.path;
  return ['?', ...tc.path];
}

/**
 * The shortest suffix of an abbreviation's path that names the same type in
 * `env` (`area` after `open Shapes`), or null when none does. `shadowed`
 * rules out names that mean something else where the type is printed (a
 * signature's own `string` in CHAR, so `String.string` stays).
 */
export function displayAliasPath(
  env: Env,
  alias: TypeAlias,
  expanded: Type,
  shadowed?: (path: readonly string[], name: string) => boolean,
): readonly string[] | null {
  // Marked as unnamed: an abbreviation from a functor argument or application written in place.
  if (alias.path[0] === '?') return null;
  for (const [p, n] of suffixes(alias.path, alias.name)) {
    if (shadowed?.(p, n)) continue;
    const b = resolve(env, p, n);
    if (!b || b.params.length !== alias.args.length) continue;
    if (sameType(stripAlias(applyTypeFn(typeFnOf(b), alias.args)), stripAlias(expanded))) return p;
  }
  return null;
}

/**
 * How SML/NJ prints an abbreviation nothing names any more (declared in
 * `local`, shadowed, or from a structure without a name): `?.p`, `?.K.p`,
 * `?.t`. One that only renames a type constructor without arguments (`type
 * t = int`) prints as that constructor instead: `int`.
 */
export function unnamedAliasPath(alias: TypeAlias, expanded: Type): readonly string[] | null {
  const body = stripAlias(expanded);
  if (body.tag === 'con' && body.args.length === 0) return null;
  return alias.path[0] === '?' ? alias.path : ['?', ...alias.path];
}

/**
 * A type for a message or a trace line: an abbreviation from a structure
 * without a name (`?.t`, from a functor argument written in place) that
 * only renames a type is shown as that type (`int`), as SML/NJ shows it.
 */
export function readable(t: Type): Type {
  return mapType(t, (u) =>
    u.tag !== 'var' &&
    u.tag !== 'rigid' &&
    u.alias?.path[0] === '?' &&
    unnamedAliasPath(u.alias, u) === null
      ? stripAlias(u)
      : u,
  );
}

/** Rename the type constructors and aliases of a type to what SML/NJ prints in `env`. */
export function displayType(env: Env, t: Type): Type {
  const tyconCache = new Map<number, TyCon>();
  const renamed = (tc: TyCon): TyCon => {
    let r = tyconCache.get(tc.stamp);
    if (!r) {
      const path = displayPath(env, tc);
      r = sameStrings(path, tc.path) ? tc : { ...tc, path };
      tyconCache.set(tc.stamp, r);
    }
    return r;
  };
  return mapType(t, (u) => {
    let v = u;
    if (v.tag === 'con') {
      const c = renamed(v.con);
      if (c !== v.con) v = { ...v, con: c };
    }
    if (v.tag !== 'var' && v.tag !== 'rigid' && v.alias !== undefined) {
      const path = displayAliasPath(env, v.alias, v) ?? unnamedAliasPath(v.alias, v);
      if (path === null) v = stripAlias(v);
      else if (!sameStrings(path, v.alias.path)) v = { ...v, alias: { ...v.alias, path } };
    }
    return v;
  });
}

export function displayScheme(env: Env, s: Scheme): Scheme {
  return { quantified: s.quantified, body: displayType(env, s.body) };
}

/** printType with SML/NJ's names for the given environment. */
export function printTypeIn(env: Env, t: Type, opts: PrintOptions = {}): string {
  return printType(displayType(env, t), opts);
}

/** printScheme with SML/NJ's names for the given environment (what the REPL prints after `val x = ... :`). */
export function printSchemeIn(env: Env, s: Scheme, opts: Omit<PrintOptions, 'namer'> = {}): string {
  return printType(displayType(env, s.body), { ...opts, namer: schemeNamer(s) });
}

/**
 * The namer to print a scheme with: a `val` spec's variables are named in
 * SML/NJ's order for the spec ('a for the first, see smlnjTyVarOrder), any
 * other scheme's in the order they occur.
 */
export function schemeNamer(s: Scheme): TypeNamer {
  const namer = new TypeNamer();
  if (!isSpecScheme(s)) return namer;
  const eq = new Set<number>();
  mapType(s.body, (u) => {
    if (u.tag === 'var' && u.eq) eq.add(u.id);
    return u;
  });
  for (const id of s.quantified) namer.name(id, eq.has(id));
  return namer;
}

function sameStrings(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}
