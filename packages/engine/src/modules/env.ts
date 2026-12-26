/**
 * Building and searching static environments (contracts/env.ts).
 *
 * Structure environments are immutable Maps. SML/NJ prints a structure's
 * contents in definition order, mixing types and values, with a rebinding
 * moved to the end; the separate Maps cannot record that, so this module keeps
 * the order in a side table keyed by the environment object.
 */
import type { LongId } from '../contracts/ast.js';
import type {
  Env,
  FunctorBinding,
  SignatureBinding,
  StructureEnv,
  TypeBinding,
  ValueBinding,
} from '../contracts/env.js';

export type EnvItemKind = 'val' | 'type' | 'structure' | 'functor';

export interface EnvItem {
  readonly kind: EnvItemKind;
  readonly name: string;
}

const ORDER = new WeakMap<StructureEnv, readonly EnvItem[]>();

/** The items of a structure environment in definition order. */
export function envOrder(env: StructureEnv): readonly EnvItem[] {
  const known = ORDER.get(env);
  if (known) return known;
  // Built elsewhere (e.g. by the core elaborator): types, then values, then structures.
  return [
    ...[...env.types.keys()].map((name) => ({ kind: 'type' as const, name })),
    ...[...env.values.keys()].map((name) => ({ kind: 'val' as const, name })),
    ...[...env.structures.keys()].map((name) => ({ kind: 'structure' as const, name })),
    ...[...(env.functors?.keys() ?? [])].map((name) => ({ kind: 'functor' as const, name })),
  ];
}

/** Record the definition order of an environment built elsewhere (the Basis structures). */
export function setOrder(env: StructureEnv, items: readonly EnvItem[]): void {
  const known = items.filter((i) =>
    i.kind === 'val'
      ? env.values.has(i.name)
      : i.kind === 'type'
        ? env.types.has(i.name)
        : i.kind === 'structure'
          ? env.structures.has(i.name)
          : (env.functors?.has(i.name) ?? false),
  );
  // Anything the items do not list keeps its place after them.
  const listed = new Set(known.map((i) => `${i.kind}:${i.name}`));
  const rest = envOrder(env).filter((i) => !listed.has(`${i.kind}:${i.name}`));
  ORDER.set(env, [...known, ...rest]);
}

export function copyOrder(from: StructureEnv, to: StructureEnv): void {
  const o = ORDER.get(from);
  if (o) ORDER.set(to, o);
}

/** Accumulates a structure environment, remembering definition order. */
export class EnvBuilder {
  private readonly values = new Map<string, ValueBinding>();
  private readonly types = new Map<string, TypeBinding>();
  private readonly structures = new Map<string, StructureEnv>();
  private readonly functors = new Map<string, FunctorBinding>();
  private order: EnvItem[] = [];

  constructor(base?: StructureEnv) {
    if (base) this.addAll(base);
  }

  private touch(kind: EnvItemKind, name: string): void {
    this.order = this.order.filter((i) => !(i.kind === kind && i.name === name));
    this.order.push({ kind, name });
  }

  setValue(name: string, v: ValueBinding): this {
    this.values.delete(name);
    this.values.set(name, v);
    this.touch('val', name);
    return this;
  }

  setType(name: string, t: TypeBinding): this {
    this.types.delete(name);
    this.types.set(name, t);
    this.touch('type', name);
    return this;
  }

  setStructure(name: string, s: StructureEnv): this {
    this.structures.delete(name);
    this.structures.set(name, s);
    this.touch('structure', name);
    return this;
  }

  /** A functor declared inside a structure (SML/NJ). */
  setFunctor(name: string, f: FunctorBinding): this {
    this.functors.delete(name);
    this.functors.set(name, f);
    this.touch('functor', name);
    return this;
  }

  /** Add every binding of `env` (in its order), shadowing existing ones. */
  addAll(env: StructureEnv): this {
    for (const item of envOrder(env)) {
      if (item.kind === 'val') {
        const v = env.values.get(item.name);
        if (v) this.setValue(item.name, v);
      } else if (item.kind === 'type') {
        const t = env.types.get(item.name);
        if (t) this.setType(item.name, t);
      } else if (item.kind === 'structure') {
        const s = env.structures.get(item.name);
        if (s) this.setStructure(item.name, s);
      } else {
        const f = env.functors?.get(item.name);
        if (f) this.setFunctor(item.name, f);
      }
    }
    return this;
  }

  hasValue(name: string): boolean {
    return this.values.has(name);
  }
  hasType(name: string): boolean {
    return this.types.has(name);
  }
  hasStructure(name: string): boolean {
    return this.structures.has(name);
  }

  build(): StructureEnv {
    const env: StructureEnv = {
      values: new Map(this.values),
      types: new Map(this.types),
      structures: new Map(this.structures),
      ...(this.functors.size > 0 && { functors: new Map(this.functors) }),
    };
    ORDER.set(env, [...this.order]);
    return env;
  }
}

/** Rebuild a structure environment with every binding transformed (order kept). */
export function mapEnv(
  env: StructureEnv,
  f: {
    value?: (v: ValueBinding, name: string) => ValueBinding;
    type?: (t: TypeBinding, name: string) => TypeBinding;
    structure?: (s: StructureEnv, name: string) => StructureEnv;
    /** Functors declared inside the structure (SML/NJ); kept as they are without it. */
    functor?: (fn: FunctorBinding, name: string) => FunctorBinding;
  },
): StructureEnv {
  const functors = env.functors;
  const out: StructureEnv = {
    values: new Map([...env.values].map(([k, v]) => [k, f.value ? f.value(v, k) : v])),
    types: new Map([...env.types].map(([k, t]) => [k, f.type ? f.type(t, k) : t])),
    structures: new Map(
      [...env.structures].map(([k, s]) => [k, f.structure ? f.structure(s, k) : s]),
    ),
    ...(functors &&
      functors.size > 0 && {
        functors: f.functor
          ? new Map(
              [...functors].map(([k, fn]) => [
                k,
                (f.functor as NonNullable<typeof f.functor>)(fn, k),
              ]),
            )
          : functors,
      }),
  };
  copyOrder(env, out);
  return out;
}

