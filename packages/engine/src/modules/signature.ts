/**
 * Signature elaboration: from `sig ... end` (SigExp) to a SignatureBinding.
 *
 * Representation (SML Definition, section 5): a signature is a structure
 * environment in which some type constructors are flexible. A flexible type
 * (`type 'a t`, `eqtype t`, a datatype spec) can be anything a matching
 * structure chooses; each use of the signature (an ascription, a functor
 * parameter) gets fresh copies of them.
 *
 * A definitional spec (`type t = int`, or `where type t = int`) also gets a
 * type constructor of its own, recorded with its definition in a side table:
 * inside the signature, later specs mention `t` (printed as `t`); when the
 * signature is used for a structure U, `t` becomes `int` displayed as `U.t`,
 * as SML/NJ does.
 */
import type { DatBind, Ident, LongId, SigExp, Spec, TypBind, TyVarExp } from '../contracts/ast.js';
import type {
  SignatureBinding,
  StructureEnv,
  TypeBinding,
  ValueBinding,
} from '../contracts/env.js';
import type { Span } from '../contracts/span.js';
import {
  arrow,
  freeVars,
  type Scheme,
  type TyCon,
  type Type,
  type TyVarId,
  type VarType,
} from '../contracts/types.js';
import { exnType } from '../types/builtins.js';
import type { Diagnostics, ModuleDiagnostic } from './diag.js';
import {
  EnvBuilder,
  envOrder,
  lookupLongStructure,
  lookupSignature,
  lookupStructurePath,
  mapEnv,
  pushLayer,
  structureAtPath,
  typeAtPath,
  type Scope,
} from './env.js';
import {
  admitsEquality,
  applyTypeFn,
  forEachTyCon,
  realiseEnv,
  realiseType,
  specScheme,
  tyconFn,
  typeFnAdmitsEquality,
  typeFnOf,
  withAlias,
  type Realisation,
  type TypeFn,
} from './semantics.js';
import type { Supply } from './supply.js';
import {
  elabTy,
  implicitTyVars,
  longIdText,
  smlnjTyVarOrder,
  strictTyVars,
  tyvarType,
} from './tyexp.js';

// ---------------------------------------------------------------------------
// Side information kept per signature
// ---------------------------------------------------------------------------

/** A definitional type spec: its constructor (used in the body) and what it stands for. */
export interface TypeDef {
  readonly tycon: TyCon;
  readonly fn: TypeFn;
  /**
   * Set when SML/NJ's `where S = T` defined it (as T's type of the same
   * name): S's path in the signature and T as written. Such a type is
   * printed as its spec (`type t`), keeps T's name through `:>`, and a
   * structure that does not match it fails with "structure def spec for S
   * not matched".
   */
  readonly strDef?: StrDef;
  /**
   * Set when the spec was a datatype (`datatype t = C` with `where type t =
   * int`): its binding keeps the constructors, and SML/NJ prints it as
   * `datatype t = datatype int`.
   */
  readonly datatype?: boolean;
  /**
   * For a `where type`: the path of the spec it was written on (`u`, `A.t`).
   * When that spec shares its type with others (`sharing type t = u`), they
   * stand for the same definition but SML/NJ prints them as written (`type
   * t`), not as `type t = int`.
   */
  readonly at?: readonly string[];
}

export interface StrDef {
  readonly path: readonly string[];
  readonly target: string;
}

/**
 * The stamps of `defs`, each after the definitions it mentions. A `where type`
 * adds its definition last, though earlier ones may use it
 * (`type 'a entry = key * 'a` with `where type key = K.t`).
 */
export function defsInOrder(defs: ReadonlyMap<number, TypeDef>): number[] {
  const out: number[] = [];
  const seen = new Set<number>();
  const visit = (stamp: number): void => {
    const def = defs.get(stamp);
    if (!def || seen.has(stamp)) return;
    seen.add(stamp);
    forEachTyCon(def.fn.body, (c) => visit(c.stamp));
    out.push(stamp);
  };
  for (const stamp of defs.keys()) visit(stamp);
  return out;
}

export interface SigInfo {
  /** Definitional types, in definition order (a definition may mention earlier ones). */
  readonly defs: ReadonlyMap<number, TypeDef>;
  /** Name to print for an ascription (`ORD`, or `ORD?` after `where type`), or null for `sig ... end`. */
  readonly printName: string | null;
  /** `sharing` constraints, for printing the signature. */
  readonly sharing: readonly {
    readonly path: readonly string[];
    readonly names: readonly string[];
    /** `sharing A = B` (structures) rather than `sharing type`. */
    readonly structures?: boolean;
  }[];
  /**
   * The `eqtype` specs, by path (`t`, `A.t`). SML/NJ prints each spec as
   * written: a `type t` shared with an eqtype still prints `type t`.
   */
  readonly eqtypeSpecs?: ReadonlySet<string>;
  /**
   * What the `where`s that made this signature define (type and structure
   * paths). SML/NJ checks a chain `S where ... where ...` as one, so a later
   * `where` of the same chain may not define them again.
   */
  readonly whereDefs?: {
    readonly types: readonly (readonly string[])[];
    readonly structures: readonly (readonly string[])[];
  };
  /**
   * Paths of specs that a `sharing` made one type but separate `where
   * type`s then defined (`where type t = int where type u = string`).
   * SML/NJ accepts such a signature; a structure matches it only if its
   * types at both paths are the same ("type sharing violation: t # u").
   */
  readonly sharingChecks?: readonly (readonly [readonly string[], readonly string[]])[];
  /**
   * Specs a functor parameter shows abstract though a `where type` on a type
   * they share defined them (see TypeDef.at), by path.
   */
  readonly printedAbstract?: ReadonlySet<string>;
}

const SIG_INFO = new WeakMap<SignatureBinding, SigInfo>();

const EMPTY_INFO: SigInfo = { defs: new Map(), printName: null, sharing: [] };

export function sigInfo(sig: SignatureBinding): SigInfo {
  return SIG_INFO.get(sig) ?? EMPTY_INFO;
}

export function makeSignature(
  body: StructureEnv,
  flexible: readonly number[],
  info: SigInfo,
  origin: number | null,
): SignatureBinding {
  const sig: SignatureBinding = { body, flexible, origin };
  SIG_INFO.set(sig, info);
  return sig;
}

/**
 * The same signature without node ids: one elaborated from another source
 * (a library, the Basis), whose ids mean nothing in the program checked.
 */
export function withoutOrigins(sig: SignatureBinding): SignatureBinding {
  const strip = (env: StructureEnv): StructureEnv =>
    mapEnv(env, {
      value: (v) => (v.origin === null ? v : { ...v, origin: null }),
      type: (t) => (t.origin === null ? t : { ...t, origin: null }),
      structure: strip,
    });
  return makeSignature(strip(sig.body), sig.flexible, sigInfo(sig), null);
}

/**
 * The same signature with `phi` applied to the types it mentions from
 * outside (a functor declared in a functor's body, whose signatures mention
 * the outer parameter's types, once the outer functor is applied). Its own
 * abstract types are not in `phi` and stay abstract.
 */
export function realiseSignature(
  sig: SignatureBinding,
  phi: Realisation,
  functor?: Parameters<typeof realiseEnv>[2],
): SignatureBinding {
  if (phi.size === 0) return sig;
  const info = sigInfo(sig);
  const defs = new Map(
    [...info.defs].map(([s, d]) => [
      s,
      { ...d, fn: { ...d.fn, body: realiseType(d.fn.body, phi) } },
    ]),
  );
  return makeSignature(
    realiseEnv(sig.body, phi, functor),
    sig.flexible,
    { ...info, defs },
    sig.origin,
  );
}

/** The same signature under another print name (a named signature `ORD`). */
export function renameSignature(sig: SignatureBinding, printName: string | null): SignatureBinding {
  return makeSignature(sig.body, sig.flexible, { ...sigInfo(sig), printName }, sig.origin);
}

