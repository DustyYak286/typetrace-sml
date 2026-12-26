/**
 * What the SML/NJ REPL prints for module declarations, for
 * `TopBinding.printed`:
 *
 *   signature ORD =
 *     sig
 *       type t
 *       val compare : t * t -> order
 *     end
 *   structure IntOrd : ORD
 *   structure S :
 *     sig
 *       type t = int
 *       val x : t
 *     end
 *   functor MaxFn(O: sig ... end) : sig ... end
 *
 * The layout follows SML/NJ's at its default line width; comparisons with
 * SML/NJ output should collapse whitespace (the oracle runs with a huge line
 * width, which changes only the spacing).
 */
import type {
  Env,
  SignatureBinding,
  StructureEnv,
  TypeBinding,
  ValueBinding,
} from '../contracts/env.js';
import { type Scheme, type TyCon, type Type, type TypeAlias } from '../contracts/types.js';
import { printType, TypeNamer } from '../types/print.js';
import { displayAliasPath, displayPath, schemeNamer, unnamedAliasPath } from './display.js';
import { envOrder, structureAtPath, typeAtPath } from './env.js';
import { applyTypeFn, etaTyCon, mapType, sameType, stripAlias, typeFnOf } from './semantics.js';
import { eqtypeSpecsOf, sigInfo, type TypeDef } from './signature.js';

/**
 * How to name type constructors while printing: `local` returns the path to
 * print for constructors that belong to the thing being printed (relative to
 * it), or null for outside ones, which get SML/NJ's names in `env`.
 */
interface Naming {
  readonly env: Env;
  readonly local: (tc: TyCon) => readonly string[] | null;
  /** The same for an abbreviation (`expanded` is the type it stands for here). */
  readonly localAlias: (alias: TypeAlias, expanded: Type) => readonly string[] | null;
  /** The naming inside a nested structure spec `name` (signatures name types relative to it). */
  readonly within?: (name: string) => Naming;
  /**
   * Whether a name (`string`, or `String.string` by its first structure)
   * means something of the printed signature or structure itself, so that
   * an outside type cannot be printed by it.
   */
  readonly shadowed?: (path: readonly string[], name: string) => boolean;
}

/** Does `env` (the printed structure or signature, at its levels `levels`) bind the start of this name? */
function bindsStart(
  levels: readonly StructureEnv[],
  path: readonly string[],
  name: string,
): boolean {
  return levels.some((l) =>
    path.length === 0 ? l.types.has(name) : l.structures.has(path[0] as string),
  );
}

function rename(t: Type, naming: Naming): Type {
  return mapType(t, (u) => {
    let v = u;
    if (v.tag === 'con') {
      const p = naming.local(v.con) ?? displayPath(naming.env, v.con);
      if (p !== v.con.path) v = { ...v, con: { ...v.con, path: p } };
    }
    if (v.tag !== 'var' && v.tag !== 'rigid' && v.alias !== undefined) {
      // Not one of the printed structure's or signature's own: the shortest
      // name that still means it where it is printed (`area` after `open Shapes`).
      const p =
        naming.localAlias(v.alias, v) ?? displayAliasPath(naming.env, v.alias, v, naming.shadowed);
      const alias = p === null ? v.alias : { ...v.alias, path: p };
      // An abbreviation nothing names (`?.t`) that only renames a type prints as that type.
      if (alias.path[0] === '?' && unnamedAliasPath(alias, v) === null) v = stripAlias(v);
      else if (alias !== v.alias) v = { ...v, alias };
    }
    return v;
  });
}

const typeText = (t: Type, naming: Naming, namer = new TypeNamer()): string =>
  printType(rename(t, naming), { namer });

function schemeText(s: Scheme, naming: Naming): string {
  return typeText(s.body, naming, schemeNamer(s));
}

/** `'a t`, `('a,'b) t`: a type name with its parameters, named in order. */
function typeHead(b: TypeBinding, name: string, namer: TypeNamer): string {
  const ps = b.params.map((id) => namer.name(id, false));
  if (ps.length === 0) return name;
  if (ps.length === 1) return `${ps[0]} ${name}`;
  return `(${ps.join(',')}) ${name}`;
}

