/**
 * Structures and functors: elaborating `structure`, `functor` and
 * `signature` declarations, structure expressions, functor application and
 * `open`.
 *
 * Core declarations inside a structure body are elaborated by the core
 * elaborator, reached through the small `CoreApi` interface below, so
 * this file does not depend on how core inference works. A datatype declared
 * inside `structure T` gets the path ["T"] (printed `T.d`) because the core
 * elaborator is told the path.
 */
import type {
  AbstypeDec,
  Dec,
  FunctorBind,
  FunctorDec,
  LongId,
  SigExp,
  SignatureDec,
  StrBind,
  StrDec,
  StrExp,
} from '../contracts/ast.js';
import type { Env, FunctorBinding, SignatureBinding, StructureEnv } from '../contracts/env.js';
import type { Span } from '../contracts/span.js';
import type { TyCon, Type } from '../contracts/types.js';
import { type Diagnostics } from './diag.js';
import {
  EnvBuilder,
  envOrder,
  lookupLongFunctor,
  type EnvItem,
  lookupLongStructure,
  lookupSignature,
  mapEnv,
  scopeOf,
  setOrder,
  structureAtPath,
} from './env.js';
import { matchSignature, type MatchMode, type MatchResult } from './match.js';
import {
  applyTypeFn,
  forEachTyCon,
  mapType,
  realiseEnv,
  sameType,
  stripAlias,
  tyconFn,
  typeFnOf,
  type Realisation,
  type TypeFn,
} from './semantics.js';
import {
  elabSigExp,
  elabSpecs,
  eqtypeSpecsOf,
  flexibleTyCons,
  instantiate,
  makeSignature,
  realiseSignature,
  renameSignature,
  sigInfo,
} from './signature.js';
import { basisSignatureOf } from './basis-signatures.js';
import { unnamedAliasPath } from './display.js';
import type { Supply } from './supply.js';
import { longIdText, noteAbbreviations } from './tyexp.js';
import type { TraceLine } from '../contracts/trace.js';
import {
  functorDecLines,
  functorResultLines,
  matchLines,
  opaqueLines,
  signatureLines,
  specLineIndex,
} from './trace.js';
import {
  printFunctorDec,
  printSignatureDec,
  printStructureDec,
  signatureOwnName,
  type FunctorResult,
} from './printer.js';

/** What module elaboration needs from the core elaborator. */
export interface CoreApi {
  /**
   * Elaborate one core declaration (val, fun, type, datatype, exception,
   * local, fixity) in `env` and return the bindings it adds, in order. Type
   * constructors it creates get `path` (the enclosing structures). Errors are
   * the core's to report.
   */
  elabDec(dec: Dec, env: Env, path: readonly string[]): StructureEnv;
}

export interface ModuleContext {
  readonly core: CoreApi;
  readonly supply: Supply;
  readonly diags: Diagnostics;
  /** Called for every signature match (ascriptions and functor arguments), for trace lines. */
  readonly onMatch?: (m: MatchEvent) => void;
  /** Source span of a node (check has them from the parse), so errors can point at specs and definitions. */
  readonly spanOf?: (node: number) => Span | undefined;
  /** Inside a functor body (SML/NJ names some types differently there; see MatchInput). */
  readonly inFunctor?: boolean;
}

export interface MatchEvent {
  readonly kind: 'ascription' | 'functor-argument' | 'functor-result';
  /** The structure (or functor) being matched, as named in messages. */
  readonly strName: string;
  readonly sigName: string;
  readonly mode: MatchMode;
  readonly result: MatchResult;
  /** The node that caused the match (StrBind, AscribedStrExp, FunctorAppStrExp, FunctorBind). */
  readonly node: number;
  /** For a functor application: the functor's result before and after the argument's types are put in. */
  readonly functorResult?: {
    readonly formal: StructureEnv;
    readonly actual: StructureEnv;
    /** The new structure's name (`IntMax`), or "" for an anonymous one. */
    readonly name: string;
    /** The argument's name, when it is a named structure. */
    readonly argName: string | null;
  };
}

// ---------------------------------------------------------------------------
// Environments
// ---------------------------------------------------------------------------

/** `env` extended with the bindings of `delta` (which shadow). */
export function extendEnv(env: Env, delta: StructureEnv): Env {
  const functors = delta.functors?.size ?? 0;
  if (
    delta.values.size === 0 &&
    delta.types.size === 0 &&
    delta.structures.size === 0 &&
    functors === 0
  )
    return env;
  return {
    ...env,
    values: new Map([...env.values, ...delta.values]),
    types: new Map([...env.types, ...delta.types]),
    structures: new Map([...env.structures, ...delta.structures]),
    ...(functors > 0 && {
      functors: new Map([
        ...env.functors,
        ...(delta.functors as ReadonlyMap<string, FunctorBinding>),
      ]),
    }),
  };
}

