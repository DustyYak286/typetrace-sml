/**
 * Environment operations: lookup of (long) identifiers and persistent
 * extension. Environments are the contract's immutable `Env` values.
 */
import type { LongId } from '../contracts/ast.js';
import type { Env, StructureEnv, TypeBinding, ValueBinding } from '../contracts/env.js';
import { ScopedMap } from './scoped-map.js';

export type Lookup<T> =
  | { readonly ok: true; readonly value: T }
  /** `failedAt` is the first structure name that was not found (null if the last name was). */
  | { readonly ok: false; readonly failedAt: string | null };

/** Walk the structure path of a long identifier. */
export function lookupStructurePath(
  env: StructureEnv,
  path: readonly string[],
): Lookup<StructureEnv> {
  let s: StructureEnv = env;
  for (const name of path) {
    const next = s.structures.get(name);
    if (!next) return { ok: false, failedAt: name };
    s = next;
  }
  return { ok: true, value: s };
}

function lookupIn<T>(
  env: StructureEnv,
  id: Pick<LongId, 'qualifiers' | 'name'>,
  pick: (s: StructureEnv) => ReadonlyMap<string, T>,
): Lookup<T> {
  const s = lookupStructurePath(env, id.qualifiers);
  if (!s.ok) return s;
  const v = pick(s.value).get(id.name);
  return v === undefined ? { ok: false, failedAt: null } : { ok: true, value: v };
}

export const lookupValue = (env: StructureEnv, id: Pick<LongId, 'qualifiers' | 'name'>) =>
  lookupIn<ValueBinding>(env, id, (s) => s.values);

export const lookupType = (env: StructureEnv, id: Pick<LongId, 'qualifiers' | 'name'>) =>
  lookupIn<TypeBinding>(env, id, (s) => s.types);

export const lookupStructure = (env: StructureEnv, id: Pick<LongId, 'qualifiers' | 'name'>) =>
  lookupIn<StructureEnv>(env, id, (s) => s.structures);

/** The part of an environment a declaration adds (later entries shadow earlier ones). */
export interface EnvDelta {
  readonly values: readonly (readonly [string, ValueBinding])[];
  readonly types: readonly (readonly [string, TypeBinding])[];
  readonly structures: readonly (readonly [string, StructureEnv])[];
}

export const emptyDelta: EnvDelta = { values: [], types: [], structures: [] };

export function concatDeltas(...ds: readonly EnvDelta[]): EnvDelta {
  return {
    values: ds.flatMap((d) => d.values),
    types: ds.flatMap((d) => d.types),
    structures: ds.flatMap((d) => d.structures),
  };
}

/** `env` extended with a delta. */
export function extendEnv<E extends StructureEnv>(env: E, d: EnvDelta): E {
  if (d.values.length === 0 && d.types.length === 0 && d.structures.length === 0) return env;
  return {
    ...env,
    values: ScopedMap.extend(env.values, d.values),
    types: ScopedMap.extend(env.types, d.types),
    structures: ScopedMap.extend(env.structures, d.structures),
  };
}

/** A delta as a standalone structure environment (e.g. the body of `struct ... end`). */
export function deltaToStructure(d: EnvDelta): StructureEnv {
  return {
    values: new Map(d.values),
    types: new Map(d.types),
    structures: new Map(d.structures),
  };
}

/** All bindings of a structure environment as a delta (for `open`). */
export function structureToDelta(s: StructureEnv): EnvDelta {
  return { values: [...s.values], types: [...s.types], structures: [...s.structures] };
}

export function withValues(env: Env, values: Iterable<readonly [string, ValueBinding]>): Env {
  return { ...env, values: ScopedMap.extend(env.values, values) };
}
