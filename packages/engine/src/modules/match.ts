/**
 * Signature matching: does a structure provide everything a signature asks
 * for, with types at least as general? And what does the structure look like
 * through the signature?
 *
 *   structure ListStack :> STACK = struct type 'a t = 'a list ... end
 *
 * 1. Realisation. Each abstract type of the signature is matched by name to
 *    the structure's type: STACK's 'a t is ListStack's 'a list.
 * 2. Checks. Every spec is looked up in the structure. A `val` spec is
 *    satisfied when the structure's value is at least as general as the
 *    spec once the realisation is put in (push : 'a * 'a list -> 'a list
 *    matches val push : 'a * 'a t -> 'a t with 'a t = 'a list). Datatype,
 *    exception, eqtype and definitional type specs have their own checks.
 * 3. The view. Only what the signature mentions stays visible, with the
 *    spec's types. With `:` (transparent) the abstract types stay equal to
 *    the structure's (displayed `ListStack.t`, as SML/NJ does); with `:>`
 *    (opaque) they become new abstract types that nothing outside can see
 *    into.
 *
 * Error messages follow what SML/NJ reports (`smlnjMessage`), in plain
 * English for students.
 */
import type {
  Env,
  SignatureBinding,
  StructureEnv,
  TypeBinding,
  ValueBinding,
} from '../contracts/env.js';
import type { NodeId } from '../contracts/ast.js';
import type { Suspect } from '../contracts/diagnostics.js';
import type { Span } from '../contracts/span.js';
import type { Scheme, TyCon, Type, TypeAlias, TyVarId } from '../contracts/types.js';
import { printScheme, printType, TypeNamer } from '../types/print.js';
import type { Diagnostics } from './diag.js';
import { printSchemeIn, readable, schemeNamer } from './display.js';
import { envOrder, mapEnv, typeAtPath } from './env.js';
import {
  atLeastAsGeneral,
  ERROR_STAMP,
  errorTypeFn,
  etaTyCon,
  forEachTyCon,
  realiseScheme,
  realiseType,
  sameScheme,
  stripAlias,
  substVars,
  tyconFn,
  typeFnAdmitsEquality,
  typeFnEquals,
  typeFnOf,
  type GeneralityFailure,
  type Realisation,
  type TypeFn,
} from './semantics.js';
import { defsInOrder, instantiate, sigInfo, type TypeDef } from './signature.js';
import type { Supply } from './supply.js';

export type MatchMode = 'transparent' | 'opaque';

/** One matched spec, for the trace ("push : 'a * 'a t -> 'a t matches ..."). */
export type MatchStep =
  | {
      readonly kind: 'type';
      /** Path of the spec inside the signature (for nested structure specs). */
      readonly path: readonly string[];
      readonly name: string;
      /** The spec's type applied to its parameters: `'a t`. */
      readonly spec: Type;
      /** What the structure defines it as, applied to the same parameters: `'a list`; null if missing. */
      readonly actual: Type | null;
      /**
       * The structure's own type, applied to the same parameters, when it
       * has one with as many parameters (for the trace line of a type that
       * does not match).
       */
      readonly found?: Type | null;
      readonly specOrigin: number | null;
      readonly actualOrigin: number | null;
      readonly ok: boolean;
      /**
       * Not compared: its definition mentions a type that did not match, so
       * (as in SML/NJ) it stands for the structure's own type.
       */
      readonly unchecked?: boolean;
    }
  | {
      readonly kind: 'value';
      readonly path: readonly string[];
      readonly name: string;
      readonly status: ValueBinding['status'];
      /** The spec as written in the signature: `'a * 'a t -> 'a t`. */
      readonly spec: Scheme;
      /** The spec with the realisation put in: `'a * 'a list -> 'a list`. */
      readonly realised: Scheme;
      /** The structure's own type, or null if missing. */
      readonly actual: Scheme | null;
      /** What the structure's value is (a value, a constructor, an exception), or null if missing. */
      readonly actualStatus?: ValueBinding['status'] | null;
      readonly specOrigin: number | null;
      readonly actualOrigin: number | null;
      readonly ok: boolean;
      /**
       * Why it did not match: the structure's value is the wrong kind of
       * thing (a value where an exception is specified), its type differs,
       * or it was not compared because a type the spec mentions did not
       * match (that error says why).
       */
      readonly failure?: 'kind' | 'type' | 'unchecked';
    }
  | {
      readonly kind: 'structure';
      readonly path: readonly string[];
      readonly name: string;
      readonly ok: boolean;
    };