/** Every flexible type constructor of a signature, with the name it is specified under. */
export function flexibleTyCons(sig: SignatureBinding): Map<number, TyCon> {
  const flex = new Set(sig.flexible);
  const out = new Map<number, TyCon>();
  const walk = (env: StructureEnv) => {
    for (const b of env.types.values()) {
      if (b.tycon && flex.has(b.tycon.stamp) && !out.has(b.tycon.stamp))
        out.set(b.tycon.stamp, b.tycon);
      forEachTyCon(b.body, (c) => {
        if (flex.has(c.stamp) && !out.has(c.stamp)) out.set(c.stamp, c);
      });
    }
    for (const v of env.values.values())
      forEachTyCon(v.scheme.body, (c) => {
        if (flex.has(c.stamp) && !out.has(c.stamp)) out.set(c.stamp, c);
      });
    for (const s of env.structures.values()) walk(s);
  };
  walk(sig.body);
  return out;
}

// ---------------------------------------------------------------------------
// Instantiation: fresh copies of the flexible types
// ---------------------------------------------------------------------------

export interface Instance {
  readonly body: StructureEnv;
  /** The fresh flexible constructors, by the stamp they replace. */
  readonly flexible: ReadonlyMap<number, TyCon>;
  /** Fresh definitional types (only when `keepDefs`). */
  readonly defs: ReadonlyMap<number, TypeDef>;
  /** The realisation that was applied to the signature's body. */
  readonly realisation: Realisation;
  /** Specs SML/NJ prints as written though they are defined (see SigInfo.printedAbstract). */
  readonly printedAbstract: ReadonlySet<string>;
}

/**
 * A fresh copy of a signature. Flexible type constructors get new stamps and
 * their paths are prefixed with `prefix` (so in a functor parameter `O : ORD`,
 * `t` becomes the abstract type `O.t`).
 *
 * Definitional types are expanded (displayed as `prefix.t`), unless
 * `keepDefs` is set, in which case they get fresh stamps and stay
 * definitional (used when the signature is part of another one: `include`,
 * structure specs).
 */
export function instantiate(
  sig: SignatureBinding,
  supply: Supply,
  prefix: readonly string[],
  keepDefs = false,
): Instance {
  const info = sigInfo(sig);
  const phi = new Map<number, TypeFn>();
  const flexible = new Map<number, TyCon>();
  for (const [stamp, tc] of flexibleTyCons(sig)) {
    const fresh: TyCon = { ...tc, stamp: supply.freshStamp(), path: [...prefix, ...tc.path] };
    flexible.set(stamp, fresh);
    phi.set(stamp, tyconFn(fresh, freshParams(tc.arity, supply)));
  }
  const defs = new Map<number, TypeDef>();
  for (const stamp of defsInOrder(info.defs)) {
    const def = info.defs.get(stamp) as TypeDef;
    const fn: TypeFn = { params: def.fn.params, body: realiseType(def.fn.body, phi) };
    if (keepDefs) {
      const tycon: TyCon = {
        ...def.tycon,
        stamp: supply.freshStamp(),
        path: [...prefix, ...def.tycon.path],
      };
      defs.set(tycon.stamp, {
        ...def,
        tycon,
        fn,
        ...(def.strDef && { strDef: { ...def.strDef, path: [...prefix, ...def.strDef.path] } }),
        ...(def.at && { at: [...prefix, ...def.at] }),
      });
      phi.set(stamp, tyconFn(tycon, freshParams(tycon.arity, supply)));
    } else {
      phi.set(stamp, {
        ...fn,
        display: { name: def.tycon.name, path: [...prefix, ...def.tycon.path] },
      });
    }
  }
  // Some definitional types are stored as their specs (see definitionView);
  // here they are their definitions, named as the instance's (`X.t`).
  const body = keepDefs
    ? realiseEnv(sig.body, phi)
    : realiseEnv(
        mapEnvTypes(constructorView(sig.body, info.defs, []), (t) => {
          const fn = t.tycon ? phi.get(t.tycon.stamp) : undefined;
          if (!fn || !t.tycon || !info.defs.has(t.tycon.stamp)) return t;
          const args = t.params.map((id): Type => ({ tag: 'var', id, eq: false, overload: null }));
          return { ...t, body: applyTypeFn(fn, args), tycon: null, constructors: [] };
        }),
        phi,
      );
  return {
    body: keepDefs ? constructorView(body, defs, prefix) : body,
    flexible,
    defs,
    realisation: phi,
    printedAbstract: keepDefs ? new Set() : sharedDefinitions(sig.body, info.defs),
  };
}

/**
 * The specs shown as their spec although a definition applies to them (a
 * `where type` on another spec they share with), by path.
 */
function sharedDefinitions(env: StructureEnv, defs: ReadonlyMap<number, TypeDef>): Set<string> {
  const out = new Set<string>();
  const walk = (e: StructureEnv, path: readonly string[]): void => {
    for (const [name, t] of e.types) {
      const def = t.tycon ? defs.get(t.tycon.stamp) : undefined;
      if (def?.at && !samePath(def.at, [...path, name])) out.add([...path, name].join('.'));
    }
    for (const [name, s] of e.structures) walk(s, [...path, name]);
  };
  walk(env, []);
  return out;
}

/** Rebuild an environment with every type binding (nested ones too) transformed. */
function mapEnvTypes(env: StructureEnv, f: (t: TypeBinding) => TypeBinding): StructureEnv {
  return mapEnv(env, { type: (t) => f(t), structure: (s) => mapEnvTypes(s, f) });
}

function freshParams(n: number, supply: Supply): TyVarId[] {
  return Array.from({ length: n }, () => supply.freshVar());
}

/**
 * The structure environment a signature describes when its flexible types
 * are taken as abstract types of a structure at `path`: a functor parameter
 * `O : ORD` is elaborated this way, giving `O.t`.
 */
export function abstractInstance(
  sig: SignatureBinding,
  supply: Supply,
  path: readonly string[],
): Instance {
  return instantiate(sig, supply, path, false);
}

// ---------------------------------------------------------------------------
// Elaboration
// ---------------------------------------------------------------------------

export interface SigContext {
  readonly supply: Supply;
  readonly diags: Diagnostics;
}

/** A signature under construction. */
class SigBuilder {
  env = new EnvBuilder();
  readonly flexible = new Set<number>();
  readonly defs = new Map<number, TypeDef>();
  readonly sharing: { path: string[]; names: string[]; structures?: boolean }[] = [];
  /** Spans of value/type/structure specs, for duplicate checks. */
  readonly seen = new Map<string, Span>();
  /** Equality status of flexible types fixed by `eqtype` (or sharing with one). */
  readonly eqtypes = new Set<number>();
  /** Paths of the `eqtype` specs, for printing. */
  readonly eqtypeSpecs = new Set<string>();

  /** Apply a realisation to everything built so far. */
  realise(phi: Realisation): void {
    if (phi.size === 0) return;
    this.env = new EnvBuilder(realiseEnv(this.env.build(), phi));
    for (const [stamp, def] of this.defs)
      this.defs.set(stamp, { ...def, fn: { ...def.fn, body: realiseType(def.fn.body, phi) } });
  }

  info(printName: string | null): SigInfo {
    return {
      defs: new Map(this.defs),
      printName,
      sharing: this.sharing.map((s) => ({ ...s })),
      eqtypeSpecs: new Set(this.eqtypeSpecs),
    };
  }
}

/**
 * Elaborate a signature expression in a scope. Errors are reported to
 * `ctx.diags`; the result is always a usable signature.
 */
export function elabSigExp(sig: SigExp, scope: Scope, ctx: SigContext): SignatureBinding {
  switch (sig.kind) {
    case 'VarSigExp': {
      const s = lookupSignature(scope, sig.name.name);
      if (!s) {
        ctx.diags.add({
          code: 'UNBOUND_TYPE',
          span: sig.name.span,
          message: `There is no signature named ${sig.name.name}`,
          detail: `${sig.name.name} is used as a signature, but no signature with that name is defined at this point.`,
          smlnj: `unbound signature: ${sig.name.name}`,
        });
        return makeSignature(new EnvBuilder().build(), [], EMPTY_INFO, sig.id);
      }
      return s;
    }
    case 'SigSigExp': {
      const b = new SigBuilder();
      for (const spec of sig.specs) elabSpec(spec, b, scope, ctx);
      return finish(b, null, sig.id);
    }
    case 'WhereSigExp':
      return elabWhere(sig, scope, ctx);
  }
}