/** The lines describing a structure environment's contents, in definition order. */
function specLines(
  env: StructureEnv,
  naming: Naming,
  opts: {
    nestedStructures: 'inline' | 'hidden';
    /** The `eqtype` specs, by path from the top (`t`, `A.t`). */
    eqtypes: ReadonlySet<string>;
    /** Where `env` is, inside the signature being printed. */
    at?: readonly string[];
    indent: string;
    /** Show a datatype from outside as `datatype t = datatype u` (signatures do). */
    replication?: boolean;
    /** Show every type as `type t` (a functor's result without a signature). */
    typesOnly?: boolean;
    /** Specs to show as written (`type u`) though a shared definition applies (by path). */
    abstract?: ReadonlySet<string>;
    /** The signature's definitional types (for datatype specs a `where type` defined). */
    defs?: ReadonlyMap<number, TypeDef>;
    /**
     * Name a datatype by its type constructor rather than by the name it is
     * bound to: SML/NJ prints a structure's `datatype u = datatype A.t` as
     * `datatype t = ...`.
     */
    datatypeOwnName?: boolean;
    /**
     * Datatypes a signature specified by replication: SML/NJ shows the
     * structure's as `datatype t = datatype 'a t = C | D of 'a`.
     */
    replicatedSpecs?: ReadonlySet<string> | undefined;
  },
): string[] {
  const lines: string[] = [];
  const shownCons = new Set<string>();
  for (const item of envOrder(env)) {
    if (item.kind === 'type') {
      const b = env.types.get(item.name) as TypeBinding;
      const namer = new TypeNamer();
      const ownName = opts.datatypeOwnName && b.tycon !== null && b.constructors.length > 0;
      const head = typeHead(b, ownName && b.tycon ? b.tycon.name : item.name, namer);
      const def = b.tycon === null ? undefined : opts.defs?.get(b.tycon.stamp);
      const at = [...(opts.at ?? []), item.name].join('.');
      if (opts.typesOnly) {
        for (const c of b.constructors) shownCons.add(c);
        lines.push(`type ${head}`);
      } else if (opts.abstract?.has(at)) {
        lines.push(`${opts.eqtypes.has(at) ? 'eqtype' : 'type'} ${head}`);
      } else if (def?.datatype) {
        for (const c of b.constructors) shownCons.add(c);
        lines.push(
          `datatype ${item.name} = datatype ${replicaHead(def.fn.body, item.name, naming)}`,
        );
      } else if (
        opts.replication &&
        b.tycon !== null &&
        b.constructors.length > 0 &&
        naming.local(b.tycon) === null
      ) {
        for (const c of b.constructors) shownCons.add(c);
        const p = displayPath(naming.env, b.tycon);
        lines.push(`datatype ${item.name} = datatype ${[...p, b.tycon.name].join('.')}`);
      } else if (b.tycon !== null && b.constructors.length > 0) {
        // SML/NJ lists constructors in alphabetical order.
        const cons = [...b.constructors].sort().map((c) => {
          shownCons.add(c);
          const v = env.values.get(c);
          const t = v?.scheme.body;
          if (t && t.tag === 'arrow') return `${c} of ${typeText(t.from, naming, namer)}`;
          return c;
        });
        lines.push(
          opts.replicatedSpecs?.has(item.name)
            ? `datatype ${b.tycon.name} = datatype ${head} = ${cons.join(' | ')}`
            : `datatype ${head} = ${cons.join(' | ')}`,
        );
      } else if (b.tycon !== null && isAbstract(b)) {
        lines.push(`${opts.eqtypes.has(at) ? 'eqtype' : 'type'} ${head}`);
      } else {
        lines.push(`type ${head} = ${typeText(stripAlias(b.body), naming, namer)}`);
      }
    } else if (item.kind === 'val') {
      const v = env.values.get(item.name) as ValueBinding;
      if (
        v.status === 'con' &&
        v.siblings &&
        v.siblings.some((s) => env.types.size > 0 && shownCons.has(s))
      )
        continue;
      if (v.status === 'exn') {
        const t = v.scheme.body;
        lines.push(
          t.tag === 'arrow'
            ? `exception ${item.name} of ${typeText(t.from, naming)}`
            : `exception ${item.name}`,
        );
      } else lines.push(`val ${item.name} : ${schemeText(v.scheme, naming)}`);
    } else if (item.kind === 'functor') {
      // A functor declared inside a structure (SML/NJ abbreviates its signature).
      lines.push(`functor ${item.name} : <fctsig>`);
    } else {
      const s = env.structures.get(item.name) as StructureEnv;
      if (opts.nestedStructures === 'hidden') lines.push(`structure ${item.name} : <sig>`);
      else {
        // SML/NJ shows one level of nesting; structures inside that print as <sig>.
        const inner = specLines(s, naming.within?.(item.name) ?? naming, {
          ...opts,
          at: [...(opts.at ?? []), item.name],
          nestedStructures: 'hidden',
          indent: opts.indent + '    ',
        });
        lines.push(`structure ${item.name} :`, ...block(inner, '  '));
      }
    }
  }
  return lines;
}