/** Per-structure printing information (functor applications print their values formally, like SML/NJ). */
interface StructureInfo {
  /** The signature it was ascribed (or its functor's result was), to print `structure X : NAME`. */
  readonly sig: SignatureBinding | null;
  /** What SML/NJ prints for its contents, when different from the structure itself. */
  readonly printView: StructureEnv | null;
  /** Type constructors to print by their own (formal) path. */
  readonly formal: ReadonlySet<number>;
  /** The functor's parameter name for them (`X.t`), or null for `functor F (specs)` (`t`). */
  readonly formalPath?: readonly string[] | null;
  /** For a functor application: the functor's result, which names the types its body made. */
  readonly functorResult?: FunctorResult;
  /**
   * Its types the signature specified by replication (`datatype color =
   * datatype color`): SML/NJ prints them `datatype color = datatype color = ...`.
   */
  readonly replicated?: ReadonlySet<string>;
}

const STRUCTURE_INFO = new WeakMap<StructureEnv, StructureInfo>();

export function structureInfo(s: StructureEnv): StructureInfo | undefined {
  return STRUCTURE_INFO.get(s);
}

interface FunctorInfo {
  /** Stamps of the parameter's abstract types (O.t), printed by their formal names. */
  readonly paramStamps: ReadonlySet<number>;
  /** True for `functor F (specs)`: the parameter's contents are opened in the body. */
  readonly opened: boolean;
  /** The named signature the result was ascribed, as printed (`TABLE?`), or null. */
  readonly resultSigName: string | null;
  /** The result signature, when there is one (SML/NJ prints it rather than the body). */
  readonly resultSig: SignatureBinding | null;
  /**
   * For a functor declared in a functor's body, after the outer functor was
   * applied: the types that application made, by their place in the outer
   * body (see FunctorResult.outer).
   */
  readonly outer?: ReadonlyMap<number, readonly string[]>;
}

const FUNCTOR_INFO = new WeakMap<FunctorBinding, FunctorInfo>();

export function functorInfo(f: FunctorBinding): FunctorInfo | undefined {
  return FUNCTOR_INFO.get(f);
}

// ---------------------------------------------------------------------------
// Declarations
// ---------------------------------------------------------------------------

/** Elaborate declarations in order; returns what they bind and the environment after them. */
export function elabStrDecs(
  decs: readonly StrDec[],
  env: Env,
  path: readonly string[],
  ctx: ModuleContext,
): { delta: StructureEnv; env: Env } {
  const delta = new EnvBuilder();
  let cur = env;
  for (const d of decs) {
    const add = elabStrDec(d, cur, path, ctx);
    delta.addAll(add);
    cur = extendEnv(cur, add);
  }
  return { delta: delta.build(), env: cur };
}

export function elabStrDec(
  dec: StrDec,
  env: Env,
  path: readonly string[],
  ctx: ModuleContext,
): StructureEnv {
  switch (dec.kind) {
    case 'StructureDec': {
      // `structure A = ... and B = ...`: each is elaborated in the same environment.
      const out = new EnvBuilder();
      for (const b of dec.bindings) out.setStructure(b.name.name, elabStrBind(b, env, path, ctx));
      return andGroupOrder(out.build(), 'structure', dec.bindings);
    }
    case 'FunctorDec': {
      // SML/NJ accepts functors inside structures.
      const out = new EnvBuilder();
      for (const b of dec.bindings) out.setFunctor(b.name.name, elabFunctorBind(b, env, ctx));
      return andGroupOrder(out.build(), 'functor', dec.bindings);
    }
    // A `local` of core declarations too, so that its body keeps its order.
    case 'LocalDec':
    case 'LocalStrDec': {
      const locals = elabStrDecs(dec.locals, env, path, ctx);
      return elabStrDecs(dec.body, locals.env, path, ctx).delta;
    }
    case 'OpenDec':
      return openStructures(dec.structures, env, ctx);
    case 'TypeDec': {
      const delta = ctx.core.elabDec(dec, env, path);
      noteAbbreviations(delta, path);
      return andGroupOrder(delta, 'type', dec.bindings);
    }
    case 'ExceptionDec':
      return andGroupOrder(ctx.core.elabDec(dec, env, path), 'val', dec.bindings);
    case 'AbstypeDec':
      return abstypeOrder(ctx.core.elabDec(dec, env, path), dec, ctx);
    default: {
      const delta = ctx.core.elabDec(dec, env, path);
      noteAbbreviations(delta, path);
      return delta;
    }
  }
}

/**
 * Inside a structure SML/NJ lists what an abstype's body declares first, in
 * the body's order, then the abstype's own types last first (`abstype t = T
 * and u = U withtype w = int with val x = T end` prints `val x`, `type w`,
 * `type u`, `type t`).
 */