/** Elaborate `functor F (specs)`'s opened parameter: a signature made of the specs. */
export function elabSpecs(
  specs: readonly Spec[],
  scope: Scope,
  ctx: SigContext,
  origin: number,
): SignatureBinding {
  const b = new SigBuilder();
  for (const spec of specs) elabSpec(spec, b, scope, ctx);
  return finish(b, null, origin);
}

function finish(b: SigBuilder, printName: string | null, origin: number): SignatureBinding {
  // Definitional types: the body's TypeBinding shows the definition.
  return makeSignature(
    definitionView(b.env.build(), b.defs),
    [...b.flexible],
    b.info(printName),
    origin,
  );
}

/**
 * Definitional types in a signature body are shown by their definition
 * (`type t = int`), which is how the body is stored and printed. Those a
 * `where S = T` defined, and datatype specs a `where type` defined, keep
 * their spec, as SML/NJ prints them (`type t`, `datatype t = datatype int`),
 * unless `all` is set.
 */
function definitionView(
  env: StructureEnv,
  defs: ReadonlyMap<number, TypeDef>,
  all = false,
  path: readonly string[] = [],
): StructureEnv {
  if (defs.size === 0) return env;
  return mapEnv(env, {
    type: (t, name) => {
      const def = t.tycon ? defs.get(t.tycon.stamp) : undefined;
      const asWritten =
        def !== undefined &&
        (def.strDef !== undefined ||
          def.datatype === true ||
          (def.at !== undefined && !samePath(def.at, [...path, name])));
      return def && (all || !asWritten)
        ? { ...t, params: def.fn.params, body: def.fn.body, tycon: null, constructors: [] }
        : t;
    },
    structure: (s, name) => definitionView(s, defs, all, [...path, name]),
  });
}

/**
 * While a signature is being elaborated, its definitional types look like
 * type constructors, so later specs mention them by name (`val x : t`, not
 * `val x : int`). Definitions are found by their path inside the body.
 */
function constructorView(
  env: StructureEnv,
  defs: ReadonlyMap<number, TypeDef>,
  prefix: readonly string[],
): StructureEnv {
  if (defs.size === 0) return env;
  const byPath = new Map<string, TyCon>();
  for (const d of defs.values()) {
    const at = d.at
      ? d.at.slice(prefix.length)
      : [...d.tycon.path.slice(prefix.length), d.tycon.name];
    byPath.set(at.join('.'), d.tycon);
  }
  const go = (e: StructureEnv, path: readonly string[]): StructureEnv =>
    mapEnv(e, {
      type: (t, name) => {
        const tc = t.tycon === null ? byPath.get([...path, name].join('.')) : undefined;
        if (!tc) return t;
        const body: Type = {
          tag: 'con',
          con: tc,
          args: t.params.map((id) => ({ tag: 'var', id, eq: false, overload: null })),
        };
        return { ...t, body, tycon: tc, constructors: [] };
      },
      structure: (s, name) => go(s, [...path, name]),
    });
  return go(env, []);
}

/**
 * The scope seen by a spec: the specs so far (with definitional types looking
 * like constructors, so later specs refer to them by name), then the
 * enclosing scope.
 */
function specScope(b: SigBuilder, scope: Scope): Scope {
  return pushLayer(scope, b.env.build());
}

function duplicate(b: SigBuilder, ctx: SigContext, kind: string, name: Ident): boolean {
  const key = `${kind}:${name.name}`;
  if (b.seen.has(key)) {
    const what =
      kind === 'val'
        ? 'variable or constructor'
        : kind === 'type'
          ? 'type constructor'
          : 'structure';
    ctx.diags.add({
      code: 'DUPLICATE_BINDING',
      span: name.span,
      message: `${name.name} is specified twice in this signature`,
      detail: `A signature can list each ${kind === 'val' ? 'value' : kind} name only once.`,
      smlnj: `duplicate specifications for ${what} ${name.name} in signature`,
    });
    return true;
  }
  b.seen.set(key, name.span);
  return false;
}

function elabSpec(spec: Spec, b: SigBuilder, scope: Scope, ctx: SigContext): void {
  const { supply, diags } = ctx;
  switch (spec.kind) {
    case 'ValSpec': {
      for (const item of spec.items) {
        const sc = specScope(b, scope);
        const tv = implicitTyVars();
        const ty = elabTy(item.ty, sc, tv, supply, diags);
        if (duplicate(b, ctx, 'val', item.name)) continue;
        // Numbered as SML/NJ does, which is how it names them when printing.
        const quantified = smlnjTyVarOrder(item.ty).flatMap((n) => {
          const v = tv.vars.get(n);
          return v ? [v.id] : [];
        });
        b.env.setValue(item.name.name, {
          scheme: specScheme(quantified, ty),
          status: 'var',
          origin: item.name.id,
          siblings: null,
        });
      }
      return;
    }
    case 'TypeSpec':
    case 'EqTypeSpec': {
      for (const item of spec.items) {
        uniqueTyVars(item.tyvars, spec.span, ctx);
        if (duplicate(b, ctx, 'type', item.name)) continue;
        const params = paramVars(item.tyvars, supply);
        const eq = spec.kind === 'EqTypeSpec';
        const def = 'def' in item ? item.def : null;
        if (def) {
          const body = elabTy(
            def,
            specScope(b, scope),
            strictTyVars(params, 'type specification'),
            supply,
            diags,
          );
          const fn: TypeFn = { params: params.map(([, v]) => v.id), body };
          addDefinitional(b, item.name, fn, supply);
        } else {
          const tycon: TyCon = {
            name: item.name.name,
            stamp: supply.freshStamp(),
            arity: params.length,
            path: [],
            equality: eq ? (params.length === 0 ? 'always' : 'ifArgs') : 'never',
          };
          b.flexible.add(tycon.stamp);
          if (eq) {
            b.eqtypes.add(tycon.stamp);
            b.eqtypeSpecs.add(item.name.name);
          }
          b.env.setType(item.name.name, abstractBinding(tycon, supply, item.name.id));
        }
      }
      return;
    }
    case 'DatatypeSpec':
      for (const d of spec.bindings) uniqueTyVars(d.tyvars, spec.span, ctx);
      repeatedTypeNames(spec.bindings, spec.span, ctx);
      for (const d of spec.bindings) {
        forbiddenConstructors(d, spec.span, ctx);
        repeatedConstructors(d, spec.span, ctx);
      }
      constructorsInTwoDatatypes(spec.bindings, spec.span, ctx);
      for (const w of spec.withtype ?? []) uniqueTyVars(w.tyvars, spec.span, ctx);
      elabDatatypeSpec(spec.bindings, b, scope, ctx, spec.withtype ?? []);
      return;
    case 'DatatypeReplSpec': {
      if (duplicate(b, ctx, 'type', spec.name)) return;
      const sc = specScope(b, scope);
      const found = lookupDatatype(sc, spec.from, ctx);
      if (!found) return;
      b.env.setType(spec.name.name, { ...found.type, origin: spec.name.id });
      // The constructors are specified too: a name may not be specified twice.
      for (const [name, v] of found.constructors)
        if (!duplicate(b, ctx, 'val', { ...spec.name, name })) b.env.setValue(name, v);
      return;
    }
    case 'ExceptionSpec': {
      for (const item of spec.items) {
        const sc = specScope(b, scope);
        let scheme: Scheme = { quantified: [], body: exnType };
        if (item.arg) {
          const tv = implicitTyVars();
          const arg = elabTy(item.arg, sc, tv, supply, diags);
          if (tv.vars.size > 0) {
            diags.add({
              code: 'OTHER',
              span: spec.span,
              message: `The exception ${item.name.name} cannot carry a type variable`,
              detail:
                "An exception must carry one fixed type, such as int or string; type variables like 'a are not allowed.",
              smlnj: `type variable in exception spec: ${item.name.name}`,
            });
          }
          scheme = { quantified: [], body: arrow(arg, exnType) };
        }
        if (duplicate(b, ctx, 'val', item.name)) continue;
        b.env.setValue(item.name.name, {
          scheme,
          status: 'exn',
          origin: item.name.id,
          siblings: null,
        });
      }
      return;
    }
    case 'StructureSpec': {
      for (const item of spec.items) {
        const inner = elabSigExp(item.sig, specScope(b, scope), ctx);
        if (duplicate(b, ctx, 'structure', item.name)) continue;
        const inst = instantiate(inner, supply, [item.name.name], true);
        for (const tc of inst.flexible.values()) {
          b.flexible.add(tc.stamp);
          if (tc.equality !== 'never') b.eqtypes.add(tc.stamp);
        }
        for (const [s, d] of inst.defs) b.defs.set(s, d);
        for (const p of eqtypeSpecsOf(inner)) b.eqtypeSpecs.add(`${item.name.name}.${p}`);
        b.env.setStructure(item.name.name, inst.body);
      }
      return;
    }
    case 'IncludeSpec': {
      for (const s of spec.sigs)
        includeSignature(elabSigExp(s, specScope(b, scope), ctx), s.span, b, ctx);
      return;
    }
    case 'SharingSpec':
      elabSharing(spec, b, scope, ctx);
      return;
  }
}