export interface MatchInput {
  /** The structure being matched. */
  readonly str: StructureEnv;
  readonly sig: SignatureBinding;
  readonly mode: MatchMode;
  /** Where the result lives, for type names: ["ListStack"]. Empty for a functor argument. */
  readonly path: readonly string[];
  /**
   * The path SML/NJ gives the types `:>` makes, when not `path` (outside
   * functors): only the ascribed structure's own name, even for one declared
   * inside another (`structure R = struct structure E :> SIG = ... end`:
   * `E.t`, printed `?.E.t` outside R), and without the names of nested
   * structure specs for abstract types (`structure R :> sig structure E :
   * sig type t ... end end`: `R.t`, printed `?.R.t`).
   */
  readonly opaquePath?: readonly string[];
  /** How to name the structure in messages: "ListStack", "the argument of MaxFn". */
  readonly strName: string;
  /** How to name the signature in messages: "STACK", "this signature". */
  readonly sigName: string;
  /** Where to report errors (SML/NJ reports the whole declaration). */
  readonly span: Span;
  readonly supply: Supply;
  readonly diags: Diagnostics;
  /**
   * For a functor argument: the path of the structure (`IntElem`), or `?`
   * for one written in place, so that types it defines with `type t = ...`
   * are displayed by that name after the functor is applied (`IntElem.t`,
   * `?.t`), as SML/NJ does.
   */
  readonly argPath?: readonly string[] | null;
  /**
   * Inside a functor body. There SML/NJ (110.99) shows a defined type
   * (`type t = int`, or a `where type`) through `:>` by the structure's own
   * type, as it does through `:` (`structure Elem = O` with `where type
   * Elem.t = O.t`: `IntOrd.t` after application, not `P.Elem.t`).
   */
  readonly inFunctor?: boolean;
  /** The environment at the declaration, for naming types in SML/NJ's text. */
  readonly env?: Env;
  /** Source span of a node (for pointing at the spec and the definition), when known. */
  readonly spanOf?: (node: NodeId) => Span | undefined;
}

export interface MatchResult {
  /** The structure as seen through the signature. */
  readonly view: StructureEnv;
  /** For each flexible stamp of `sig` (as given), what the structure chose. */
  readonly realisation: Realisation;
  readonly steps: readonly MatchStep[];
  readonly ok: boolean;
}