/**
 * How SML/NJ names the type a datatype spec was defined as by `where type`:
 * its type constructor alone (`int`, `list` for `'a list`, `Q.d`), by its
 * name only when that is the spec's name, `{1,2}` for a tuple.
 */
function replicaHead(t: Type, specName: string, naming: Naming): string {
  const shown = rename(t, naming);
  if (shown.tag === 'var' || shown.tag === 'rigid') return printType(shown);
  const head = shown.alias
    ? { path: shown.alias.path, name: shown.alias.name }
    : shown.tag === 'con'
      ? { path: shown.con.path, name: shown.con.name }
      : null;
  if (head) return head.name === specName ? head.name : [...head.path, head.name].join('.');
  if (shown.tag === 'record')
    return shown.fields.length === 0 ? 'unit' : `{${shown.fields.map((f) => f.label).join(',')}}`;
  return '?.->';
}

/** Is this binding an abstract type (`type t`), rather than an abbreviation (`type t = ...`)? */
function isAbstract(b: TypeBinding): boolean {
  return (
    b.tycon !== null &&
    b.body.tag === 'con' &&
    b.body.alias === undefined &&
    b.body.con.stamp === b.tycon.stamp
  );
}

/** `sig`, the indented lines, `end`, indented by `pad`. */
function block(lines: readonly string[], pad: string): string[] {
  return [`${pad}sig`, ...lines.map((l) => `${pad}  ${l}`), `${pad}end`];
}

/** `p` as seen from inside the nested structure spec at `at`: their common prefix dropped. */
function relativeTo(p: readonly string[], at: readonly string[]): readonly string[] {
  let i = 0;
  while (i < p.length && i < at.length && p[i] === at[i]) i++;
  return i === 0 ? p : p.slice(i);
}

/**
 * Constructors declared inside a signature (flexible or definitional), named
 * relative to it, and inside a nested structure spec relative to that
 * (`structure K : sig type t val compare : t * t -> order end`).
 */
function signatureNaming(sig: SignatureBinding, env: Env, at: readonly string[] = []): Naming {
  const local = new Set<number>(sig.flexible);
  for (const s of sigInfo(sig).defs.keys()) local.add(s);
  const here = at.length > 0 ? structureAtPath(sig.body, at) : undefined;
  return {
    env,
    local: (tc) => {
      if (!local.has(tc.stamp)) return null;
      // A type the nested spec has itself, though shared with another (`sharing A = B`).
      if (here?.types.get(tc.name)?.tycon?.stamp === tc.stamp) return [];
      return relativeTo(tc.path, at);
    },
    localAlias: (a, expanded) => {
      // One of the signature's own abbreviations, named relative to where it is printed.
      const own = typeAtPath(sig.body, a.path, a.name);
      const same =
        own !== undefined &&
        own.params.length === a.args.length &&
        sameType(stripAlias(applyTypeFn(typeFnOf(own), a.args)), stripAlias(expanded));
      return same ? relativeTo(a.path, at) : null;
    },
    within: (name) => signatureNaming(sig, env, [...at, name]),
    shadowed: (p, n) =>
      bindsStart(
        at
          .map((_x, k) => structureAtPath(sig.body, at.slice(0, k + 1)))
          .concat([sig.body])
          .filter((e): e is StructureEnv => e !== undefined),
        p,
        n,
      ),
  };
}