/**
 * `include SIG`: SIG's specs become the signature's. As in SML/NJ, a name
 * specified before may not be specified again, except an abstract type
 * (`type t`, `eqtype t`), which becomes one type with an abstract type or
 * datatype of the same name that SIG specifies.
 */
function includeSignature(
  inner: SignatureBinding,
  span: Span,
  b: SigBuilder,
  ctx: SigContext,
): void {
  const inst = instantiate(inner, ctx.supply, [], true);
  const included = new Set([...inst.flexible.values()].map((tc) => tc.stamp));
  const before = b.env.build();
  const added = new EnvBuilder();
  // Included types that are earlier ones, and earlier types that are included datatypes.
  const toEarlier = new Map<number, TypeFn>();
  const toIncluded = new Map<number, TypeFn>();
  const repeated = (name: string, smlnj: string): void =>
    ctx.diags.add({
      code: 'DUPLICATE_BINDING',
      span,
      message: `${name} is specified twice in this signature: before, and by this include`,
      detail:
        'A signature can list each name only once, also through include. Only an abstract type (type t or eqtype t) may be specified again; then the two are one type.',
      smlnj,
    });
  for (const item of envOrder(inst.body)) {
    const key = `${item.kind}:${item.name}`;
    if (item.kind === 'type') {
      const t = inst.body.types.get(item.name) as TypeBinding;
      if (!b.seen.has(key)) {
        b.seen.set(key, span);
        added.setType(item.name, t);
        continue;
      }
      const old = before.types.get(item.name)?.tycon;
      const abstract =
        old &&
        b.flexible.has(old.stamp) &&
        before.types.get(item.name)?.constructors.length === 0 &&
        !b.defs.has(old.stamp);
      if (abstract && t.tycon && included.has(t.tycon.stamp) && t.tycon.arity === old.arity) {
        const params = freshParams(old.arity, ctx.supply);
        if (t.constructors.length > 0) {
          toIncluded.set(old.stamp, tyconFn(t.tycon, params));
          added.setType(item.name, t);
        } else toEarlier.set(t.tycon.stamp, tyconFn(old, params));
        continue;
      }
      repeated(item.name, `duplicate specifications for type ${item.name} caused by include`);
    } else if (item.kind === 'val') {
      const v = inst.body.values.get(item.name) as ValueBinding;
      if (b.seen.has(key)) {
        repeated(
          item.name,
          `duplicate ${v.status === 'var' ? 'value' : 'constructor'} specifications for ${item.name} caused by include`,
        );
        continue;
      }
      b.seen.set(key, span);
      added.setValue(item.name, v);
    } else {
      if (b.seen.has(key)) {
        repeated(
          item.name,
          `duplicate specifications for structure ${item.name} caused by include`,
        );
        continue;
      }
      b.seen.set(key, span);
      added.setStructure(item.name, inst.body.structures.get(item.name) as StructureEnv);
    }
  }
  for (const tc of inst.flexible.values()) {
    if (toEarlier.has(tc.stamp)) continue;
    b.flexible.add(tc.stamp);
    if (tc.equality !== 'never') b.eqtypes.add(tc.stamp);
  }
  for (const stamp of toIncluded.keys()) {
    b.flexible.delete(stamp);
    b.eqtypes.delete(stamp);
  }
  for (const [st, d] of inst.defs) b.defs.set(st, d);
  const kept = added.build();
  for (const p of eqtypeSpecsOf(inner)) {
    const [top = '', ...rest] = p.split('.');
    if (rest.length === 0 ? kept.types.has(top) : kept.structures.has(top)) b.eqtypeSpecs.add(p);
  }
  b.realise(toIncluded);
  b.env.addAll(realiseEnv(kept, toEarlier));
  for (const sh of sigInfo(inner).sharing)
    b.sharing.push({ ...sh, path: [...sh.path], names: [...sh.names] });
}

/**
 * The `eqtype` specs of a signature, by path. A signature made without that
 * record (by hand, in tests) has them as its flexible equality types.
 */
export function eqtypeSpecsOf(sig: SignatureBinding): ReadonlySet<string> {
  const known = sigInfo(sig).eqtypeSpecs;
  if (known) return known;
  const flex = new Set(sig.flexible);
  const out = new Set<string>();
  const walk = (env: StructureEnv, path: readonly string[]): void => {
    for (const [name, b] of env.types)
      if (b.tycon && flex.has(b.tycon.stamp) && b.constructors.length === 0)
        if (b.tycon.equality !== 'never') out.add([...path, name].join('.'));
    for (const [name, s] of env.structures) walk(s, [...path, name]);
  };
  walk(sig.body, []);
  return out;
}

/**
 * SML/NJ's check that a type's parameters have different names: one error
 * for each repeat, by name in alphabetical order (`('b,'a,'b,'a) t`: a, b).
 */
function uniqueTyVars(tyvars: readonly TyVarExp[], span: Span, ctx: SigContext): void {
  const names = tyvars.map((tv) => tv.name).sort();
  for (let i = 1; i < names.length; i++) {
    const name = names[i] as string;
    if (name !== names[i - 1]) continue;
    ctx.diags.add({
      code: 'DUPLICATE_BINDING',
      span,
      message: `The type variable ${name} is listed twice`,
      detail: `Each parameter of a type must have its own name, as in ('a,'b) t.`,
      smlnj: `duplicate type variable name: ${name.replace(/^'+/, '')}`,
    });
  }
}

function paramVars(tyvars: readonly TyVarExp[], supply: Supply): [string, VarType][] {
  return tyvars.map((tv) => [tv.name, tyvarType(supply.freshVar(), tv.name)]);
}

/** A TypeBinding for an abstract type constructor: `Λa. a t`. */
function abstractBinding(tycon: TyCon, supply: Supply, origin: number | null): TypeBinding {
  const fn = tyconFn(tycon, freshParams(tycon.arity, supply));
  return { params: fn.params, body: fn.body, tycon, constructors: [], origin };
}

function addDefinitional(b: SigBuilder, name: Ident, fn: TypeFn, supply: Supply): void {
  const tycon: TyCon = {
    name: name.name,
    stamp: supply.freshStamp(),
    arity: fn.params.length,
    path: [],
    equality: admitsEquality(fn.body, new Set(fn.params)) ? 'ifArgs' : 'never',
  };
  b.defs.set(tycon.stamp, { tycon, fn });
  b.env.setType(name.name, abstractBinding(tycon, supply, name.id));
}

/**
 * Names SML/NJ does not let a datatype spec's constructors have (the
 * Basis's own constructors, and `it`). Exception and value specs may use them.
 */
const FORBIDDEN_CONSTRUCTORS: ReadonlySet<string> = new Set([
  'true',
  'false',
  'nil',
  '::',
  'ref',
  'it',
]);

