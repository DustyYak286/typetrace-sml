/**
 * The Basis signatures of SML/NJ's top level (INTEGER, LIST, TEXT_IO, ...),
 * built from the text in basis/signatures.ts, and the signature each Basis
 * structure shows when printed (`structure I = Int` prints `structure I :
 * INTEGER`).
 *
 * A spec that mentions a type the checker does not model (IntInf.int,
 * IO.buffer_mode, ...) is left out, as the Basis structures leave out the
 * values that need them; so is one a structure showing the signature does
 * not have (yet), so that each structure still matches its signature.
 */
import type { LongId, SigExp, Spec, TyExp } from '../contracts/ast.js';
import type { Env, SignatureBinding, StructureEnv } from '../contracts/env.js';
import { BASIS_SIGNATURES, STRUCTURE_SIGNATURES } from '../basis/signatures.js';
import { STRUCTURE_SPECS } from '../basis/structures.js';
import { parse } from '../parse/index.js';
import { Diagnostics } from './diag.js';
import { EnvBuilder, scopeOf, setOrder, type EnvItem } from './env.js';
import {
  elabSigExp,
  makeSignature,
  renameSignature,
  sigInfo,
  withoutOrigins,
} from './signature.js';
import type { Supply } from './supply.js';

/** The signature a Basis structure shows, by the structure. */
const SHOWN = new WeakMap<StructureEnv, SignatureBinding>();

/** The signature SML/NJ shows for a Basis structure, if it is one. */
export function basisSignatureOf(s: StructureEnv): SignatureBinding | undefined {
  return SHOWN.get(s);
}

/**
 * Stamps and type variable ids of the Basis signatures: negative, so they
 * never meet a program's (which count up) or the Basis's own type
 * constructors. Each use of a signature makes fresh copies anyway.
 */
function basisSupply(): Supply {
  let stamp = -1000;
  let v = -10_000_000;
  return { freshStamp: () => stamp--, freshVar: () => v-- };
}

/** `env` with the Basis signatures bound, and its structures given theirs. */
export function withBasisSignatures(env: Env): Env {
  // SML/NJ prints a Basis structure's contents in the order of its specs.
  for (const [path, specs] of Object.entries(STRUCTURE_SPECS)) {
    const s = structureAt(env, path.split('.'));
    if (s) setOrder(s, specs.flatMap(specItem));
  }
  const supply = basisSupply();
  const signatures = new Map(env.signatures);
  for (const b of BASIS_SIGNATURES) {
    const parsed = parse(`signature ${b.own} = sig ${b.specs} end`, 'basis.sig');
    const dec = parsed.program?.decs[0]?.dec;
    if (
      !dec ||
      dec.kind !== 'SignatureDec' ||
      parsed.diagnostics.some((d) => d.severity === 'error')
    )
      throw new Error(`basis: signature ${b.name} does not parse`);
    const sigExp = dec.bindings[0]?.sig as SigExp;
    const shownBy = Object.entries(STRUCTURE_SIGNATURES)
      .filter(([, x]) => x.sig === b.name && !x.unbound)
      .map(([path]) => structureAt(env, path.split('.')))
      .filter((x): x is StructureEnv => x !== undefined);
    const known = withoutUnknownTypes(withoutMissing(sigExp, shownBy), [], env);
    const diags = new Diagnostics();
    const sig = elabSigExp(known, scopeOf(env), { supply, diags });
    if (diags.list.length > 0)
      throw new Error(`basis: signature ${b.name}: ${diags.list[0]?.message}`);
    signatures.set(b.name, withoutOrigins(renameSignature(sig, b.own)));
  }
  for (const [path, shown] of Object.entries(STRUCTURE_SIGNATURES)) {
    const s = structureAt(env, path.split('.'));
    if (!s) continue;
    const sig = signatures.get(shown.sig);
    if (shown.unbound || !sig) {
      // A signature SML/NJ does not bind at top level: printed `NAME?`.
      SHOWN.set(
        s,
        makeSignature(
          new EnvBuilder().build(),
          [],
          {
            defs: new Map(),
            printName: shown.sig,
            sharing: [],
          },
          null,
        ),
      );
      continue;
    }
    // A refinement (`TEXT_IO where type ...`) is another signature of the same name.
    SHOWN.set(s, shown.refined ? renameSignature(sig, sigInfo(sig).printName) : sig);
  }
  return { ...env, signatures };
}