/** Names relative to a structure at `path`: its own types print without the prefix. */
function structureNaming(
  path: readonly string[],
  env: Env,
  extraLocal?: (tc: TyCon) => boolean,
): Naming {
  const strip = (p: readonly string[]): readonly string[] | null =>
    path.length > 0 && p.length >= path.length && path.every((x, i) => p[i] === x)
      ? p.slice(path.length)
      : null;
  return {
    env,
    local: (tc) => strip(tc.path) ?? (extraLocal?.(tc) ? tc.path : null),
    localAlias: (a) => strip(a.path),
  };
}

/**
 * The name SML/NJ prints for a structure's signature: the signature's own
 * name, with `?` when that name no longer refers to the same signature
 * where it is printed (shadowed, never bound, as for LIST_2015, or a `where
 * type` refinement of it: `ORD?`). Null for a signature without a name.
 */
export function signatureNameIn(sig: SignatureBinding, env: Env): string | null {
  const own = sigInfo(sig).printName;
  if (own === null) return null;
  const base = own.endsWith('?') ? own.slice(0, -1) : own;
  return env.signatures.get(base) === sig ? base : `${base}?`;
}

/** The name a signature declaration prints, `signature NAME = ...`: the signature's own. */
export function signatureOwnName(sig: SignatureBinding, bound: string): string {
  const own = sigInfo(sig).printName;
  return own === null ? bound : own.endsWith('?') ? own.slice(0, -1) : own;
}

/** `signature NAME = sig ... end`. */
export function printSignatureDec(name: string, sig: SignatureBinding, env: Env): string {
  const naming = signatureNaming(sig, env);
  const lines = specLines(sig.body, naming, {
    nestedStructures: 'inline',
    eqtypes: eqtypeSpecsOf(sig),
    indent: '',
    replication: true,
    defs: sigInfo(sig).defs,
  });
  return [`signature ${name} =`, ...block([...lines, ...sharingLines(sig)], '  ')].join('\n');
}

/** A signature's `sharing` constraints as SML/NJ prints them (names in reverse). */
function sharingLines(sig: SignatureBinding): string[] {
  return sigInfo(sig).sharing.map(
    (s) => `sharing ${s.structures ? '' : 'type '}${[...s.names].reverse().join(' = ')}`,
  );
}

/**
 * `structure NAME : SIG` when it was ascribed a named signature (SML/NJ then
 * prints only the name), otherwise the full contents.
 */