function abstypeOrder(env: StructureEnv, dec: AbstypeDec, ctx: ModuleContext): StructureEnv {
  const own = [...dec.bindings, ...dec.withtype].map((b) => b.name.name);
  const startOf = (origin: number | null | undefined): number =>
    (origin === null || origin === undefined ? undefined : ctx.spanOf?.(origin)?.start) ??
    Number.MAX_SAFE_INTEGER;
  const body: { item: EnvItem; dec: number; at: number }[] = [];
  for (const item of envOrder(env)) {
    const b = item.kind === 'val' ? env.values.get(item.name) : env.types.get(item.name);
    const start = startOf(b?.origin);
    const i = dec.body.findIndex((d) => start >= d.span.start && start < d.span.end);
    if (i < 0) continue;
    // An `and` group of types or exceptions is listed last first, as everywhere.
    const kind = dec.body[i]?.kind;
    body.push({ item, dec: i, at: kind === 'TypeDec' || kind === 'ExceptionDec' ? -start : start });
  }
  body.sort((a, b) => a.dec - b.dec || a.at - b.at);
  setOrder(env, [
    ...body.map((b) => b.item),
    ...own.reverse().map((name) => ({ kind: 'type' as const, name })),
  ]);
  return env;
}

/**
 * Inside a structure SML/NJ lists the bindings of one `and` group of
 * structures, functors, types or exceptions last first (`type t = int and
 * u = bool` prints `type u` before `type t`); values and datatypes keep
 * their order.
 */
function andGroupOrder(
  env: StructureEnv,
  kind: 'structure' | 'functor' | 'type' | 'val',
  bindings: readonly { readonly name: { readonly name: string } }[],
): StructureEnv {
  if (bindings.length < 2) return env;
  const names = [...new Set(bindings.map((b) => b.name.name))].reverse();
  setOrder(
    env,
    names.map((name) => ({ kind, name })),
  );
  return env;
}

/** `open A B`: everything A and B bind, as a delta (later structures shadow earlier ones). */
export function openStructures(ids: readonly LongId[], env: Env, ctx: ModuleContext): StructureEnv {
  const out = new EnvBuilder();
  for (const id of ids) {
    const s = lookupStructureOrReport(id, env, ctx.diags);
    if (s) out.addAll(s);
  }
  return out.build();
}

function lookupStructureOrReport(
  id: LongId,
  env: Env,
  diags: Diagnostics,
): StructureEnv | undefined {
  const r = lookupLongStructure(scopeOf(env), id);
  if (r.ok) return r.value;
  const full = longIdText(id);
  diags.add({
    code: 'UNBOUND_STRUCTURE',
    span: id.span,
    message: `There is no structure named ${r.missing}`,
    detail: `${full} is used as a structure, but no structure named ${r.missing} is defined at this point.`,
    smlnj:
      id.qualifiers.length === 0
        ? `unbound structure: ${id.name}`
        : `unbound structure: ${r.missing} in path ${full}`,
  });
  return undefined;
}

/** `structure S [: SIG | :> SIG] = strexp`. */
export function elabStrBind(
  b: StrBind,
  env: Env,
  outer: readonly string[],
  ctx: ModuleContext,
): StructureEnv {
  const path = [...outer, b.name.name];
  const r = elabStrExp(b.str, env, path, ctx);
  if (!b.ascription) return r;
  return ascribe(
    r,
    b.ascription.sig,
    b.ascription.opaque,
    env,
    path,
    b.name.name,
    b.span,
    b.id,
    ctx,
  );
}

function ascribe(
  str: StructureEnv,
  sigExp: SigExp,
  opaque: boolean,
  env: Env,
  path: readonly string[],
  strName: string,
  span: Span,
  node: number,
  ctx: ModuleContext,
): StructureEnv {
  const sig = elabSigExp(sigExp, scopeOf(env), ctx);
  const sigName = writtenName(sigExp);
  const mode: MatchMode = opaque ? 'opaque' : 'transparent';
  const result = matchSignature({
    str,
    sig,
    mode,
    path,
    strName,
    sigName: nameForMessages(sigName, 'the signature'),
    span,
    supply: ctx.supply,
    diags: ctx.diags,
    spanOf: ctx.spanOf,
    inFunctor: ctx.inFunctor,
    opaquePath: ctx.inFunctor ? undefined : path.slice(-1),
    env,
  });
  ctx.onMatch?.({
    kind: 'ascription',
    strName,
    sigName: nameForMessages(sigName, 'the signature'),
    mode,
    result,
    node,
  });
  STRUCTURE_INFO.set(result.view, {
    sig,
    printView: null,
    formal: new Set(),
    replicated: replicationSpecs(sig),
  });
  return result.view;
}

/** The names of a signature's datatype replication specs (`datatype t = datatype u`). */
function replicationSpecs(sig: SignatureBinding): Set<string> {
  const flexible = new Set(sig.flexible);
  const defs = sigInfo(sig).defs;
  const out = new Set<string>();
  for (const [name, t] of sig.body.types)
    if (
      t.tycon &&
      t.constructors.length > 0 &&
      !flexible.has(t.tycon.stamp) &&
      !defs.has(t.tycon.stamp)
    )
      out.add(name);
  return out;
}

/** A signature's name in messages: SML/NJ's `KEY?` (KEY with a where type) spelled out. */
function nameForMessages(printName: string | null, fallback: string): string {
  if (printName === null) return fallback;
  return printName.endsWith('?') ? `${printName.slice(0, -1)} (with its where type)` : printName;
}

/**
 * A signature's name as the program writes it, for messages: `KEY`, `KEY?`
 * for `KEY where type ...` (see nameForMessages), null for `sig ... end`.
 */