export function matchSignature(input: MatchInput): MatchResult {
  const { str, sig, supply } = input;
  // Fresh copy of the signature, keeping definitional types as constructors.
  const inst = instantiate(sig, supply, [], true);
  const flexible = new Map([...inst.flexible.values()].map((tc) => [tc.stamp, tc]));
  const steps: MatchStep[] = [];
  let ok = true;
  const errorCount = input.diags.list.length;

  // 1. Realisation of the flexible types, by name and path.
  const rho = new Map<number, TypeFn>();
  const broken = new Set<number>();
  // Abstract types whose arity did not match: not checked again themselves.
  const arityFailed = new Set<number>();
  // Abstract types the structure matches with a datatype or abstract type of its own (not `type t = ...`).
  const generative = new Set<number>();
  const specName = new Map<number, { path: string[]; name: string }>();
  // The same with the structure's own names kept (`?.S.t` in SML/NJ's text).
  const named = new Map<number, TypeFn>();
  walkTypes(inst.body, [], (path, name, spec) => {
    if (spec.tycon === null || !flexible.has(spec.tycon.stamp)) return;
    const holder = structureAt(str, path);
    const actual = holder?.types.get(name);
    if (!holder) {
      broken.add(spec.tycon.stamp);
      return; // reported as a missing structure
    }
    if (!actual) {
      broken.add(spec.tycon.stamp);
      error(input, {
        code: 'SIG_MISSING_TYPE',
        message: `${input.strName} does not define the type ${qual(path, name)}, which ${input.sigName} requires`,
        detail: `${input.sigName} lists ${specText(spec, name)}, so the structure must define a type named ${name}${spec.params.length > 0 ? ` with ${spec.params.length} type parameter${spec.params.length === 1 ? '' : 's'}` : ''}.`,
        smlnj: `unmatched type specification: ${name}`,
      });
      return;
    }
    if (actual.params.length !== spec.params.length) {
      // As in SML/NJ, values whose spec mentions t are still checked, with t as
      // the error type (a second error when, say, 'a -> 'a meets 'a -> 'a [E]).
      arityFailed.add(spec.tycon.stamp);
      rho.set(spec.tycon.stamp, errorTypeFn(spec.params));
      named.set(spec.tycon.stamp, errorTypeFn(spec.params));
      error(input, {
        code: 'SIG_TYPE_DEF',
        message: `${input.strName}'s type ${qual(path, name)} takes ${actual.params.length} type parameter${actual.params.length === 1 ? '' : 's'}, but ${input.sigName} says ${spec.params.length}`,
        detail: `${input.sigName} lists ${specText(spec, name)}. The structure's ${name} must take the same number of type parameters (the 'a in 'a ${name}).`,
        smlnj: `tycon arity for ${name} does not match specified arity`,
      });
      return;
    }
    // What the abstract type stands for. The structure's own name for it (S.t)
    // would explain nothing, so that one is expanded (SML/NJ: "spec: string *
    // string -> order"); another structure's name (IntOrd.t in an argument
    // `structure A = IntOrd`) is kept, as SML/NJ keeps it.
    const first = rho.get(spec.tycon.stamp);
    const firstName = specName.get(spec.tycon.stamp);
    if (first !== undefined && firstName !== undefined) {
      // A second spec for a shared type (`sharing type A.t = B.t`): both must be the same type.
      if (!typeFnEquals(first, typeFnOf(actual))) {
        broken.add(spec.tycon.stamp);
        const a = qual(firstName.path, firstName.name);
        const b = qual(path, name);
        error(input, {
          code: 'SIG_TYPE_DEF',
          message: `${input.sigName} says ${a} and ${b} are the same type, but ${input.strName} has ${a} = ${printType(stripAlias(first.body))} and ${b} = ${printType(stripAlias(actual.body))}`,
          detail: `${input.sigName} has a sharing constraint (sharing type ${a} = ${b}), so the structure must use one type for both.`,
          smlnj: `type sharing violation: ${a} # ${b}`,
        });
      } else if (actual.tycon !== null) {
        // One of the specs is matched by a datatype: the type keeps its name (X.t, not X.u).
        generative.add(spec.tycon.stamp);
      }
      return;
    }
    rho.set(spec.tycon.stamp, withoutOwnName(input, path, name, actual));
    named.set(spec.tycon.stamp, typeFnOf(actual));
    specName.set(spec.tycon.stamp, { path, name });
    if (actual.tycon !== null) generative.add(spec.tycon.stamp);
  });
  // Definitional types stand for their definitions (with the realisation put in).
  for (const stamp of defsInOrder(inst.defs)) {
    const def = inst.defs.get(stamp) as TypeDef;
    rho.set(stamp, { params: def.fn.params, body: realiseType(def.fn.body, rho) });
    named.set(stamp, { params: def.fn.params, body: realiseType(def.fn.body, named) });
  }

  // 2. Checks, in the order of the signature.
  // The structure's types that matched a definitional spec (`type t = int`, or a `where type`).
  const matchedDefs = new Map<number, TypeBinding>();
  const reported: Reported = { strDefs: new Set(), constructors: new Set(), sharing: [] };
  // Type specs the structure did not satisfy, by path, and the order of all of them.
  const failedTypes = new Set<string>();
  const typeOrder = new Map<string, number>();
  const check = (spec: StructureEnv, actual: StructureEnv, path: string[]): void => {
    for (const item of envOrder(spec)) {
      if (item.kind === 'type') {
        const s = spec.types.get(item.name) as TypeBinding;
        if (s.tycon !== null && arityFailed.has(s.tycon.stamp)) {
          ok = false;
          continue;
        }
        const a = actual.types.get(item.name);
        const typeOk = checkType(
          input,
          s,
          a,
          path,
          item.name,
          inst.defs,
          flexible,
          rho,
          broken,
          steps,
          reported,
        );
        if (typeOk && a && s.tycon !== null && inst.defs.has(s.tycon.stamp))
          matchedDefs.set(s.tycon.stamp, a);
        if (!typeOk) failedTypes.add(qual(path, item.name));
        typeOrder.set(qual(path, item.name), typeOrder.size);
        ok = typeOk && ok;
      } else if (item.kind === 'val') {
        const s = spec.values.get(item.name) as ValueBinding;
        ok =
          checkValue(input, s, actual, path, item.name, rho, named, broken, steps, reported) && ok;
      } else {
        const inner = actual.structures.get(item.name);
        const s = spec.structures.get(item.name) as StructureEnv;
        if (!inner) {
          ok = false;
          error(input, {
            code: 'SIG_MISSING_VALUE',
            message: `${input.strName} does not contain the structure ${qual(path, item.name)}, which ${input.sigName} requires`,
            detail: `${input.sigName} lists a structure ${item.name} inside, so ${input.strName} must define a structure with that name.`,
            smlnj: `unmatched structure specification: ${item.name}`,
          });
          steps.push({ kind: 'structure', path, name: item.name, ok: false });
          continue;
        }
        steps.push({ kind: 'structure', path, name: item.name, ok: true });
        check(s, inner, [...path, item.name]);
      }
    }
  };
  check(inst.body, str, []);
  // Specs a sharing made one type, which a `where type` on one of them (or
  // separate ones on both) defined: the structure's types must be the same.
  const pairs = [
    ...reported.sharing,
    ...(sigInfo(sig).sharingChecks ?? []).map(([p, q]): [string, string] => [
      p.join('.'),
      q.join('.'),
    ]),
  ];
  for (const pair of pairs) {
    const [p, q] = pair.sort((x, y) => (typeOrder.get(x) ?? 0) - (typeOrder.get(y) ?? 0));
    if (failedTypes.has(p as string) || failedTypes.has(q as string)) continue;
    const at = (path: string) => {
      const parts = path.split('.');
      return typeAtPath(str, parts.slice(0, -1), parts[parts.length - 1] as string);
    };
    const a = at(p as string);
    const b = at(q as string);
    if (!a || !b || typeFnEquals(typeFnOf(a), typeFnOf(b))) continue;
    error(input, {
      code: 'SIG_TYPE_DEF',
      message: `${input.sigName} says ${p} and ${q} are the same type, but ${input.strName} has ${p} = ${printType(stripAlias(a.body))} and ${q} = ${printType(stripAlias(b.body))}`,
      detail: `${input.sigName} has a sharing constraint (sharing type ${p} = ${q}), so the structure must use one type for both.`,
      smlnj: `type sharing violation: ${p} # ${q}`,
    });
  }
  ok = ok && input.diags.list.length === errorCount;

  // 3. The view through the signature.
  const view = buildView(input, inst.body, inst.defs, flexible, rho, generative, matchedDefs);

  // Express the realisation in terms of the signature's own stamps.
  const realisation = new Map<number, TypeFn>();
  for (const [orig, fn] of inst.realisation) {
    const fresh = etaTyCon(fn);
    const r = fresh ? rho.get(fresh.stamp) : undefined;
    if (!r || !fresh || !sig.flexible.includes(orig)) continue;
    const where = specName.get(fresh.stamp);
    const shown = r.body.tag !== 'var' && r.body.tag !== 'rigid' && r.body.alias !== undefined;
    // An argument written in place names its types `?.t`, but one that is a
    // plain type (`type t = string`) shows as that type everywhere: no name.
    const plain = input.argPath?.[0] === '?' && r.body.tag === 'con' && r.body.args.length === 0;
    if (input.argPath && where && !generative.has(fresh.stamp) && !shown && !plain)
      realisation.set(orig, {
        ...r,
        display: { name: where.name, path: [...input.argPath, ...where.path] },
      });
    else realisation.set(orig, r);
  }
  return { view, realisation, steps, ok };
}

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------