// ---------------------------------------------------------------------------
// Scopes: where names are looked up
// ---------------------------------------------------------------------------

/**
 * A lookup scope: structure environments searched innermost first, then the
 * top-level environment (which also holds signatures and functors).
 */
export interface Scope {
  readonly layers: readonly StructureEnv[];
  readonly top: Env;
}

export const scopeOf = (top: Env, ...layers: StructureEnv[]): Scope => ({ layers, top });

/** A scope with one more (innermost) layer. */
export const pushLayer = (scope: Scope, layer: StructureEnv): Scope => ({
  layers: [layer, ...scope.layers],
  top: scope.top,
});

function firstOf<T>(scope: Scope, get: (e: StructureEnv) => T | undefined): T | undefined {
  for (const l of scope.layers) {
    const x = get(l);
    if (x !== undefined) return x;
  }
  return get(scope.top);
}

export const lookupValue = (scope: Scope, name: string): ValueBinding | undefined =>
  firstOf(scope, (e) => e.values.get(name));
export const lookupType = (scope: Scope, name: string): TypeBinding | undefined =>
  firstOf(scope, (e) => e.types.get(name));
export const lookupStructure = (scope: Scope, name: string): StructureEnv | undefined =>
  firstOf(scope, (e) => e.structures.get(name));
export const lookupSignature = (scope: Scope, name: string): SignatureBinding | undefined =>
  scope.top.signatures.get(name);
export const lookupFunctor = (scope: Scope, name: string): FunctorBinding | undefined =>
  scope.top.functors.get(name);

/** A functor by its long name: `F`, or `A.F` for one declared inside structure A (SML/NJ). */
export function lookupLongFunctor(
  scope: Scope,
  qualifiers: readonly string[],
  name: string,
): LongLookup<FunctorBinding> {
  if (qualifiers.length === 0) {
    const f = lookupFunctor(scope, name);
    return f ? { ok: true, value: f } : { ok: false, missing: name, structure: false, at: 0 };
  }
  const s = lookupStructurePath(scope, qualifiers);
  if (!s.ok) return s;
  const f = s.value.functors?.get(name);
  return f
    ? { ok: true, value: f }
    : { ok: false, missing: name, structure: false, at: qualifiers.length };
}

export type LongLookup<T> =
  | { readonly ok: true; readonly value: T }
  /** `missing` is the first name that is not bound; `structure` says whether it is a structure name. */
  | {
      readonly ok: false;
      readonly missing: string;
      readonly structure: boolean;
      readonly at: number;
    };

/** Follow a structure path (`A.B.C`) from a scope. */
export function lookupStructurePath(
  scope: Scope,
  path: readonly string[],
): LongLookup<StructureEnv> {
  const [first, ...rest] = path;
  if (first === undefined) return { ok: false, missing: '', structure: true, at: 0 };
  let s = lookupStructure(scope, first);
  if (!s) return { ok: false, missing: first, structure: true, at: 0 };
  for (let i = 0; i < rest.length; i++) {
    const name = rest[i] as string;
    const next: StructureEnv | undefined = s.structures.get(name);
    if (!next) return { ok: false, missing: name, structure: true, at: i + 1 };
    s = next;
  }
  return { ok: true, value: s };
}

function lookupLong<T>(
  scope: Scope,
  id: LongId,
  unqualified: (scope: Scope, name: string) => T | undefined,
  inStructure: (s: StructureEnv, name: string) => T | undefined,
): LongLookup<T> {
  if (id.qualifiers.length === 0) {
    const v = unqualified(scope, id.name);
    return v === undefined
      ? { ok: false, missing: id.name, structure: false, at: 0 }
      : { ok: true, value: v };
  }
  const s = lookupStructurePath(scope, id.qualifiers);
  if (!s.ok) return s;
  const v = inStructure(s.value, id.name);
  return v === undefined
    ? { ok: false, missing: id.name, structure: false, at: id.qualifiers.length }
    : { ok: true, value: v };
}

export const lookupLongType = (scope: Scope, id: LongId): LongLookup<TypeBinding> =>
  lookupLong(scope, id, lookupType, (s, n) => s.types.get(n));

export const lookupLongValue = (scope: Scope, id: LongId): LongLookup<ValueBinding> =>
  lookupLong(scope, id, lookupValue, (s, n) => s.values.get(n));

export const lookupLongStructure = (scope: Scope, id: LongId): LongLookup<StructureEnv> =>
  lookupStructurePath(scope, [...id.qualifiers, id.name]);

/** Find a type binding by a path inside one structure environment (no outer scope). */
export function typeAtPath(
  env: StructureEnv,
  path: readonly string[],
  name: string,
): TypeBinding | undefined {
  let s: StructureEnv | undefined = env;
  for (const p of path) s = s?.structures.get(p);
  return s?.types.get(name);
}

export function structureAtPath(
  env: StructureEnv,
  path: readonly string[],
): StructureEnv | undefined {
  let s: StructureEnv | undefined = env;
  for (const p of path) s = s?.structures.get(p);
  return s;
}