function writtenName(e: SigExp): string | null {
  if (e.kind === 'VarSigExp') return e.name.name;
  if (e.kind === 'WhereSigExp') {
    const inner = writtenName(e.sig);
    return inner === null ? null : inner.endsWith('?') ? inner : `${inner}?`;
  }
  return null;
}

/** Recovery structures have no members to check against a functor parameter. */
const missingStructures = new WeakSet<StructureEnv>();

export function elabStrExp(
  e: StrExp,
  env: Env,
  path: readonly string[],
  ctx: ModuleContext,
): StructureEnv {
  switch (e.kind) {
    case 'StructStrExp':
      return elabStrDecs(e.decs, env, path, ctx).delta;
    case 'VarStrExp': {
      const found = lookupStructureOrReport(e.name, env, ctx.diags);
      if (found) return found;
      const missing = new EnvBuilder().build();
      missingStructures.add(missing);
      return missing;
    }
    case 'AscribedStrExp': {
      const inner = elabStrExp(e.str, env, path, ctx);
      if (missingStructures.has(inner)) return inner;
      const name = path[path.length - 1] ?? 'the structure';
      return ascribe(inner, e.sig, e.opaque, env, path, name, e.span, e.id, ctx);
    }
    case 'LetStrExp': {
      const locals = elabStrDecs(e.decs, env, path, ctx);
      return elabStrExp(e.body, locals.env, path, ctx);
    }
    case 'FunctorAppStrExp': {
      const qualifiers = e.qualifiers ?? [];
      const f = lookupLongFunctor(scopeOf(env), qualifiers, e.functor.name);
      // The argument is anonymous unless it is a named structure.
      const arg = elabStrExp(e.arg, env, IN_PLACE, ctx);
      const full = [...qualifiers, e.functor.name].join('.');
      if (!f.ok) {
        const inPath = qualifiers.length > 0 ? ` in path ${full}` : '';
        ctx.diags.add(
          f.structure
            ? {
                code: 'UNBOUND_STRUCTURE',
                span: e.span,
                message: `There is no structure named ${f.missing}`,
                detail: `${full} refers to a structure ${f.missing}, but no structure with that name is defined at this point.`,
                smlnj: `unbound structure: ${f.missing}${inPath}`,
              }
            : {
                code: 'UNBOUND_STRUCTURE',
                span: e.span,
                message: `There is no functor named ${full}`,
                detail: `${full} is applied like a functor, but no functor with that name is defined at this point.`,
                smlnj: `unbound functor: ${e.functor.name}${inPath}`,
              },
        );
        return new EnvBuilder().build();
      }
      if (missingStructures.has(arg)) return arg;
      const argName = e.arg.kind === 'VarStrExp' ? longIdText(e.arg.name) : null;
      return applyFunctor(f.value, full, arg, argName, path, e.span, e.id, ctx, env);
    }
  }
}

// ---------------------------------------------------------------------------
// Signatures and functors
// ---------------------------------------------------------------------------

/** `signature A = ... and B = ...`: the signatures it binds (a later one of the same name shadows). */
export function elabSignatureDec(
  dec: SignatureDec,
  env: Env,
  ctx: ModuleContext,
): Map<string, SignatureBinding> {
  return new Map(elabSignatureBinds(dec, env, ctx));
}

/** Each binding of `signature A = ... and B = ...` in order, repeated names included. */
function elabSignatureBinds(
  dec: SignatureDec,
  env: Env,
  ctx: ModuleContext,
): [string, SignatureBinding][] {
  return dec.bindings.map((b) => {
    const s = elabSigExp(b.sig, scopeOf(env), ctx);
    // `signature B = A` binds A's signature itself, which keeps A's name (as
    // in SML/NJ, which prints it `signature A = ...`); any other gets B's.
    if (b.sig.kind === 'VarSigExp' && lookupSignature(scopeOf(env), b.sig.name.name) === s)
      return [b.name.name, s];
    return [
      b.name.name,
      renameSignature(makeSignature(s.body, s.flexible, sigInfo(s), b.name.id), b.name.name),
    ];
  });
}