function forbiddenConstructors(d: DatBind, span: Span, ctx: SigContext): void {
  const bad = d.constructors.map((c) => c.name.name).filter((n) => FORBIDDEN_CONSTRUCTORS.has(n));
  for (const name of bad.sort())
    ctx.diags.add({
      code: 'OTHER',
      span,
      message: `The datatype ${d.name.name} cannot have a constructor named ${name}`,
      detail: `true, false, nil, ::, ref and it already have a fixed meaning in SML, so no datatype can use them as constructor names. A possible fix: give the constructor another name.`,
      smlnj: `datatype "${d.name.name}" has forbidden constructor name: "${name}"`,
    });
}

/**
 * SML/NJ's check that the datatypes of one spec have different names (`datatype
 * t = A and t = B`): one error for each repeat.
 */
function repeatedTypeNames(binds: readonly DatBind[], span: Span, ctx: SigContext): void {
  const names = binds.map((d) => d.name.name).sort();
  for (let i = 1; i < names.length; i++) {
    const name = names[i] as string;
    if (name !== names[i - 1]) continue;
    ctx.diags.add({
      code: 'DUPLICATE_BINDING',
      span,
      message: `This spec declares the datatype ${name} twice`,
      detail: `The datatypes of one spec (joined by and) must have different names.`,
      smlnj: `duplicate type names in type declaration: ${name}`,
    });
  }
}

/**
 * SML/NJ's check that a datatype lists each constructor once (`datatype t =
 * A | B | A`): one error naming every repeated constructor, the one listed
 * first last (`A | B | B | A`: "B,A").
 */
function repeatedConstructors(d: DatBind, span: Span, ctx: SigContext): void {
  const names = d.constructors.map((c) => c.name.name);
  const repeated = names.filter((n, i) => names.indexOf(n) === i && names.indexOf(n, i + 1) > i);
  if (repeated.length === 0) return;
  const list = repeated.join(' and ');
  ctx.diags.add({
    code: 'DUPLICATE_BINDING',
    span,
    message: `The datatype ${d.name.name} lists ${repeated.length === 1 ? 'the constructor' : 'the constructors'} ${list} more than once`,
    detail: `Each constructor of a datatype must have its own name. A possible fix: remove the repeated ${repeated.length === 1 ? 'constructor' : 'constructors'} or rename ${repeated.length === 1 ? 'it' : 'them'}.`,
    smlnj: `datatype ${d.name.name} has duplicate constructor name(s): ${[...repeated].reverse().join(',')}`,
  });
}

/**
 * SML/NJ's check that the datatypes of one spec do not share a constructor
 * (`datatype t = A and u = A`): one error for each repeat, by name in
 * alphabetical order. A datatype's own repeats are reported above.
 */
function constructorsInTwoDatatypes(binds: readonly DatBind[], span: Span, ctx: SigContext): void {
  const names = binds.flatMap((d) => [...new Set(d.constructors.map((c) => c.name.name))]).sort();
  for (let i = 1; i < names.length; i++) {
    const name = names[i] as string;
    if (name !== names[i - 1]) continue;
    ctx.diags.add({
      code: 'DUPLICATE_BINDING',
      span,
      message: `Two datatypes of this spec have a constructor named ${name}`,
      detail: `A constructor can belong to only one datatype. A possible fix: rename one of them.`,
      smlnj: `duplicate datacon names in datatype declaration: ${name}`,
    });
  }
}

function elabDatatypeSpec(
  binds: readonly DatBind[],
  b: SigBuilder,
  scope: Scope,
  ctx: SigContext,
  withtype: readonly TypBind[] = [],
): void {
  const { supply, diags } = ctx;
  // All the datatypes of one spec are in scope in each other's constructors.
  const tycons = binds.map((d): TyCon => ({
    name: d.name.name,
    stamp: supply.freshStamp(),
    arity: d.tyvars.length,
    path: [],
    equality: 'ifArgs',
  }));
  // A name specified twice is reported once, however often this spec repeats it.
  const named = new Set<string>();
  const reported = new Set<string>();
  binds.forEach((d, i) => {
    const again = named.has(d.name.name);
    named.add(d.name.name);
    if (again && reported.has(d.name.name)) return;
    if (duplicate(b, ctx, 'type', d.name)) {
      reported.add(d.name.name);
      return;
    }
    b.env.setType(d.name.name, abstractBinding(tycons[i] as TyCon, supply, d.name.id));
  });
  // `withtype u = ...` (SML/NJ): abbreviations the constructors may use, which
  // may mention the datatypes; specified as `type u = ...` after them.
  const abbrevs: Ident[] = [];
  for (const w of withtype) {
    if (duplicate(b, ctx, 'type', w.name)) continue;
    const params = paramVars(w.tyvars, supply);
    const body = elabTy(
      w.ty,
      specScope(b, scope),
      strictTyVars(params, 'type specification'),
      supply,
      diags,
    );
    addDefinitional(b, w.name, { params: params.map(([, v]) => v.id), body }, supply);
    abbrevs.push(w.name);
  }
  const sc = specScope(b, scope);
  const groups = binds.map((d, i) => {
    const tycon = tycons[i] as TyCon;
    const params = paramVars(d.tyvars, supply);
    const result: Type = { tag: 'con', con: tycon, args: params.map(([, v]) => v) };
    const cons = d.constructors.map((c) => {
      const arg = c.arg
        ? elabTy(c.arg, sc, strictTyVars(params, 'datatype specification'), supply, diags)
        : null;
      return { name: c.name, arg, result, params: params.map(([, v]) => v.id) };
    });
    return { tycon, cons, params: params.map(([, v]) => v.id) };
  });
  // Equality: a datatype admits equality unless some constructor carries a
  // type that does not (assuming the datatype's own parameters do).
  const eq = new Map(tycons.map((t) => [t.stamp, true]));
  for (let changed = true; changed;) {
    changed = false;
    for (const g of groups) {
      if (!eq.get(g.tycon.stamp)) continue;
      const ok = g.cons.every(
        (c) => c.arg === null || admitsEqualityAssuming(c.arg, new Set(g.params), eq, b.defs),
      );
      if (!ok) {
        eq.set(g.tycon.stamp, false);
        changed = true;
      }
    }
  }
  const phi = new Map<number, TypeFn>();
  const finalTycons = new Map<number, TyCon>();
  for (const g of groups) {
    const equality: TyCon['equality'] = eq.get(g.tycon.stamp)
      ? g.tycon.arity === 0
        ? 'always'
        : 'ifArgs'
      : 'never';
    const tc: TyCon = { ...g.tycon, equality };
    finalTycons.set(tc.stamp, tc);
    phi.set(tc.stamp, tyconFn(tc, freshParams(tc.arity, supply)));
  }
  groups.forEach((g, i) => {
    const d = binds[i] as DatBind;
    const tc = finalTycons.get(g.tycon.stamp) as TyCon;
    b.flexible.add(tc.stamp);
    const names = g.cons.map((c) => c.name.name);
    const paramTypes = g.params.map((id): Type => ({ tag: 'var', id, eq: false, overload: null }));
    b.env.setType(d.name.name, {
      params: g.params,
      body: { tag: 'con', con: tc, args: paramTypes },
      tycon: tc,
      constructors: names,
      origin: d.name.id,
    });
    // In SML/NJ's order (alphabetical); a constructor the datatype repeats counts once.
    const own = new Set<string>();
    const sorted = [...g.cons].sort((x, y) =>
      x.name.name < y.name.name ? -1 : x.name.name > y.name.name ? 1 : 0,
    );
    for (const c of sorted) {
      if (own.has(c.name.name)) continue;
      own.add(c.name.name);
      const result = realiseType(c.result, phi);
      const body = c.arg ? arrow(realiseType(c.arg, phi), result) : result;
      if (duplicate(b, ctx, 'val', c.name)) continue;
      b.env.setValue(c.name.name, {
        scheme: { quantified: g.params.filter((p) => freeVars(body).includes(p)), body },
        status: 'con',
        origin: c.name.id,
        siblings: names,
      });
    }
  });
  // Earlier specs never mention these new constructors, but realise for uniformity.
  b.realise(phi);
  // SML/NJ lists the withtype abbreviations after the datatypes.
  for (const name of abbrevs) {
    const t = b.env.build().types.get(name.name);
    if (t) b.env.setType(name.name, t);
  }
}

