/**
 * Libraries a program loads with `CM.make "path"`.
 *
 * In the SML/NJ REPL, `CM.make "lib/queue.cm"` compiles a library and adds
 * what it exports to the top-level environment, for the declarations after
 * it. The checker needs only the library's types, so a library here is the
 * signatures it declares and the structures it exports, each opaquely
 * ascribed one of those signatures. Such a structure is exactly the
 * signature's abstract instance, whatever its implementation: that is what
 * `structure Queue :> QUEUE = ...` gives. The checker has no libraries of
 * its own: `check` takes them in `options.libraries`.
 */
import type { LongId, StrDec } from '../contracts/ast.js';
import { initialEnv } from '../basis/initial.js';
import type { Env, SignatureBinding, StructureEnv } from '../contracts/env.js';
import { parse } from '../parse/index.js';
import { Diagnostics } from './diag.js';
import { lookupLongStructure, scopeOf } from './env.js';
import { abstractInstance, withoutOrigins } from './signature.js';
import { elabSignatureDec, type ModuleContext } from './structure.js';
import type { Supply } from './supply.js';

export interface Library {
  /** The library's signature declarations (`signature S = sig ... end`), as SML source. */
  readonly signatures: string;
  /** The structures it exports, in order, each with the signature it is ascribed with `:>`. */
  readonly structures: readonly { readonly name: string; readonly sig: string }[];
}

/** What loading a library binds at top level. */
interface Loaded {
  readonly signatures: ReadonlyMap<string, SignatureBinding>;
  readonly structures: ReadonlyMap<string, StructureEnv>;
}

/**
 * `env` extended with what loading `lib` binds: its signatures, then its
 * structures. Type constructors get fresh stamps from `supply` (the
 * program's). The library is elaborated in the initial environment, as CM
 * compiles it on its own, so the program's declarations cannot change it.
 */
export function loadLibrary(lib: Library, env: Env, supply: Supply): Env {
  return withLoaded(env, elabLibrary(lib, supply));
}

function withLoaded(env: Env, loaded: Loaded): Env {
  return {
    ...env,
    signatures: new Map([...env.signatures, ...loaded.signatures]),
    structures: new Map([...env.structures, ...loaded.structures]),
  };
}

function elabLibrary(lib: Library, supply: Supply): Loaded {
  const parsed = parse(lib.signatures, 'library.sig');
  if (!parsed.program || parsed.diagnostics.some((d) => d.severity === 'error'))
    throw new Error('a built-in library does not parse');
  const diags = new Diagnostics();
  const ctx: ModuleContext = {
    core: {
      elabDec: () => {
        throw new Error('a library signature has a core declaration');
      },
    },
    supply,
    diags,
  };
  const base = initialEnv();
  let sigEnv = base;
  for (const td of parsed.program.decs) {
    if (td.dec.kind !== 'SignatureDec')
      throw new Error('a library declares something other than a signature');
    const sigs = elabSignatureDec(td.dec, sigEnv, ctx);
    sigEnv = { ...sigEnv, signatures: new Map([...sigEnv.signatures, ...sigs]) };
  }
  if (diags.list.length > 0)
    throw new Error(`a built-in library does not elaborate: ${diags.list[0]?.message}`);

  // The library's own node ids mean nothing in the program being checked.
  const signatures = new Map<string, SignatureBinding>();
  for (const [name, sig] of sigEnv.signatures)
    if (base.signatures.get(name) !== sig) signatures.set(name, withoutOrigins(sig));
  const structures = new Map<string, StructureEnv>();
  for (const s of lib.structures) {
    const sig = signatures.get(s.sig);
    if (!sig) throw new Error(`a library exports ${s.name} : ${s.sig}, which it does not declare`);
    structures.set(s.name, abstractInstance(sig, supply, [s.name]).body);
  }
  return { signatures, structures };
}

/**
 * Libraries a program has loaded, by the program's supply (one per check).
 * CM.make of a library that has not changed binds the same structures again,
 * so values made after the first load keep their types (`int Queue.queue`).
 */
const LOADED = new WeakMap<Supply, Map<Library, Loaded>>();

function loadOnce(lib: Library, env: Env, supply: Supply): Env {
  let mine = LOADED.get(supply);
  if (!mine) LOADED.set(supply, (mine = new Map()));
  let loaded = mine.get(lib);
  if (!loaded) mine.set(lib, (loaded = elabLibrary(lib, supply)));
  return withLoaded(env, loaded);
}

/**
 * Libraries a program may load, by the last part of the path `CM.make` is
 * given (`lib/queue.cm` and `queue.cm` both load `queue.cm`).
 */
export type Libraries = ReadonlyMap<string, Library>;

const NO_LIBRARIES: Libraries = new Map();

/**
 * The environment after a top-level declaration that type checked: when it
 * is `CM.make "path"` of one of `libraries`, with the Basis's `CM`,
 * `env` with what the library binds; for `open A`, with the functors A
 * declares; otherwise `env` itself. Check calls this for every core
 * declaration, with its own supply.
 */
export function afterCmMake(
  dec: StrDec,
  env: Env,
  supply: Supply,
  libraries: Libraries = NO_LIBRARIES,
): Env {
  if (dec.kind === 'OpenDec') return withOpenedFunctors(dec.structures, env);
  const path = cmMakePath(dec);
  const lib = path === null ? undefined : libraries.get(path.split('/').pop() ?? path);
  // A program's own structure named CM loads nothing.
  const basisCM = env.structures.get('CM') === initialEnv().structures.get('CM');
  return lib && basisCM ? loadOnce(lib, env, supply) : env;
}

/**
 * A top-level `open A` is the core's, which binds A's values, types and
 * structures; a functor A declares (SML/NJ allows that) is bound here.
 */
function withOpenedFunctors(ids: readonly LongId[], env: Env): Env {
  const functors = new Map(env.functors);
  for (const id of ids) {
    const s = lookupLongStructure(scopeOf(env), id);
    if (s.ok) for (const [name, f] of s.value.functors ?? []) functors.set(name, f);
  }
  return functors.size === env.functors.size &&
    [...functors].every(([n, f]) => env.functors.get(n) === f)
    ? env
    : { ...env, functors };
}

/**
 * The path a top-level `CM.make "path"` loads (written `val _ = CM.make
 * "path"`, `val it = ...` or as a bare expression), or null for any other
 * declaration.
 */
export function cmMakePath(dec: StrDec): string | null {
  if (dec.kind !== 'ValDec' || dec.bindings.length !== 1) return null;
  const e = dec.bindings[0]?.exp;
  if (e?.kind !== 'AppExp' || e.fn.kind !== 'VarExp' || e.arg.kind !== 'ConstExp') return null;
  const f = e.fn.name;
  if (f.name !== 'make' || f.qualifiers.length !== 1 || f.qualifiers[0] !== 'CM') return null;
  if (e.arg.value.type !== 'string') return null;
  const text = e.arg.value.text;
  // Library paths have no escapes worth decoding; one would only make the path unknown.
  return text.length >= 2 && !text.includes('\\') ? text.slice(1, -1) : null;
}