/** `functor F (X : SIG) [: RES | :> RES] = strexp`, or `functor F (specs) = ...`. */
export function elabFunctorBind(b: FunctorBind, env: Env, ctx: ModuleContext): FunctorBinding {
  const scope = scopeOf(env);
  const named = b.param.kind === 'Named';
  const paramSig =
    b.param.kind === 'Named'
      ? elabSigExp(b.param.sig, scope, ctx)
      : elabSpecs(b.param.specs, scope, ctx, b.id);
  const paramName = b.param.kind === 'Named' ? b.param.name.name : null;
  // The parameter as an abstract structure: its types are new and unknown (O.t).
  const inst = instantiate(paramSig, ctx.supply, paramName === null ? [] : [paramName]);
  const paramStamps = new Set([...inst.flexible.values()].map((tc) => tc.stamp));
  const bodyEnv =
    paramName === null
      ? extendEnv(env, inst.body)
      : extendEnv(env, new EnvBuilder().setStructure(paramName, inst.body).build());

  // Types created from here on belong to the body and are new at each application.
  const mark = ctx.supply.freshStamp();
  const bodyCtx: ModuleContext = { ...ctx, inFunctor: true };
  let result = elabStrExp(b.body, bodyEnv, [], bodyCtx);
  let resultSigName: string | null = null;
  let resultSig: SignatureBinding | null = null;
  if (b.ascription) {
    const sig = elabSigExp(b.ascription.sig, scopeOf(bodyEnv), ctx);
    resultSig = sig;
    resultSigName = writtenName(b.ascription.sig);
    const sigName = nameForMessages(resultSigName, 'the result signature');
    const mode: MatchMode = b.ascription.opaque ? 'opaque' : 'transparent';
    const m = matchSignature({
      str: result,
      sig,
      mode,
      path: [],
      strName: `the body of ${b.name.name}`,
      sigName,
      span: b.span,
      supply: ctx.supply,
      diags: ctx.diags,
      spanOf: ctx.spanOf,
      inFunctor: true,
    });
    ctx.onMatch?.({
      kind: 'functor-result',
      strName: b.name.name,
      sigName,
      mode,
      result: m,
      node: b.id,
    });
    result = m.view;
  }
  const generative = new Set<number>();
  forEachTyConIn(result, (tc) => {
    if (tc.stamp > mark && !paramStamps.has(tc.stamp) && !isPlaceholder(tc))
      generative.add(tc.stamp);
  });
  const f: FunctorBinding = {
    paramName,
    param: makeSignature(
      inst.body,
      [...paramStamps],
      // SML/NJ prints the parameter's sharing constraints.
      {
        defs: new Map(),
        printName: null,
        sharing: sigInfo(paramSig).sharing,
        eqtypeSpecs: eqtypeSpecsOf(paramSig),
        printedAbstract: inst.printedAbstract,
      },
      b.id,
    ),
    result: makeSignature(
      result,
      [...generative],
      { defs: new Map(), printName: null, sharing: [] },
      b.id,
    ),
    origin: b.id,
  };
  FUNCTOR_INFO.set(f, { paramStamps, opened: !named, resultSigName, resultSig });
  return f;
}

/**
 * SML/NJ's placeholder for a type the value restriction left open (`?.X1` in
 * `val r = ref []`). It is made once, with the functor: every application
 * shares it, while the body's datatypes and `:>` types are new each time.
 */
function isPlaceholder(tc: TyCon): boolean {
  return tc.arity === 0 && tc.path.length === 1 && tc.path[0] === '?' && /^X\d+$/.test(tc.name);
}

/**
 * `F (A)`: match A against F's parameter (as if `A : SIG`), then put A's
 * types in place of the parameter's in F's result, with new types for
 * everything F's body declares.
 */
export function applyFunctor(
  f: FunctorBinding,
  fname: string,
  arg: StructureEnv,
  /** The argument's name when it is a named structure (`IntOrd`), for messages. */
  argName: string | null,
  path: readonly string[],
  span: Span,
  node: number,
  ctx: ModuleContext,
  /** The environment at the application, for naming types in SML/NJ's messages. */
  env?: Env,
): StructureEnv {
  const m = matchSignature({
    str: arg,
    sig: f.param,
    mode: 'transparent',
    path: [],
    strName: argName ?? `the argument of ${fname}`,
    // An argument written in place has no name: SML/NJ shows its types as `?.t`.
    argPath: argName === null ? ['?'] : argName.split('.'),
    sigName: `${fname}'s parameter`,
    span,
    supply: ctx.supply,
    diags: ctx.diags,
    spanOf: ctx.spanOf,
    env,
  });
  const phi = new Map<number, TypeFn>(
    [...m.realisation].map(([s, fn]) => [
      s,
      argName === null ? { ...fn, body: unnameAliases(fn.body, arg) } : fn,
    ]),
  );
  const root = path === IN_PLACE ? ['?'] : path;
  const generative = new Set(f.result.flexible);
  const fresh = new Map<number, TyCon>();
  // The new types by their place in the body, for the functors it declares.
  const places = new Map<number, readonly string[]>();
  forEachTyConIn(f.result.body, (tc) => {
    if (generative.has(tc.stamp) && !fresh.has(tc.stamp)) {
      const n: TyCon = { ...tc, stamp: ctx.supply.freshStamp(), path: [...root, ...tc.path] };
      fresh.set(tc.stamp, n);
      places.set(n.stamp, tc.path);
      phi.set(
        tc.stamp,
        tyconFn(
          n,
          Array.from({ length: tc.arity }, () => ctx.supply.freshVar()),
        ),
      );
    }
  });
  const realised = rerootAliases(
    paramAliasesToArg(
      realiseEnv(f.result.body, phi, (g) => realiseFunctor(g, phi, nestedPhi(f, phi), places)),
      f.paramName,
      arg,
      argName === null,
    ),
    root,
  );
  const info = functorInfo(f);
  // SML/NJ prints a functor application's values in terms of the parameter (`val max : O.t * O.t -> O.t`)
  // and its types with the argument's types put in.
  const printView = mapEnv(realised, { value: (v, name) => f.result.body.values.get(name) ?? v });
  ctx.onMatch?.({
    kind: 'functor-argument',
    strName: fname,
    sigName: `${fname}'s parameter`,
    mode: 'transparent',
    result: m,
    node,
    functorResult: { formal: f.result.body, actual: realised, name: path.join('.'), argName },
  });
  STRUCTURE_INFO.set(realised, {
    sig: info?.resultSig ?? null,
    printView,
    formal: info?.paramStamps ?? new Set(),
    formalPath: f.paramName === null ? null : [f.paramName],
    functorResult: {
      body: f.result.body,
      generative,
      hasSignature: (info?.resultSig ?? null) !== null,
      ...(info?.outer && { outer: info.outer }),
    },
  });
  return realised;
}