export function printStructureDec(
  name: string,
  view: StructureEnv,
  env: Env,
  opts: {
    /** The name to print after the colon, as is. */
    sigName?: string | null;
    /** The signature it was ascribed (or its functor's result was): printed by name if it has one. */
    sig?: SignatureBinding | null | undefined;
    path?: readonly string[];
    /**
     * A functor's parameter types, named as in the functor's declaration: by
     * the parameter's name and the type's own (`O.t`, even for `O.A.t`), or
     * the type's name alone for `functor F (specs)` (`formalPath` []).
     */
    formal?: ReadonlySet<number> | undefined;
    formalPath?: readonly string[] | null | undefined;
    /** For a functor application, the functor's result: its own types are named in it. */
    functorResult?: FunctorResult | undefined;
    /** Types its signature specified by replication (see StructureInfo.replicated). */
    replicated?: ReadonlySet<string> | undefined;
  } = {},
): string {
  const sigName = opts.sigName ?? (opts.sig ? signatureNameIn(opts.sig, env) : null);
  if (sigName) return `structure ${name} : ${sigName}`;
  const formal = opts.formal;
  const own = reachableNaming(structureNaming(opts.path ?? [name], env), view, opts.path ?? [name]);
  const formalPath = opts.formalPath;
  const structural: Naming = formal
    ? {
        ...own,
        local: (tc) =>
          formal.has(tc.stamp)
            ? formalPath === undefined
              ? tc.path
              : (formalPath ?? [])
            : own.local(tc),
      }
    : own;
  const base = opts.functorResult ? resultNaming(opts.functorResult, structural) : structural;
  // A type `:>` made, which no name outside reaches (`?.E.t`), is named from
  // where it is in the structure (`E.t`).
  const located = new Map<number, readonly string[]>();
  const locate = (e: StructureEnv, path: readonly string[]): void => {
    for (const t of e.types.values())
      if (t.tycon !== null && !located.has(t.tycon.stamp)) located.set(t.tycon.stamp, path);
    for (const [n, s] of e.structures) locate(s, [...path, n]);
  };
  locate(view, []);
  const naming: Naming = {
    ...base,
    local: (tc) =>
      (displayPath(env, tc)[0] === '?' ? located.get(tc.stamp) : undefined) ?? base.local(tc),
    shadowed: (p, n) => bindsStart([view], p, n),
  };
  const lines = specLines(view, naming, {
    nestedStructures: 'hidden',
    eqtypes: new Set(),
    indent: '',
    datatypeOwnName: true,
    replicatedSpecs: opts.replicated,
  });
  if (lines.length === 0) return `structure ${name} : sig end`;
  return [`structure ${name} :`, ...block(lines, '  ')].join('\n');
}

/**
 * A functor's result, for printing it and the structures applying it makes:
 * the types the body makes (`generative`), named in values by their place in
 * the result. Without a result signature SML/NJ prefixes that place with the
 * body's own name, `<resultStr>` (`val c : <resultStr>.u`).
 */
export interface FunctorResult {
  readonly body: StructureEnv;
  readonly generative: ReadonlySet<number>;
  readonly hasSignature: boolean;
  /**
   * For a functor declared in another functor's body: the types the outer
   * functor's body made, by their place in it. SML/NJ names them
   * `<resultStr>.d` (`<resultStr>.S.e`) in what the inner functor makes.
   */
  readonly outer?: ReadonlyMap<number, readonly string[]>;
}

function resultNaming(r: FunctorResult, base: Naming): Naming {
  const prefix = r.hasSignature ? [] : ['<resultStr>'];
  return {
    ...base,
    local: (tc) => {
      const outer = r.outer?.get(tc.stamp);
      if (outer) return ['<resultStr>', ...outer];
      return r.generative.has(tc.stamp) ? [...prefix, ...tc.path] : base.local(tc);
    },
    localAlias: (a, expanded) => {
      if (r.hasSignature) return base.localAlias(a, expanded);
      // An abbreviation the body declares.
      const b = structureAtPath(r.body, a.path)?.types.get(a.name);
      const same =
        b !== undefined &&
        b.params.length === a.args.length &&
        sameType(stripAlias(applyTypeFn(typeFnOf(b), a.args)), stripAlias(expanded));
      return same ? [...prefix, ...a.path] : base.localAlias(a, expanded);
    },
  };
}

/**
 * Names relative to a structure only for the types it binds (`t`, also one
 * it got by `open`); one of its types that no name reaches, hidden in
 * `local` or shadowed, is printed as SML/NJ does: `?.A.t`, or expanded if
 * it only renames a type (`int`).
 */