/** Errors already reported during one match, so they are not reported twice. */
interface Reported {
  /** `where S = T` definitions found not matched, by S's path. */
  readonly strDefs: Set<string>;
  /** Constructors reported missing with their datatype, by path (`E.C`). */
  readonly constructors: Set<string>;
  /** Type specs to compare once all are checked (a sharing whose type a `where type` defined). */
  readonly sharing: [string, string][];
}

function checkType(
  input: MatchInput,
  spec: TypeBinding,
  actual: TypeBinding | undefined,
  path: string[],
  name: string,
  defs: ReadonlyMap<number, TypeDef>,
  flexible: ReadonlyMap<number, TyCon>,
  /** Updated for a definition that stands for the structure's own type. */
  rho: Map<number, TypeFn>,
  broken: Set<number>,
  steps: MatchStep[],
  reported: Reported,
): boolean {
  const stamp = spec.tycon?.stamp;
  const params = spec.params.map((id): Type => ({ tag: 'var', id, eq: false, overload: null }));
  const step = (ok: boolean, unchecked = false): boolean => {
    steps.push({
      ...(unchecked && { unchecked }),
      kind: 'type',
      path,
      name,
      spec: spec.body,
      actual:
        actual && actual.params.length === spec.params.length ? realiseType(spec.body, rho) : null,
      found:
        actual && actual.params.length === spec.params.length
          ? applyParams(typeFnOf(actual), params)
          : null,
      specOrigin: spec.origin,
      actualOrigin: actual?.origin ?? null,
      ok,
    });
    return ok;
  };
  if (stamp !== undefined && broken.has(stamp)) return step(false);
  if (stamp === undefined || (!flexible.has(stamp) && !defs.has(stamp))) {
    // A type the signature already fixes (an abbreviation, or a replicated datatype):
    // the structure's type must be exactly that type.
    const want: TypeFn = { params: spec.params, body: realiseType(spec.body, rho) };
    if (!actual) {
      error(input, {
        code: 'SIG_MISSING_TYPE',
        message: `${input.strName} does not define the type ${qual(path, name)}, which ${input.sigName} requires`,
        detail: `${input.sigName} says type ${name} = ${printType(stripAlias(want.body))}, so the structure must define ${name}.`,
        smlnj: `unmatched type specification: ${name}`,
      });
      return step(false);
    }
    if (!typeFnEquals(want, typeFnOf(actual))) {
      error(input, {
        code: 'SIG_TYPE_DEF',
        message: `${input.strName} defines ${qual(path, name)} as ${printType(stripAlias(applyParams(typeFnOf(actual), params)))}, but ${input.sigName} says it is ${printType(stripAlias(applyParams(want, params)))}`,
        detail: `${input.sigName} fixes what ${name} is, so the structure's ${name} must be exactly that type.`,
        smlnj: `type ${name} does not match definitional specification`,
      });
      return step(false);
    }
    return step(true);
  }

  const def = defs.get(stamp);
  if (def?.at && def.at.join('.') !== qual(path, name)) {
    // Written abstract, but shared with a spec a `where type` defined: as in
    // SML/NJ, compared with the structure's type for that spec, at the end.
    reported.sharing.push([def.at.join('.'), qual(path, name)]);
    if (!actual) {
      error(input, {
        code: 'SIG_MISSING_TYPE',
        message: `${input.strName} does not define the type ${qual(path, name)}, which ${input.sigName} requires`,
        detail: `${input.sigName} lists ${specText(spec, name)}, so the structure must define a type named ${name}.`,
        smlnj: `unmatched type specification: ${name}`,
      });
      return step(false);
    }
    return step(true);
  }
  if (def) {
    if (!actual) {
      error(input, {
        code: 'SIG_MISSING_TYPE',
        message: `${input.strName} does not define the type ${qual(path, name)}, which ${input.sigName} requires`,
        detail: `${input.sigName} says type ${name} = ${printType(realiseType(def.fn.body, rho))}, so the structure must define ${name}.`,
        smlnj: `unmatched type specification: ${name}`,
      });
      return step(false);
    }
    if (mentionsAny(def.fn.body, broken) && actual.params.length === spec.params.length) {
      // Defined with a type that did not match (`type 'a entry = key * 'a`
      // after key failed): as in SML/NJ, not checked, and it stands for the
      // structure's own type, so values that mention it are still compared.
      rho.set(stamp, typeFnOf(actual));
      return step(true, true);
    }
    // With the realisation as it is now (an earlier definition may stand for the structure's type).
    const want: TypeFn = { params: def.fn.params, body: realiseType(def.fn.body, rho) };
    if (!typeFnEquals(want, typeFnOf(actual))) {
      // Values whose specs mention this type are not checked again (SML/NJ reports only this).
      broken.add(stamp);
      if (def.strDef) {
        // Defined by `where S = T`: SML/NJ reports S once, however many of its types differ.
        const s = def.strDef;
        const key = s.path.join('.');
        if (reported.strDefs.has(key)) return step(false);
        reported.strDefs.add(key);
        const q = qual(path, name);
        error(input, {
          code: 'SIG_TYPE_DEF',
          message: `${input.strName}'s ${q} is ${printType(stripAlias(applyParams(typeFnOf(actual), params)))}, but ${input.sigName} says ${key} = ${s.target}, so ${q} must be ${s.target}.${name} (${printType(stripAlias(applyParams(want, params)))})`,
          detail: `where ${key} = ${s.target} means that every type ${key} specifies is the type of the same name in ${s.target}. A possible fix: make ${q} the same type as ${s.target}.${name}, or use ${s.target} itself for ${key}.`,
          smlnj: `structure def spec for ${s.path[s.path.length - 1]} not matched`,
        });
        return step(false);
      }
      const q = qual(path, name);
      error(input, {
        code: 'SIG_TYPE_DEF',
        message: `${input.strName} defines ${q} as ${printType(stripAlias(applyParams(typeFnOf(actual), params)))}, but ${input.sigName} says it is ${printType(stripAlias(applyParams(want, params)))}`,
        detail: `${input.sigName} fixes what ${name} is (type ${name} = ...), so the structure's ${name} must be exactly that type.`,
        smlnj: `type ${name} does not match definitional specification`,
      });
      return step(false);
    }
    return step(true);
  }

  if (!actual) return step(true);
  const fn = rho.get(stamp) as TypeFn;

  if (spec.constructors.length > 0) {
    // A datatype spec: the structure's type must be a datatype with the same constructors.
    if (actual.tycon === null || actual.constructors.length === 0) {
      error(input, {
        code: 'SIG_TYPE_DEF',
        message: `${input.sigName} says ${qual(path, name)} is a datatype, but in ${input.strName} it is not`,
        detail: `${input.sigName} lists datatype ${name} with constructors ${spec.constructors.join(', ')}, so the structure must declare ${name} with datatype and those constructors.`,
        smlnj: `type ${name} must be a datatype`,
      });
      for (const c of spec.constructors) missingConstructor(input, path, c, name, reported);
      return step(false);
    }
    const specOnly = spec.constructors.filter((c) => !actual.constructors.includes(c));
    const actualOnly = actual.constructors.filter((c) => !spec.constructors.includes(c));
    if (specOnly.length > 0 || actualOnly.length > 0) {
      const lines = [
        ...(specOnly.length > 0 ? [`constructors in spec only: ${specOnly.join(' ')}`] : []),
        ...(actualOnly.length > 0 ? [`constructors in actual only: ${actualOnly.join(' ')}`] : []),
      ];
      error(input, {
        code: 'SIG_TYPE_DEF',
        message: `${input.strName}'s datatype ${qual(path, name)} has different constructors from ${input.sigName}'s`,
        detail: `${input.sigName} lists ${spec.constructors.join(', ')}; ${input.strName} declares ${actual.constructors.join(', ')}. A datatype must have exactly the constructors its spec lists.`,
        smlnj: [
          `datatype ${name} does not match specification`,
          ...lines.map((l) => `   ${l}`),
        ].join('\n'),
      });
      for (const c of specOnly) missingConstructor(input, path, c, name, reported);
      return step(false);
    }
    return step(true);
  }

  const tc = flexible.get(stamp) as TyCon;
  if (tc.equality !== 'never' && !typeFnAdmitsEquality(fn)) {
    error(input, {
      code: 'SIG_TYPE_DEF',
      message: `${input.sigName} says ${qual(path, name)} is an equality type, but ${input.strName}'s ${name} is ${printType(applyParams(fn, params))}, which does not support =`,
      detail: `eqtype ${name} promises that values of type ${name} can be compared with =. Types such as real and function types do not support =.`,
      smlnj: `type ${name} must be an equality type`,
    });
    return step(false);
  }
  return step(true);
}