/**
 * The path of a functor argument written in place. Empty like a functor
 * body's, but told apart by identity: a functor applied here (`F (G (A))`)
 * makes types SML/NJ names `?.t`, while a functor body's are renamed when
 * the functor is applied.
 */
const IN_PLACE: readonly string[] = Object.freeze([]);

/**
 * An argument written in place (`F (struct type t = int * int ... end)`) has
 * no name, so nothing names its abbreviations afterwards: SML/NJ prints them
 * as `?.t` (or expanded, see `unnamedAliasPath` in display.ts).
 */
function unnameAliases(t: Type, arg: StructureEnv): Type {
  return mapType(t, (u) => {
    if (u.tag === 'var' || u.tag === 'rigid' || u.alias === undefined) return u;
    if (u.alias.path[0] === '?') return u;
    const b = structureAtPath(arg, u.alias.path)?.types.get(u.alias.name);
    if (b === undefined || b.tycon !== null) return u;
    const alias = { ...u.alias, path: ['?', ...u.alias.path] };
    // One that only renames a type is shown as that type everywhere (`string`).
    return unnamedAliasPath(alias, u) === null ? stripAlias(u) : { ...u, alias };
  });
}

/**
 * Abbreviations declared in a functor body (`type u = X.t list`, or
 * `Elem.t` in a nested structure) are displayed relative to the body; after
 * application they belong to the new structure (`K1.u`, `P.Elem.t`).
 */
function rerootAliases(env: StructureEnv, path: readonly string[]): StructureEnv {
  if (path.length === 0) return env;
  const fix = (t: Type): Type =>
    mapType(t, (u) => {
      if (u.tag === 'var' || u.tag === 'rigid' || u.alias === undefined) return u;
      const b = structureAtPath(env, u.alias.path)?.types.get(u.alias.name);
      if (!b || b.tycon !== null || b.params.length !== u.alias.args.length) return u;
      const expansion = applyTypeFn({ params: b.params, body: b.body }, u.alias.args);
      if (!sameType(stripAlias(expansion), stripAlias(u))) return u;
      return { ...u, alias: { ...u.alias, path: [...path, ...u.alias.path] } };
    });
  const go = (e: StructureEnv): StructureEnv =>
    mapEnv(e, {
      value: (v) => ({ ...v, scheme: { ...v.scheme, body: fix(v.scheme.body) } }),
      type: (t) => ({ ...t, body: fix(t.body) }),
      structure: (s) => go(s),
    });
  return go(env);
}

/**
 * A type the parameter defines (`X : PQ where type Elem.t = int`, written
 * `X.Elem.t` in the body) is, after application, the argument's type at
 * that place, with the argument's name for it (`S1.Elem.t`).
 */
function paramAliasesToArg(
  env: StructureEnv,
  paramName: string | null,
  arg: StructureEnv,
  anonymous: boolean,
): StructureEnv {
  if (paramName === null) return env;
  const fix = (t: Type): Type =>
    mapType(t, (u) => {
      if (u.tag === 'var' || u.tag === 'rigid' || u.alias?.path[0] !== paramName) return u;
      const b = structureAtPath(arg, u.alias.path.slice(1))?.types.get(u.alias.name);
      if (!b || b.params.length !== u.alias.args.length) return u;
      const r = applyTypeFn(typeFnOf(b), u.alias.args);
      if (!sameType(stripAlias(r), stripAlias(u))) return u;
      return anonymous ? unnameAliases(r, arg) : r;
    });
  const go = (e: StructureEnv): StructureEnv =>
    mapEnv(e, {
      value: (v) => ({ ...v, scheme: { ...v.scheme, body: fix(v.scheme.body) } }),
      type: (t) => ({ ...t, body: fix(t.body) }),
      structure: (s) => go(s),
    });
  return go(env);
}

/**
 * Every type constructor a structure environment mentions, also in the
 * functors declared inside it (SML/NJ), apart from those functors' own
 * parameter and result types.
 */
function forEachTyConIn(env: StructureEnv, f: (tc: TyCon) => void): void {
  for (const v of env.values.values()) forEachTyCon(v.scheme.body, f);
  for (const t of env.types.values()) {
    if (t.tycon) f(t.tycon);
    forEachTyCon(t.body, f);
  }
  for (const s of env.structures.values()) forEachTyConIn(s, f);
  for (const fn of env.functors?.values() ?? []) {
    const own = new Set([...fn.param.flexible, ...fn.result.flexible]);
    const outer = (tc: TyCon) => {
      if (!own.has(tc.stamp)) f(tc);
    };
    forEachTyConIn(fn.param.body, outer);
    forEachTyConIn(fn.result.body, outer);
  }
}