/**
 * Equality of a constructor argument, while the group's own datatypes are
 * still being decided (the Definition, section 4.9: assume they admit
 * equality, then take back each one some constructor does not allow).
 */
function admitsEqualityAssuming(
  t: Type,
  params: ReadonlySet<TyVarId>,
  eq: ReadonlyMap<number, boolean>,
  defs: ReadonlyMap<number, TypeDef> = new Map(),
): boolean {
  const args = (ts: readonly Type[]) =>
    ts.every((a) => admitsEqualityAssuming(a, params, eq, defs));
  switch (t.tag) {
    case 'con': {
      const own = eq.get(t.con.stamp);
      if (own !== undefined) return own && args(t.args);
      // A `withtype` abbreviation (which may mention the datatypes): its expansion.
      const def = defs.get(t.con.stamp);
      if (def) return admitsEqualityAssuming(applyTypeFn(def.fn, t.args), params, eq, defs);
      switch (t.con.equality) {
        case 'always':
        case 'ref':
          return true;
        case 'never':
          return false;
        case 'ifArgs':
          // `real list`, `(int -> int) option`, `u list` for an abstract u: no.
          return args(t.args);
      }
      return false;
    }
    case 'record':
      return t.fields.every((f) => admitsEqualityAssuming(f.type, params, eq, defs));
    case 'arrow':
      return false;
    default:
      return admitsEquality(t, params);
  }
}

/** Find a datatype by name, with its constructors (for datatype replication). */
export function lookupDatatype(
  scope: Scope,
  id: LongId,
  ctx: SigContext,
): { type: TypeBinding; constructors: [string, ValueBinding][] } | undefined {
  const where = id.qualifiers.length === 0 ? null : lookupStructurePath(scope, id.qualifiers);
  if (where && !where.ok) {
    ctx.diags.add({
      code: 'UNBOUND_STRUCTURE',
      span: id.span,
      message: `There is no structure named ${where.missing}`,
      detail: `${longIdText(id)} refers to a structure ${where.missing}, but no structure with that name is defined at this point.`,
      smlnj: `unbound structure: ${where.missing} in path ${longIdText(id)}`,
    });
    return undefined;
  }
  const home: StructureEnv | null = where && where.ok ? where.value : null;
  const type = home ? home.types.get(id.name) : findType(scope, id.name);
  if (!type || type.tycon === null || type.constructors.length === 0) {
    ctx.diags.add({
      code: 'UNBOUND_TYPE',
      span: id.span,
      message: type
        ? `${longIdText(id)} is not a datatype`
        : `There is no type named ${longIdText(id)}`,
      detail: '`datatype t = datatype u` copies an existing datatype, so u must be a datatype.',
      smlnj: type
        ? `rhs of datatype replication not a datatype: ${id.name}`
        : `unbound type constructor: ${id.name}`,
    });
    return undefined;
  }
  const constructors: [string, ValueBinding][] = [];
  for (const name of type.constructors) {
    const v = home ? home.values.get(name) : findValue(scope, name);
    if (v) constructors.push([name, v]);
  }
  return { type, constructors };
}

function findType(scope: Scope, name: string): TypeBinding | undefined {
  for (const l of scope.layers) {
    const t = l.types.get(name);
    if (t) return t;
  }
  return scope.top.types.get(name);
}

function findValue(scope: Scope, name: string): ValueBinding | undefined {
  for (const l of scope.layers) {
    const v = l.values.get(name);
    if (v) return v;
  }
  return scope.top.values.get(name);
}

// ---------------------------------------------------------------------------
// sharing and where type
// ---------------------------------------------------------------------------

function elabSharing(
  spec: Extract<Spec, { kind: 'SharingSpec' }>,
  b: SigBuilder,
  _scope: Scope,
  ctx: SigContext,
): void {
  const body = b.env.build();
  if (spec.typeSharing) {
    const found: { id: LongId; tycon: TyCon }[] = [];
    for (const id of spec.names) {
      const r = sharingType(body, id, b, ctx, spec.span);
      if (r) found.push({ id, tycon: r });
    }
    if (found.length === spec.names.length) shareTypes(found, b, ctx, spec.span);
    b.sharing.push({ path: [], names: spec.names.map(longIdText) });
    return;
  }
  // Structure sharing: each type any of the structures has is shared by
  // those that have it (with B.t and C.t, `sharing A = B = C` shares them
  // even when A has no t).
  const structs: { id: LongId; env: StructureEnv }[] = [];
  for (const id of spec.names) {
    const r = lookupLongStructure({ layers: [body], top: emptyTop }, id);
    if (!r.ok) {
      const path = [...id.qualifiers, id.name];
      // A name whose first structure is not one of this signature's: SML/NJ's
      // "nonlocal path"; one missing inside a structure spec is unbound there.
      ctx.diags.add(
        r.at === 0
          ? {
              code: 'UNBOUND_STRUCTURE',
              span: id.span,
              message: `${longIdText(id)} is not a structure of this signature`,
              detail:
                'sharing can only relate structures specified earlier in the same signature, not ones declared outside it.',
              smlnj: `nonlocal path in structure sharing: ${longIdText(id)}`,
            }
          : {
              code: 'UNBOUND_STRUCTURE',
              span: id.span,
              message: `There is no structure ${path.slice(0, r.at + 1).join('.')} in this signature`,
              detail: `${path.slice(0, r.at).join('.')} is specified in this signature, but it has no structure ${r.missing}.`,
              smlnj: `unbound structure: ${r.missing} in path ${longIdText(id)}`,
            },
      );
      return;
    }
    structs.push({ id, env: r.value });
  }
  const paths: string[][] = [];
  const seen = new Set<string>();
  const pathsOf = (env: StructureEnv, prefix: string[]): void => {
    for (const name of env.types.keys()) {
      const p = [...prefix, name];
      if (!seen.has(p.join('.'))) {
        seen.add(p.join('.'));
        paths.push(p);
      }
    }
    for (const [name, s] of env.structures) pathsOf(s, [...prefix, name]);
  };
  for (const s of structs) pathsOf(s.env, []);
  for (const path of paths) {
    // Earlier groups may have shared some of these types: look them up again.
    const now = b.env.build();
    const group: { id: LongId; tycon: TyCon }[] = [];
    for (const s of structs) {
      const t = typeAtPath(
        now,
        [...s.id.qualifiers, s.id.name, ...path.slice(0, -1)],
        path[path.length - 1] as string,
      );
      if (!t) continue;
      const fakeId: LongId = {
        ...s.id,
        qualifiers: [...s.id.qualifiers, s.id.name, ...path.slice(0, -1)],
        name: path[path.length - 1] as string,
      };
      const tc = sharingType(now, fakeId, b, ctx, spec.span);
      if (tc) group.push({ id: fakeId, tycon: tc });
    }
    if (group.length > 1) shareTypes(group, b, ctx, spec.span);
  }
  b.sharing.push({ path: [], names: spec.names.map(longIdText), structures: true });
}

const emptyTop = {
  values: new Map(),
  types: new Map(),
  structures: new Map(),
  signatures: new Map(),
  functors: new Map(),
  fixity: new Map(),
};

/** The flexible constructor a sharing constraint names, or undefined after reporting why not. */
function sharingType(
  body: StructureEnv,
  id: LongId,
  b: SigBuilder,
  ctx: SigContext,
  span: Span,
): TyCon | undefined {
  const holder = structureAtPath(body, id.qualifiers);
  const t = holder?.types.get(id.name);
  if (!t) {
    ctx.diags.add(unboundInSharing(body, id));
    return undefined;
  }
  if (t.tycon === null || !b.flexible.has(t.tycon.stamp)) {
    ctx.diags.add({
      code: 'SIG_TYPE_DEF',
      span,
      message: `${longIdText(id)} already has a definition, so it cannot be shared`,
      detail:
        'sharing type only applies to abstract types (type t, eqtype t, or a datatype spec), not to types defined with =.',
      smlnj: `type definition spec inside of sharing at: ${longIdText(id)}`,
    });
    return undefined;
  }
  return t.tycon;
}