/**
 * "unmatched constructor specification: C", once per constructor. `datatype`
 * names the spec's datatype when the datatype check found it missing;
 * `other` is what the structure has under that name instead, if anything.
 */
function missingConstructor(
  input: MatchInput,
  path: readonly string[],
  c: string,
  datatype: string | null,
  reported: Reported,
  other?: ValueBinding,
): void {
  const key = qual(path, c);
  if (reported.constructors.has(key)) return;
  reported.constructors.add(key);
  const instead =
    other === undefined
      ? ''
      : ` Its ${c} is ${other.status === 'exn' ? 'an exception' : 'a value'}, not a datatype's constructor.`;
  error(input, {
    code: 'SIG_MISSING_VALUE',
    message: `${input.strName} has no constructor ${qual(path, c)}, which ${input.sigName} requires`,
    detail: datatype
      ? `${input.sigName}'s datatype ${datatype} has a constructor ${c}.`
      : `${input.sigName} lists a constructor ${c}, so the structure must have a datatype with that constructor.${instead}`,
    smlnj: `unmatched constructor specification: ${c}`,
  });
}

function checkValue(
  input: MatchInput,
  spec: ValueBinding,
  actualEnv: StructureEnv,
  path: string[],
  name: string,
  rho: Realisation,
  named: Realisation,
  broken: ReadonlySet<number>,
  steps: MatchStep[],
  reported: Reported,
): boolean {
  const actual = actualEnv.values.get(name);
  const realised = realiseScheme(spec.scheme, rho);
  const smlnjSpec = realiseScheme(spec.scheme, named);
  const step = (ok: boolean, failure?: 'kind' | 'type' | 'unchecked'): boolean => {
    steps.push({
      kind: 'value',
      path,
      name,
      status: spec.status,
      spec: spec.scheme,
      realised,
      actual: actual?.scheme ?? null,
      actualStatus: actual?.status ?? null,
      specOrigin: spec.origin,
      actualOrigin: actual?.origin ?? null,
      ok,
      ...(!ok && failure && { failure }),
    });
    return ok;
  };
  if (spec.status === 'con') {
    // SML/NJ reports a missing constructor even when its datatype did not
    // match (unless the datatype's error listed it already), but compares one
    // that is there only when the datatype matched.
    if (!actual || actual.status !== 'con' || reported.constructors.has(qual(path, name))) {
      missingConstructor(input, path, name, null, reported, actual);
      return step(false, actual && actual.status !== 'con' ? 'kind' : 'unchecked');
    }
    if (mentionsAny(spec.scheme.body, broken) || mentionsAny(realised.body, ERROR_TYPE))
      return step(false, 'unchecked');
    if (!sameScheme(actual.scheme, realised)) {
      valueTypeError(input, name, realised, actual.scheme, null, {
        spec: spec.origin,
        actual: actual.origin,
        smlnjSpec,
      });
      return step(false, 'type');
    }
    return step(true);
  }
  // A missing value, or a value where an exception is specified, is
  // reported even when its spec mentions a type that did not match.
  if (spec.status === 'exn' && (!actual || actual.status !== 'exn')) {
    missingException(input, spec, path, name, actual);
    return step(false, actual ? 'kind' : undefined);
  }
  if (!actual) {
    error(input, {
      code: 'SIG_MISSING_VALUE',
      message: `${input.strName} does not define ${qual(path, name)}, which ${input.sigName} requires`,
      detail: `${input.sigName} lists val ${name} : ${printScheme(spec.scheme)}, so every structure matching ${input.sigName} must define ${name}.${similarHint(name, actualEnv)}`,
      smlnj: `unmatched value specification: ${name}`,
    });
    return step(false);
  }
  // A spec mentioning a type that could not be matched was already reported.
  if (mentionsAny(spec.scheme.body, broken)) return step(false, 'unchecked');

  if (spec.status === 'exn') {
    if (!sameScheme(actual.scheme, realised)) {
      valueTypeError(input, name, realised, actual.scheme, null, {
        spec: spec.origin,
        actual: actual.origin,
        smlnjSpec,
      });
      return step(false, 'type');
    }
    return step(true);
  }
  const g = atLeastAsGeneral(actual.scheme, realised);
  if (!g.ok) {
    valueTypeError(input, name, realised, actual.scheme, g.failure, {
      written: spec.scheme,
      spec: spec.origin,
      actual: actual.origin,
      smlnjSpec,
    });
    return step(false, 'type');
  }
  return step(true);
}