function reachableNaming(base: Naming, view: StructureEnv, path: readonly string[]): Naming {
  const relative = (p: readonly string[]): readonly string[] | null =>
    p.length >= path.length && path.every((x, i) => p[i] === x) ? p.slice(path.length) : null;
  const sameAlias = (b: TypeBinding | undefined, a: TypeAlias, expanded: Type): boolean =>
    b !== undefined &&
    b.params.length === a.args.length &&
    sameType(stripAlias(applyTypeFn(typeFnOf(b), a.args)), stripAlias(expanded));
  return {
    ...base,
    local: (tc) => {
      // A type the structure binds under its name, also one got by `open`: `color`.
      const own = view.types.get(tc.name);
      if (own && etaTyCon(typeFnOf(own))?.stamp === tc.stamp) return [];
      const rel = relative(tc.path);
      if (rel === null) return base.local(tc);
      const b = structureAtPath(view, rel)?.types.get(tc.name);
      return b?.tycon?.stamp === tc.stamp ? rel : null;
    },
    localAlias: (a, expanded) => {
      if (sameAlias(view.types.get(a.name), a, expanded)) return [];
      const rel = relative(a.path);
      if (rel === null) return base.localAlias(a, expanded);
      return sameAlias(structureAtPath(view, rel)?.types.get(a.name), a, expanded)
        ? rel
        : ['?', ...a.path];
    },
  };
}

/** `functor NAME(X: sig ... end) : sig ... end`. */
export function printFunctorDec(
  name: string,
  paramName: string | null,
  param: SignatureBinding,
  result: StructureEnv,
  env: Env,
  /** The signature the result was ascribed: SML/NJ prints it instead of the body's contents. */
  resultSig: SignatureBinding | null = null,
  /** The types the body makes (each application makes them anew). */
  generative: ReadonlySet<number> = new Set(),
): string {
  const paramStamps = new Set(param.flexible);
  const pNaming = signatureNaming(param, env);
  const paramLines = [
    ...specLines(
      param.body,
      structureNaming(paramName ? [paramName] : [], env, (tc) => pNaming.local(tc) !== null),
      {
        // SML/NJ abbreviates structures inside a functor parameter.
        nestedStructures: 'hidden',
        eqtypes: eqtypeSpecsOf(param),
        indent: '',
        abstract: sigInfo(param).printedAbstract,
        replication: true,
      },
    ),
    ...sharingLines(param),
  ];
  // SML/NJ names the parameter's types in the result by the parameter's name
  // and the type's own name only (X.t, even for X.A.t), or the name alone for
  // the `functor F (specs)` form.
  const base = structureNaming([], env, (tc) => tc.path.length > 0);
  // Types the result declares (or makes abstract with :>) are named relative to it.
  const own = new Map<number, readonly string[]>();
  const collect = (e: StructureEnv, path: readonly string[]): void => {
    for (const b of e.types.values())
      if (b.tycon && !own.has(b.tycon.stamp)) own.set(b.tycon.stamp, path);
    for (const [n, inner] of e.structures) collect(inner, [...path, n]);
  };
  collect(result, []);
  const ownNaming: Naming = {
    ...base,
    local: (tc) =>
      paramStamps.has(tc.stamp)
        ? paramName
          ? [paramName]
          : []
        : (own.get(tc.stamp) ?? base.local(tc)),
  };
  // Without a result signature, SML/NJ shows each type of the body as `type
  // t` and names it in values as <resultStr>.t.
  const resNaming = resultSig
    ? ownNaming
    : resultNaming({ body: result, generative, hasSignature: false }, ownNaming);
  const sigNaming = resultSig ? signatureNaming(resultSig, env) : null;
  const resLines = sigNaming
    ? specLines(
        (resultSig as SignatureBinding).body,
        { ...resNaming, local: (tc) => sigNaming.local(tc) ?? resNaming.local(tc) },
        {
          nestedStructures: 'hidden',
          eqtypes: eqtypeSpecsOf(resultSig as SignatureBinding),
          indent: '',
          replication: true,
          defs: sigInfo(resultSig as SignatureBinding).defs,
        },
      )
    : specLines(result, resNaming, {
        nestedStructures: 'hidden',
        eqtypes: new Set(),
        indent: '',
        typesOnly: true,
      });
  // The `functor F (specs)` form has no parameter name; SML/NJ shows <param>.
  const p = `${paramName ?? '<param>'}: `;
  const sigText = (ls: string[]) =>
    ls.length === 0 ? 'sig end' : ['sig', ...ls.map((l) => `  ${l}`), 'end'].join('\n');
  return `functor ${name}(${p}${sigText(paramLines)}) : ${sigText(resLines)}`;
}