/**
 * The realisation for the results of the functors declared in `f`'s body:
 * SML/NJ still names the parameter's types there by the parameter (`X.t`,
 * for the argument's `int`).
 */
function nestedPhi(f: FunctorBinding, phi: Realisation): Realisation {
  const out = new Map(phi);
  for (const [stamp, tc] of flexibleTyCons(f.param)) {
    const fn = phi.get(stamp);
    if (fn) out.set(stamp, { ...fn, display: { name: tc.name, path: tc.path } });
  }
  return out;
}

/**
 * A functor declared in a functor's body, once the outer functor is applied:
 * the types it mentions of the outer parameter and body (`X.t`) become the
 * application's (`int`), by `phi` in its parameter and `forResult` (the same
 * types, named for display) in its result. Its own parameter and result
 * types stay its own.
 */
function realiseFunctor(
  f: FunctorBinding,
  phi: Realisation,
  forResult: Realisation,
  /** The types the outer application made, by their place in the outer body. */
  outer: ReadonlyMap<number, readonly string[]>,
): FunctorBinding {
  const inner = (g: FunctorBinding) => realiseFunctor(g, phi, forResult, outer);
  const g: FunctorBinding = {
    ...f,
    param: realiseSignature(f.param, phi, inner),
    result: realiseSignature(f.result, forResult, inner),
  };
  const info = functorInfo(f);
  if (info)
    FUNCTOR_INFO.set(g, {
      ...info,
      resultSig: info.resultSig && realiseSignature(info.resultSig, forResult, inner),
      outer: new Map([...(info.outer ?? []), ...outer]),
    });
  return g;
}

/** The names a structure environment binds, in order (for listing). */
export function structureItems(env: StructureEnv): readonly { kind: string; name: string }[] {
  return envOrder(env);
}

// ---------------------------------------------------------------------------
// Top-level module declarations
// ---------------------------------------------------------------------------

export type TopModuleDec =
  Extract<StrDec, { kind: 'StructureDec' | 'LocalStrDec' }> | SignatureDec | FunctorDec;

/** A module-level name bound at top level, with what the REPL prints for it. */
export interface ModuleBinding {
  readonly kind: 'structure' | 'signature' | 'functor';
  readonly name: string;
  readonly printed: string;
  readonly span: Span;
}

export interface TopModuleResult {
  /** The environment after the declaration. */
  readonly env: Env;
  /** Structures, signatures and functors it binds, in order. */
  readonly bindings: readonly ModuleBinding[];
  /**
   * Values and types it binds directly at top level (from `local ... in ... end`),
   * for the caller to report as `val`/`type` bindings.
   */
  readonly coreDelta: StructureEnv;
  /** Heading for the declaration's derivation: "structure ListStack", "functor MaxFn". */
  readonly title: string;
  /** Trace lines for signature matches and functor applications (see trace.ts). */
  readonly lines: readonly TraceLine[];
}

/**
 * Elaborate a top-level `structure`, `signature`, `functor` or `local`
 * declaration. The caller (check) handles core declarations itself and
 * calls this for the module ones.
 */
export function elabTopModuleDec(
  dec: TopModuleDec,
  env: Env,
  outer: ModuleContext,
): TopModuleResult {
  const events: MatchEvent[] = [];
  const ctx: ModuleContext = {
    ...outer,
    onMatch: (m) => {
      events.push(m);
      outer.onMatch?.(m);
    },
  };
  const { made, ...r } = elabTopModuleDecInner(dec, env, ctx);
  const lines: TraceLine[] = [];
  if (dec.kind === 'SignatureDec') {
    dec.bindings.forEach((b, i) => {
      const sig = made.signatures?.[i];
      if (sig) signatureLines(lines, b.name.name, sig.body);
    });
  }
  if (dec.kind === 'FunctorDec') {
    dec.bindings.forEach((b, i) => {
      const f = made.functors?.[i];
      if (f) functorDecLines(lines, b.name.name, f.paramName, f.param.body, f.result.body);
    });
  }
  for (const ev of events) {
    const before = lines.length;
    matchLines(lines, ev);
    const typeLines = lines
      .slice(before)
      .filter((l) => l.rule === 'signature-type')
      .map((l) => l.index);
    if (ev.kind === 'ascription' && ev.mode === 'opaque')
      opaqueLines(lines, ev.strName, ev.result.view, specLineIndex(lines.slice(before)));
    if (ev.functorResult)
      functorResultLines(
        lines,
        ev.functorResult.name || 'the result',
        ev.strName,
        ev.functorResult.formal,
        ev.functorResult.actual,
        typeLines,
      );
  }
  return { ...r, title: titleOf(dec), lines };
}