/** "unmatched exception specification: E": the structure has no exception E. */
function missingException(
  input: MatchInput,
  spec: ValueBinding,
  path: readonly string[],
  name: string,
  actual: ValueBinding | undefined,
): void {
  const instead =
    actual === undefined
      ? ''
      : ` Its ${name} is ${actual.status === 'con' ? "a datatype's constructor" : 'an ordinary value'}, not an exception: only \`exception ${name}\` declares one.`;
  error(input, {
    code: 'SIG_MISSING_VALUE',
    message: `${input.strName} does not define the exception ${qual(path, name)}, which ${input.sigName} requires`,
    detail: `${input.sigName} lists exception ${name}${spec.scheme.body.tag === 'arrow' ? ` of ${printType(spec.scheme.body.from)}` : ''}, so the structure must declare that exception.${instead}`,
    smlnj: `unmatched exception specification: ${name}`,
  });
}

function valueTypeError(
  input: MatchInput,
  name: string,
  spec: Scheme,
  actual: Scheme,
  why: GeneralityFailure | null,
  origins: {
    spec: NodeId | null;
    actual: NodeId | null;
    written?: Scheme;
    /** The spec with the structure's own type names, for SML/NJ's text (`'a ?.S.t`). */
    smlnjSpec?: Scheme;
  },
): void {
  // SML/NJ's text names types as at the declaration, where the structure is
  // not bound yet: its own types print as `?.S.t` (or expanded, see display.ts).
  const smlnj = (lines: { spec: Scheme; actual: Scheme }): string =>
    [
      'value type in structure does not match signature spec',
      `    name: ${name}`,
      `  spec:   ${smlnjScheme(input, lines.spec)}`,
      `  actual: ${smlnjScheme(input, lines.actual)}`,
    ].join('\n');
  const smlnjSpec = origins.smlnjSpec ?? spec;
  // The spec mentions a type that already failed to match (its arity): say so.
  if (origins.written && mentionsAny(spec.body, ERROR_TYPE)) {
    error(input, {
      code: 'SIG_VALUE_TYPE',
      message: `${name} in ${input.strName} cannot match ${input.sigName}'s ${name} : ${printScheme(origins.written)}, because a type in it does not match (see the error above)`,
      detail: `${input.sigName}'s spec for ${name} uses a type that ${input.strName} defines with the wrong number of type parameters. Fixing that type is likely to fix this error too.`,
      smlnj: smlnj({ spec: smlnjSpec, actual }),
    });
    return;
  }
  // One namer for the spec and the parts of it named below, so 'a means the same 'a.
  const specNamer = schemeNamer(spec);
  const specText = printType(readable(spec.body), { namer: specNamer });
  const actualText = printScheme({ ...actual, body: readable(actual.body) });
  // The structure's value works only for some types where the signature promises every type.
  const lessGeneral = why?.kind === 'shape' && why.specific.tag === 'var' ? why : null;
  const suspects: Suspect[] = [];
  const at = (n: NodeId | null) => (n === null ? undefined : input.spanOf?.(n));
  const defSpan = at(origins.actual);
  const specSpan = at(origins.spec);
  // Usually the code is wrong rather than the signature, but both are possible.
  if (defSpan && origins.actual !== null)
    suspects.push({
      node: origins.actual,
      span: defSpan,
      score: 0.6,
      rationale: `The definition of ${name} in ${input.strName} may not do what ${input.sigName} describes.`,
    });
  if (specSpan && origins.spec !== null)
    suspects.push({
      node: origins.spec,
      span: specSpan,
      score: 0.4,
      rationale: `The spec of ${name} in ${input.sigName} may be written wrong.`,
    });
  const noEvidence = (summary: string) => ({ summary, steps: [] });
  error(input, {
    conflict: {
      expected: spec.body,
      actual: actual.body,
      expectedEvidence: noEvidence(`${input.sigName} says ${name} : ${specText}`),
      actualEvidence: noEvidence(`${input.strName} defines ${name} : ${actualText}`),
    },
    suspects,
    code: 'SIG_VALUE_TYPE',
    message: lessGeneral
      ? `${name} in ${input.strName} has type ${actualText}, which is less general than ${input.sigName}'s ${name} : ${specText}`
      : `${name} has type ${actualText} in ${input.strName}, but ${input.sigName} says ${specText}`,
    detail: lessGeneral
      ? `${input.sigName} promises ${name} : ${specText} for every ${lessGeneral.specific.tag === 'var' && lessGeneral.specific.eq ? 'equality type' : 'type'} ${printType(lessGeneral.specific, { namer: specNamer })}, but ${input.strName}'s ${name} only works when it is ${printType(lessGeneral.general)}. A possible fix: make ${name} polymorphic (remove the annotation or code that fixes the type), or, if ${name} is only meant for ${printType(lessGeneral.general)}, change the spec.`
      : generalityExplanation(name, specText, actualText, why, input.sigName),
    smlnj: smlnj({ spec: smlnjSpec, actual }),
  });
}