/**
 * Why a name in `sharing type` names no type of the signature, as SML/NJ
 * says it: "nonlocal path" when it does not start in the signature (`int`,
 * `List.t`, a type declared outside), else unbound in the structure spec it
 * starts with.
 */
function unboundInSharing(body: StructureEnv, id: LongId): ModuleDiagnostic {
  const full = longIdText(id);
  const [first, ...rest] = id.qualifiers;
  if (first === undefined || !body.structures.has(first))
    return {
      code: 'UNBOUND_TYPE',
      span: id.span,
      message: `${full} is not a type of this signature`,
      detail:
        'sharing type can only relate types specified earlier in the same signature, not types declared outside it.',
      smlnj: `nonlocal path in type sharing: ${full}`,
    };
  let s = body.structures.get(first) as StructureEnv;
  for (const [i, q] of rest.entries()) {
    const next = s.structures.get(q);
    if (!next)
      return {
        code: 'UNBOUND_STRUCTURE',
        span: id.span,
        message: `There is no structure ${[first, ...rest.slice(0, i + 1)].join('.')} in this signature`,
        detail: `${[first, ...rest.slice(0, i)].join('.')} is specified in this signature, but it has no structure ${q}.`,
        smlnj: `unbound structure: ${q} in path ${full}`,
      };
    s = next;
  }
  return {
    code: 'UNBOUND_TYPE',
    span: id.span,
    message: `There is no type ${full} in this signature`,
    detail: `${id.qualifiers.join('.')} is specified in this signature, but it has no type ${id.name}.`,
    smlnj: `unbound type constructor: ${id.name} in path ${full}`,
  };
}

function shareTypes(
  group: { id: LongId; tycon: TyCon }[],
  b: SigBuilder,
  ctx: SigContext,
  span: Span,
): void {
  const first = group[0];
  if (!first) return;
  // SML/NJ compares the first type that is not the earliest specified with
  // each of the others, the earliest last, and reports each pair whose
  // arities differ.
  const earliest = group.reduce((a, g) => (g.tycon.stamp < a.tycon.stamp ? g : a), first);
  const head = group.find((g) => g !== earliest) ?? first;
  const others = [...group.filter((g) => g !== head && g !== earliest), earliest];
  let arityError = false;
  for (const g of others) {
    if (g === head || g.tycon.arity === head.tycon.arity) continue;
    arityError = true;
    const plural = (n: number) => `${n} type argument${n === 1 ? '' : 's'}`;
    ctx.diags.add({
      code: 'TYPE_ARITY',
      span,
      message: `${longIdText(head.id)} and ${longIdText(g.id)} cannot be one type: ${longIdText(head.id)} takes ${plural(head.tycon.arity)} and ${longIdText(g.id)} takes ${plural(g.tycon.arity)}`,
      detail: 'Types that share must take the same number of type arguments.',
      smlnj: `inconsistent arities in type sharing ${head.id.name} = ${g.id.name} : ${head.id.name} has arity ${head.tycon.arity} and ${g.id.name} has arity ${g.tycon.arity}.`,
    });
  }
  if (arityError) return;
  const datatypes = datatypeStamps(b.env.build());
  const isDatatype = (g: { tycon: TyCon }) => datatypes.has(g.tycon.stamp);
  // An eqtype (or a type shared with one) promises =, which a datatype such
  // as `C of real` cannot give.
  const eqtype = group.find((g) => b.eqtypes.has(g.tycon.stamp) && !isDatatype(g));
  const noEq = group.find((g) => isDatatype(g) && g.tycon.equality === 'never');
  if (eqtype && noEq) {
    ctx.diags.add({
      code: 'SIG_TYPE_DEF',
      span,
      message: `${longIdText(noEq.id)} and ${longIdText(eqtype.id)} cannot be one type: ${longIdText(eqtype.id)} must support =, but the datatype ${longIdText(noEq.id)} does not`,
      detail: `sharing type makes them the same type. ${longIdText(eqtype.id)} is an eqtype (or shares with one), so its values can be compared with =; the values of ${longIdText(noEq.id)} cannot, because a constructor carries a type such as real or a function. A possible fix: specify ${longIdText(eqtype.id)} with type instead of eqtype, or remove the sharing.`,
      smlnj: 'inconsistent equality properties in type sharing',
    });
    return;
  }
  // SML/NJ names the shared type by a datatype, else by an eqtype.
  const rep = group.find(isDatatype) ?? eqtype ?? first;
  const anyEq = group.some((g) => b.eqtypes.has(g.tycon.stamp) || g.tycon.equality !== 'never');
  const repTc: TyCon =
    anyEq && rep.tycon.equality === 'never'
      ? { ...rep.tycon, equality: rep.tycon.arity === 0 ? 'always' : 'ifArgs' }
      : rep.tycon;
  const phi = new Map<number, TypeFn>();
  for (const g of group) {
    phi.set(
      g.tycon.stamp,
      tyconFn(
        repTc,
        Array.from({ length: repTc.arity }, () => ctx.supply.freshVar()),
      ),
    );
    if (g.tycon.stamp !== repTc.stamp) {
      b.flexible.delete(g.tycon.stamp);
      b.eqtypes.delete(g.tycon.stamp);
    }
  }
  if (anyEq) b.eqtypes.add(repTc.stamp);
  b.realise(phi);
}

/** The constructors of the datatypes (specs) in an environment. */
function datatypeStamps(env: StructureEnv): Set<number> {
  const out = new Set<number>();
  const walk = (e: StructureEnv): void => {
    for (const t of e.types.values())
      if (t.tycon && t.constructors.length > 0) out.add(t.tycon.stamp);
    for (const s of e.structures.values()) walk(s);
  };
  walk(env);
  return out;
}