/** What a spec line of structures.ts binds (`val x : t`, `datatype t = A | B`, ...). */
function specItem(spec: string): EnvItem[] {
  let m: RegExpExecArray | null;
  if ((m = /^(?:val|exception) (\S+)/.exec(spec))) return [{ kind: 'val', name: m[1] as string }];
  if ((m = /^(?:type|eqtype|datatype) (?:\([^)]*\) |'\S+ )?(\S+)/.exec(spec)))
    return [{ kind: 'type', name: m[1] as string }];
  if ((m = /^structure (\S+)/.exec(spec))) return [{ kind: 'structure', name: m[1] as string }];
  return [];
}

function structureAt(env: Env, path: readonly string[]): StructureEnv | undefined {
  const [first, ...rest] = path;
  let s = first === undefined ? undefined : env.structures.get(first);
  for (const p of rest) s = s?.structures.get(p);
  return s;
}

// ---------------------------------------------------------------------------
// Leaving out specs the structures do not have
// ---------------------------------------------------------------------------

/** The signature without the values, exceptions and structures some of `structures` lack. */
function withoutMissing(sig: SigExp, structures: readonly StructureEnv[]): SigExp {
  if (sig.kind !== 'SigSigExp' || structures.length === 0) return sig;
  const everyHas = (name: string) => structures.every((s) => s.values.has(name));
  const specs: Spec[] = [];
  for (const spec of sig.specs) {
    if (spec.kind === 'ValSpec' || spec.kind === 'ExceptionSpec') {
      const items = spec.items.filter((i) => everyHas(i.name.name));
      if (items.length > 0) specs.push({ ...spec, items } as Spec);
    } else if (spec.kind === 'StructureSpec') {
      const items = spec.items.flatMap((i) => {
        const inner = structures.map((s) => s.structures.get(i.name.name));
        if (inner.some((x) => x === undefined)) return [];
        return [{ ...i, sig: withoutMissing(i.sig, inner as StructureEnv[]) }];
      });
      if (items.length > 0) specs.push({ ...spec, items });
    } else specs.push(spec);
  }
  return { ...sig, specs };
}

// ---------------------------------------------------------------------------
// Leaving out specs with types the checker does not model
// ---------------------------------------------------------------------------

/** The type and structure names a signature level specifies (for names inside it). */
interface Level {
  readonly types: Set<string>;
  readonly structures: Map<string, Level>;
}

function withoutUnknownTypes(sig: SigExp, outer: readonly Level[], env: Env): SigExp {
  if (sig.kind !== 'SigSigExp') return sig;
  const level: Level = { types: new Set(), structures: new Map() };
  const scope = [level, ...outer];
  const ok = (t: TyExp | null): boolean => t === null || typeKnown(t, scope, env);
  const specs: Spec[] = [];
  for (const spec of sig.specs) {
    switch (spec.kind) {
      case 'ValSpec': {
        const items = spec.items.filter((i) => ok(i.ty));
        if (items.length > 0) specs.push({ ...spec, items });
        break;
      }
      case 'ExceptionSpec': {
        const items = spec.items.filter((i) => ok(i.arg));
        if (items.length > 0) specs.push({ ...spec, items });
        break;
      }
      case 'TypeSpec': {
        const items = spec.items.filter((i) => ok(i.def));
        for (const i of items) level.types.add(i.name.name);
        if (items.length > 0) specs.push({ ...spec, items });
        break;
      }
      case 'EqTypeSpec':
        for (const i of spec.items) level.types.add(i.name.name);
        specs.push(spec);
        break;
      case 'DatatypeSpec': {
        for (const d of spec.bindings) level.types.add(d.name.name);
        const bindings = spec.bindings.filter((d) => d.constructors.every((c) => ok(c.arg)));
        for (const d of spec.bindings) if (!bindings.includes(d)) level.types.delete(d.name.name);
        if (bindings.length > 0) specs.push({ ...spec, bindings });
        break;
      }
      case 'DatatypeReplSpec':
        if (nameKnown(spec.from, scope, env)) {
          level.types.add(spec.name.name);
          specs.push(spec);
        }
        break;
      case 'StructureSpec': {
        const items = spec.items.map((i) => {
          const inner = withoutUnknownTypes(i.sig, scope, env);
          level.structures.set(i.name.name, levelOf(inner));
          return { ...i, sig: inner };
        });
        specs.push({ ...spec, items });
        break;
      }
      default:
        specs.push(spec);
    }
  }
  return { ...sig, specs };
}

/** The names a (filtered) `sig ... end` specifies. */
function levelOf(sig: SigExp): Level {
  const level: Level = { types: new Set(), structures: new Map() };
  if (sig.kind !== 'SigSigExp') return level;
  for (const spec of sig.specs) {
    if (spec.kind === 'TypeSpec' || spec.kind === 'EqTypeSpec')
      for (const i of spec.items) level.types.add(i.name.name);
    else if (spec.kind === 'DatatypeSpec')
      for (const d of spec.bindings) level.types.add(d.name.name);
    else if (spec.kind === 'DatatypeReplSpec') level.types.add(spec.name.name);
    else if (spec.kind === 'StructureSpec')
      for (const i of spec.items) level.structures.set(i.name.name, levelOf(i.sig));
  }
  return level;
}

function typeKnown(t: TyExp, scope: readonly Level[], env: Env): boolean {
  switch (t.kind) {
    case 'TyVarExp':
      return true;
    case 'TyConExp':
      return nameKnown(t.con, scope, env) && t.args.every((a) => typeKnown(a, scope, env));
    case 'TupleTyExp':
      return t.elems.every((e) => typeKnown(e, scope, env));
    case 'RecordTyExp':
      return t.fields.every((f) => typeKnown(f.ty, scope, env));
    case 'ArrowTyExp':
      return typeKnown(t.from, scope, env) && typeKnown(t.to, scope, env);
  }
}

/** Is the type name bound: by the signature (innermost level first), else in `env`? */
function nameKnown(id: LongId, scope: readonly Level[], env: Env): boolean {
  if (id.qualifiers.length === 0)
    return scope.some((l) => l.types.has(id.name)) || env.types.has(id.name);
  const [first, ...rest] = id.qualifiers as [string, ...string[]];
  for (const l of scope) {
    let s = l.structures.get(first);
    if (!s) continue;
    for (const q of rest) s = s?.structures.get(q);
    return s?.types.has(id.name) ?? false;
  }
  return structureAt(env, id.qualifiers)?.types.has(id.name) ?? false;
}