function smlnjScheme(input: MatchInput, s: Scheme): string {
  return input.env ? printSchemeIn(input.env, s) : printScheme(s);
}

function generalityExplanation(
  name: string,
  spec: string,
  actual: string,
  why: GeneralityFailure | null,
  sigName: string,
): string {
  const base = `${sigName} promises ${name} : ${spec}. The structure's ${name} must have that type, or a more general one that can be used at that type.`;
  if (!why) return base;
  switch (why.kind) {
    case 'shape':
      return `${base} Here the types differ: ${printType(why.general)} where ${sigName} needs ${printType(why.specific)}.`;
    case 'two-types':
      return `${base} ${actual} would have to be used with one type variable standing for both ${printType(why.first)} and ${printType(why.second)}.`;
    case 'equality':
      return `${base} ${actual} only works for equality types (''a), but ${sigName} allows ${printType(why.specific)}, which may not support =.`;
  }
}

// ---------------------------------------------------------------------------
// The view
// ---------------------------------------------------------------------------

function buildView(
  input: MatchInput,
  body: StructureEnv,
  defs: ReadonlyMap<number, TypeDef>,
  flexible: ReadonlyMap<number, TyCon>,
  rho: Realisation,
  generative: ReadonlySet<number>,
  matchedDefs: ReadonlyMap<number, TypeBinding>,
): StructureEnv {
  const phi = new Map<number, TypeFn>();
  const located = new Map<number, { path: string[]; name: string }>();
  walkTypes(body, [], (path, name, b) => {
    if (b.tycon && !located.has(b.tycon.stamp)) located.set(b.tycon.stamp, { path, name });
  });
  const newPath = input.mode === 'opaque' ? (input.opaquePath ?? input.path) : input.path;
  for (const [stamp, tc] of flexible) {
    const where = located.get(stamp) ?? { path: [], name: tc.name };
    const fullPath = [...input.path, ...where.path];
    const fn = rho.get(stamp);
    if (input.mode === 'opaque' || !fn) {
      const fresh: TyCon = {
        ...tc,
        name: where.name,
        stamp: input.supply.freshStamp(),
        path: input.opaquePath !== undefined ? newPath : [...newPath, ...where.path],
      };
      phi.set(
        stamp,
        tyconFn(
          fresh,
          tc.arity === 0 ? [] : Array.from({ length: tc.arity }, () => input.supply.freshVar()),
        ),
      );
    } else if (generative.has(stamp) || hasAlias(fn.body)) {
      // Through `:`, a type from elsewhere keeps its own name: a datatype or
      // abstract type (V.t, O.t), or another structure's abbreviation
      // (`structure S : ORD = IntOrd`: IntOrd.t).
      phi.set(stamp, fn);
    } else {
      phi.set(stamp, { ...fn, display: { name: where.name, path: fullPath } });
    }
  }
  // Definitions as seen through the view: in terms of the view's types (for
  // `:>`, the new abstract ones), not the structure's.
  for (const stamp of defsInOrder(defs)) {
    const def = defs.get(stamp) as TypeDef;
    const where = located.get(stamp);
    const actual =
      input.mode === 'transparent' || input.inFunctor ? matchedDefs.get(stamp) : undefined;
    if (actual && where) {
      // Through `:` (or anywhere in a functor body), the structure's own type,
      // named as for an abstract type above.
      const own = withoutOwnName(input, where.path, where.name, actual);
      const fullPath = [...input.path, ...where.path];
      phi.set(
        stamp,
        actual.tycon !== null || hasAlias(own.body)
          ? own
          : { ...own, display: { name: where.name, path: fullPath } },
      );
      continue;
    }
    const fn: TypeFn = { params: def.fn.params, body: realiseType(def.fn.body, phi) };
    // Through `:>`, SML/NJ names a defined type by the new structure (`R.t`),
    // except one `where S = T` defined, which stays T's type (`IntItem.t`).
    phi.set(
      stamp,
      where && !def.strDef
        ? { ...fn, display: { name: where.name, path: [...newPath, ...where.path] } }
        : fn,
    );
  }
  const view = (env: StructureEnv): StructureEnv =>
    mapEnv(env, {
      value: (v) => ({ ...v, scheme: realiseScheme(v.scheme, phi) }),
      type: (t) => {
        const body = realiseType(t.body, phi);
        const isAbbrev =
          (body.tag !== 'var' && body.tag !== 'rigid' && body.alias !== undefined) ||
          t.tycon === null ||
          // A datatype spec a `where type` defined is that type, not a datatype.
          defs.get(t.tycon.stamp)?.datatype === true;
        const tycon = isAbbrev ? null : etaTyCon({ params: t.params, body });
        return { ...t, body, tycon, constructors: tycon === null ? [] : t.constructors };
      },
      structure: (s) => view(s),
    });
  return view(body);
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const hasAlias = (t: Type): boolean =>
  t.tag !== 'var' && t.tag !== 'rigid' && t.alias !== undefined;

/**
 * What a structure's type stands for, without the structure's own name for
 * it (`S.t` would explain nothing in a message, and the view gives it the
 * signature's name). Another structure's name (`IntOrd.t`) stays.
 */
function withoutOwnName(
  input: MatchInput,
  path: readonly string[],
  name: string,
  actual: TypeBinding,
): TypeFn {
  // An argument written in place (argPath `?`) was elaborated without a name.
  const home = input.argPath && input.argPath[0] !== '?' ? input.argPath : input.path;
  const own = [...home, ...path];
  const a = hasAlias(actual.body) ? (actual.body as { alias?: TypeAlias }).alias : undefined;
  const body =
    a !== undefined && a.name === name && a.path.join('.') === own.join('.')
      ? stripAlias(actual.body)
      : actual.body;
  return { params: actual.params, body };
}

function walkTypes(
  env: StructureEnv,
  path: string[],
  f: (path: string[], name: string, b: TypeBinding) => void,
): void {
  for (const [name, b] of env.types) f(path, name, b);
  for (const [name, s] of env.structures) walkTypes(s, [...path, name], f);
}

function structureAt(env: StructureEnv, path: readonly string[]): StructureEnv | undefined {
  let s: StructureEnv | undefined = env;
  for (const p of path) s = s?.structures.get(p);
  return s;
}

const ERROR_TYPE: ReadonlySet<number> = new Set([ERROR_STAMP]);

function mentionsAny(t: Type, stamps: ReadonlySet<number>): boolean {
  if (stamps.size === 0) return false;
  let found = false;
  forEachTyCon(t, (c) => {
    if (stamps.has(c.stamp)) found = true;
  });
  return found;
}

/** A type function applied to the given parameters, without its display name. */
function applyParams(fn: TypeFn, params: readonly Type[]): Type {
  const sub = new Map<TyVarId, Type>();
  fn.params.forEach((p, i) => {
    const a = params[i];
    if (a) sub.set(p, a);
  });
  return substVars(fn.body, sub);
}

const qual = (path: readonly string[], name: string): string => [...path, name].join('.');

function specText(spec: TypeBinding, name: string): string {
  const params = spec.params.length;
  const ps =
    params === 0
      ? ''
      : params === 1
        ? "'a "
        : `(${["'a", "'b", "'c", "'d"].slice(0, params).join(',')}) `;
  return `type ${ps}${name}`;
}

/** " It defines popp; possibly a misspelling of pop." when a defined name is one or two edits away. */
function similarHint(name: string, env: StructureEnv): string {
  const close = [...env.values.keys()].filter(
    (n) => n !== name && editDistance(n, name) <= Math.min(2, Math.floor(name.length / 2)),
  );
  if (close.length === 0) return '';
  return ` It defines ${close.join(', ')}; possibly a misspelling of ${name}.`;
}

function editDistance(a: string, b: string): number {
  const d: number[] = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0] as number;
    d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = d[j] as number;
      d[j] = Math.min(
        (d[j] as number) + 1,
        (d[j - 1] as number) + 1,
        prev + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      prev = tmp;
    }
  }
  return d[b.length] as number;
}

function error(
  input: MatchInput,
  d: {
    code: Parameters<Diagnostics['add']>[0]['code'];
    message: string;
    detail: string;
    smlnj: string;
    conflict?: Parameters<Diagnostics['add']>[0]['conflict'];
    suspects?: Parameters<Diagnostics['add']>[0]['suspects'];
  },
): void {
  input.diags.add({ ...d, span: input.span });
}

/** The print name of a signature for messages and for `structure X : NAME`. */
export function signatureName(sig: SignatureBinding): string | null {
  return sigInfo(sig).printName;
}