function elabWhere(
  sig: Extract<SigExp, { kind: 'WhereSigExp' }>,
  scope: Scope,
  ctx: SigContext,
): SignatureBinding {
  const inner = elabSigExp(sig.sig, scope, ctx);
  // Work on a fresh copy so the named signature itself is not changed.
  const inst = instantiate(inner, ctx.supply, [], true);
  const flexible = new Map([...inst.flexible.values()].map((tc) => [tc.stamp, tc]));
  const defs = new Map(inst.defs);
  let body = inst.body;
  // What the earlier `where`s of this chain defined: SML/NJ takes a chain as one.
  const earlier = sig.sig.kind === 'WhereSigExp' ? sigInfo(inner).whereDefs : undefined;
  const definedTypes: (readonly string[])[] = [...(earlier?.types ?? [])];
  const sharingChecks = [...(sigInfo(inner).sharingChecks ?? [])];
  const definedStructures: (readonly string[])[] = [...(earlier?.structures ?? [])];
  const redundant = (span: Span, what: string): void =>
    ctx.diags.add({
      code: 'SIG_TYPE_DEF',
      span,
      message: `This where defines ${what} again`,
      detail:
        'One chain of `where` definitions can define each type only once, and a type inside a structure it defines with `where S = T` not at all.',
      smlnj: 'redundant where definitions',
    });
  // SML/NJ checks the parameters of every definition before anything else.
  for (const c of sig.constraints) uniqueTyVars(c.tyvars, sig.span, ctx);
  for (const c of sig.constraints) {
    const path = [...c.name.qualifiers, c.name.name];
    if (definedTypes.some((p) => samePath(p, path))) {
      ctx.diags.add({
        code: 'SIG_TYPE_DEF',
        span: c.name.span,
        message: `This where defines ${longIdText(c.name)} twice`,
        detail: 'One chain of `where type` definitions can define each type only once.',
        smlnj: `multiple where defs for ${c.name.name}`,
      });
      continue;
    }
    if (definedStructures.some((s) => isPrefix(s, c.name.qualifiers))) {
      redundant(c.name.span, longIdText(c.name));
      continue;
    }
    const holder = structureAtPath(body, c.name.qualifiers);
    const t = holder?.types.get(c.name.name);
    if (!t) {
      ctx.diags.add({
        code: 'UNBOUND_TYPE',
        span: c.name.span,
        message: `The signature has no type ${longIdText(c.name)}`,
        detail: '`where type` can only define a type that the signature specifies.',
        smlnj: `unbound left hand side in where type: ${longIdText(c.name)}`,
      });
      continue;
    }
    // A type a `sharing` made one with a type an earlier `where type` of the
    // chain defined: SML/NJ accepts a definition of this spec too, and checks
    // at the match that the two are the same type.
    const sharedDef = t.tycon !== null ? defs.get(t.tycon.stamp) : undefined;
    const separateFrom =
      sharedDef?.at !== undefined &&
      !samePath(sharedDef.at, path) &&
      sharedDef.strDef === undefined &&
      sharedDef.datatype !== true &&
      t.constructors.length === 0
        ? sharedDef.at
        : null;
    if (t.tycon === null || (!flexible.has(t.tycon.stamp) && separateFrom === null)) {
      const byStructure = t.tycon !== null && defs.get(t.tycon.stamp)?.strDef !== undefined;
      ctx.diags.add({
        code: 'SIG_TYPE_DEF',
        span: c.name.span,
        message: `${longIdText(c.name)} already has a definition in the signature`,
        detail: '`where type` can only define a type that the signature leaves abstract.',
        smlnj: byStructure
          ? 'where defn applied to definitional spec'
          : `where type defn applied to definitional spec: ${longIdText(c.name)}`,
      });
      continue;
    }
    if (c.tyvars.length !== t.tycon.arity) {
      ctx.diags.add({
        code: 'TYPE_ARITY',
        span: c.name.span,
        message: `${longIdText(c.name)} takes ${t.tycon.arity} type argument${t.tycon.arity === 1 ? '' : 's'} in the signature, but the where type gives it ${c.tyvars.length}`,
        detail:
          'The definition in `where type` must have the same parameters as the type in the signature.',
        smlnj: `where type definition has wrong arity: ${longIdText(c.name)}`,
      });
      continue;
    }
    const params = paramVars(c.tyvars, ctx.supply);
    // The definition is read in the scope of the `where`, not inside the signature.
    const defBody = elabTy(c.ty, scope, strictTyVars(params, 'where type'), ctx.supply, ctx.diags);
    const fn: TypeFn = { params: params.map(([, v]) => v.id), body: defBody };
    const equality = admitsEquality(defBody, new Set(fn.params)) ? 'ifArgs' : 'never';
    if (separateFrom !== null) {
      // This spec gets a type of its own with this definition; the values
      // that mention it keep the shared one (as an instance of SML/NJ's does).
      const own: TyCon = {
        ...t.tycon,
        stamp: ctx.supply.freshStamp(),
        name: c.name.name,
        path: [...c.name.qualifiers],
        equality,
      };
      defs.set(own.stamp, { tycon: own, fn, at: path });
      body = setTypeAt(
        body,
        c.name.qualifiers,
        c.name.name,
        abstractBinding(own, ctx.supply, t.origin),
      );
      sharingChecks.push([separateFrom, path]);
      definedTypes.push(path);
      continue;
    }
    const tycon = t.tycon;
    flexible.delete(tycon.stamp);
    const datatype = t.constructors.length > 0;
    defs.set(tycon.stamp, {
      tycon: { ...tycon, equality },
      fn,
      ...(datatype && { datatype }),
      ...(!datatype && { at: path }),
    });
    if (!datatype)
      body = setTypeAt(body, c.name.qualifiers, c.name.name, { ...t, tycon, constructors: [] });
    definedTypes.push(path);
  }
  // SML/NJ's `where S = T`: each abstract type of S that T has (with as many
  // parameters) is T's type. Other types stay abstract; values are not
  // compared (see match.ts for the check of a structure against it).
  for (const d of sig.structures ?? []) {
    const lhs = [...d.name.qualifiers, d.name.name];
    // SML/NJ reports an unknown T before an unknown S.
    const target = lookupLongStructure(scope, d.target);
    if (!target.ok) {
      ctx.diags.add({
        code: 'UNBOUND_STRUCTURE',
        span: d.target.span,
        message: `There is no structure named ${target.missing}`,
        detail: `${longIdText(d.target)} is used as a structure, but no structure named ${target.missing} is defined at this point.`,
        smlnj:
          d.target.qualifiers.length === 0
            ? `unbound structure: ${d.target.name}`
            : `unbound structure: ${target.missing} in path ${longIdText(d.target)}`,
      });
    }
    const holder = structureAtPath(body, lhs);
    if (!holder) {
      ctx.diags.add({
        code: 'UNBOUND_STRUCTURE',
        span: d.name.span,
        message: `The signature has no structure ${longIdText(d.name)}`,
        detail: '`where S = T` can only define a structure S that the signature specifies.',
        smlnj: `unbound left hand side in where (structure): ${longIdText(d.name)}`,
      });
      continue;
    }
    if (!target.ok) continue;
    if (
      definedStructures.some((s) => isPrefix(s, lhs) || isPrefix(lhs, s)) ||
      definedTypes.some((p) => isPrefix(lhs, p.slice(0, -1)))
    ) {
      redundant(d.name.span, longIdText(d.name));
      continue;
    }
    const types: { path: string[]; name: string; tycon: TyCon }[] = [];
    const collect = (env: StructureEnv, path: string[]): void => {
      for (const [name, t] of env.types) if (t.tycon) types.push({ path, name, tycon: t.tycon });
      for (const [name, s] of env.structures) collect(s, [...path, name]);
    };
    collect(holder, []);
    if (types.some((t) => defs.get(t.tycon.stamp)?.strDef !== undefined)) {
      ctx.diags.add({
        code: 'SIG_TYPE_DEF',
        span: d.name.span,
        message: `${longIdText(d.name)} is already defined in the signature`,
        detail: '`where S = T` can only define a structure that the signature leaves open.',
        smlnj: 'where defn applied to definitional spec',
      });
      continue;
    }
    for (const { path, name, tycon } of types) {
      const own = structureAtPath(target.value, path)?.types.get(name);
      if (!flexible.has(tycon.stamp) || !own || own.params.length !== tycon.arity) continue;
      // T's type, displayed by its own name (`IntItem.t` for `where E = P.Q`
      // with `structure Q = IntItem`), or else as written (`T.t`).
      const params = freshParams(tycon.arity, ctx.supply);
      const args = params.map((id): Type => ({ tag: 'var', id, eq: false, overload: null }));
      const applied = applyTypeFn(typeFnOf(own), args);
      const named = applied.tag !== 'var' && applied.tag !== 'rigid' && applied.alias;
      const fn: TypeFn = {
        params,
        body:
          own.tycon === null && !named
            ? withAlias(applied, {
                name,
                path: [...d.target.qualifiers, d.target.name, ...path],
                args,
              })
            : applied,
      };
      flexible.delete(tycon.stamp);
      defs.set(tycon.stamp, {
        tycon: { ...tycon, equality: typeFnAdmitsEquality(fn) ? 'ifArgs' : 'never' },
        fn,
        strDef: {
          path: lhs,
          target: longIdText(d.target),
        },
      });
    }
    definedStructures.push(lhs);
  }
  const info = sigInfo(inner);
  const printName =
    info.printName === null
      ? null
      : info.printName.endsWith('?')
        ? info.printName
        : `${info.printName}?`;
  return makeSignature(
    definitionView(body, defs),
    [...flexible.keys()],
    {
      defs,
      printName,
      sharing: info.sharing,
      eqtypeSpecs: eqtypeSpecsOf(inner),
      whereDefs: { types: definedTypes, structures: definedStructures },
      ...(sharingChecks.length > 0 && { sharingChecks }),
    },
    sig.id,
  );
}

const samePath = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((x, i) => x === b[i]);

/** Is `p` a prefix of `q` (or equal to it)? */
const isPrefix = (p: readonly string[], q: readonly string[]): boolean =>
  p.length <= q.length && p.every((x, i) => x === q[i]);

/** Replace one type binding (in place, keeping the definition order). */
function setTypeAt(
  env: StructureEnv,
  path: readonly string[],
  name: string,
  t: TypeBinding,
): StructureEnv {
  const [first, ...rest] = path;
  if (first === undefined) return mapEnv(env, { type: (b, n) => (n === name ? t : b) });
  return mapEnv(env, {
    structure: (s, n) => (n === first ? setTypeAt(s, rest, name, t) : s),
  });
}