function titleOf(dec: TopModuleDec): string {
  switch (dec.kind) {
    case 'SignatureDec':
      return `signature ${dec.bindings.map((b) => b.name.name).join(' and ')}`;
    case 'FunctorDec':
      return `functor ${dec.bindings.map((b) => b.name.name).join(' and ')}`;
    case 'StructureDec':
      return `structure ${dec.bindings.map((b) => b.name.name).join(' and ')}`;
    case 'LocalStrDec':
      return 'local';
  }
}

function elabTopModuleDecInner(
  dec: TopModuleDec,
  env: Env,
  ctx: ModuleContext,
): Omit<TopModuleResult, 'title' | 'lines'> & {
  /** What each binding of the declaration made, in order (for its trace). */
  made: { signatures?: SignatureBinding[]; functors?: FunctorBinding[] };
} {
  // SML/NJ prints every binding of the declaration in order, also one whose
  // name a later binding of the same declaration reuses (`structure A = ...
  // and A = ...`); the environment keeps the last.
  switch (dec.kind) {
    case 'SignatureDec': {
      const sigs = elabSignatureBinds(dec, env, ctx);
      const after: Env = { ...env, signatures: new Map([...env.signatures, ...sigs]) };
      const bindings = dec.bindings.map((b, i) => {
        const sig = (sigs[i] as [string, SignatureBinding])[1];
        return {
          kind: 'signature' as const,
          name: b.name.name,
          printed: printSignatureDec(signatureOwnName(sig, b.name.name), sig, after),
          span: b.name.span,
        };
      });
      return {
        env: after,
        bindings,
        coreDelta: new EnvBuilder().build(),
        made: { signatures: sigs.map(([, sig]) => sig) },
      };
    }
    case 'FunctorDec': {
      const fs = dec.bindings.map((b) => elabFunctorBind(b, env, ctx));
      const after: Env = {
        ...env,
        functors: new Map([
          ...env.functors,
          ...dec.bindings.map((b, i) => [b.name.name, fs[i] as FunctorBinding] as const),
        ]),
      };
      const bindings = dec.bindings.map((b, i) =>
        functorBinding(b.name.name, fs[i] as FunctorBinding, b.name.span, after),
      );
      return { env: after, bindings, coreDelta: new EnvBuilder().build(), made: { functors: fs } };
    }
    case 'StructureDec':
    case 'LocalStrDec': {
      const made: Made[] = [];
      const delta = elabTopStrDec(dec, env, ctx, made);
      const after = extendEnv(env, delta);
      const bindings: ModuleBinding[] = made.map((m) => {
        if (m.kind === 'functor') return functorBinding(m.name, m.fun, m.span, after);
        const { name, str, span } = m;
        const info = structureInfo(str);
        return {
          kind: 'structure',
          name,
          printed: printStructureDec(name, info?.printView ?? str, after, {
            sig: info?.sig ?? basisSignatureOf(str) ?? null,
            formal: info?.formal,
            formalPath: info?.formalPath,
            functorResult: info?.functorResult,
            replicated: info?.replicated,
          }),
          span,
        };
      });
      return {
        env: after,
        bindings,
        coreDelta: { values: delta.values, types: delta.types, structures: new Map() },
        made: {},
      };
    }
  }
}

/** A structure or functor a top-level declaration binds, for printing. */
type Made =
  | { kind: 'structure'; name: string; str: StructureEnv; span: Span }
  | { kind: 'functor'; name: string; fun: FunctorBinding; span: Span };

/** What the REPL prints for a functor binding. */
function functorBinding(name: string, f: FunctorBinding, span: Span, env: Env): ModuleBinding {
  return {
    kind: 'functor',
    name,
    printed: printFunctorDec(
      name,
      f.paramName,
      f.param,
      f.result.body,
      env,
      functorInfo(f)?.resultSig ?? null,
      new Set(f.result.flexible),
    ),
    span,
  };
}

/**
 * A top-level `structure` or `local` declaration, like elabStrDec, also
 * listing each structure (and functor, in a `local`'s body) it binds in
 * order (in `made`) for printing.
 */
function elabTopStrDec(dec: StrDec, env: Env, ctx: ModuleContext, made: Made[]): StructureEnv {
  if (dec.kind === 'FunctorDec') {
    const out = new EnvBuilder();
    for (const b of dec.bindings) {
      const fun = elabFunctorBind(b, env, ctx);
      made.push({ kind: 'functor', name: b.name.name, fun, span: b.name.span });
      out.setFunctor(b.name.name, fun);
    }
    return out.build();
  }
  if (dec.kind === 'StructureDec') {
    const out = new EnvBuilder();
    for (const b of dec.bindings) {
      const str = elabStrBind(b, env, [], ctx);
      made.push({ kind: 'structure', name: b.name.name, str, span: b.name.span });
      out.setStructure(b.name.name, str);
    }
    return out.build();
  }
  if (dec.kind === 'LocalStrDec') {
    const locals = elabStrDecs(dec.locals, env, [], ctx);
    const delta = new EnvBuilder();
    let cur = locals.env;
    for (const d of dec.body) {
      const add = elabTopStrDec(d, cur, ctx, made);
      delta.addAll(add);
      cur = extendEnv(cur, add);
    }
    return delta.build();
  }
  return elabStrDec(dec, env, [], ctx);
}
