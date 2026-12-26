/**
 * Static environments: what names mean at a point in the program.
 *
 * CONTRACT: built by inference for the core language and extended by
 * modules for structures, signatures and functors. Change only through
 * a "contract:" PR.
 *
 * Environments are persistent (immutable) values: extending one returns a new
 * one, so the UI can show the environment at any trace step.
 */
import type { NodeId } from './ast.js';
import type { Scheme, TyCon, Type, TyVarId } from './types.js';

/** What a value identifier is bound to. */
export interface ValueBinding {
  readonly scheme: Scheme;
  /** Variable, datatype constructor, or exception constructor (constructors can appear in patterns). */
  readonly status: 'var' | 'con' | 'exn';
  /** Where it was bound, or null for the Basis. */
  readonly origin: NodeId | null;
  /** For constructors: the datatype's constructor names, for exhaustiveness checking. */
  readonly siblings: readonly string[] | null;
}

/**
 * What a type identifier is bound to. A type abbreviation (`type 'a pair =
 * 'a * 'a`) is a type function: `params` are the variables bound in `body`.
 * A datatype or abstract type is a TyCon applied to its parameters.
 */
export interface TypeBinding {
  readonly params: readonly TyVarId[];
  readonly body: Type;
  /** Non-null when this name is a datatype or abstract type (not an abbreviation). */
  readonly tycon: TyCon | null;
  /** Constructor names, for datatypes. */
  readonly constructors: readonly string[];
  readonly origin: NodeId | null;
}

/** A structure's contents. */
export interface StructureEnv {
  readonly values: ReadonlyMap<string, ValueBinding>;
  readonly types: ReadonlyMap<string, TypeBinding>;
  readonly structures: ReadonlyMap<string, StructureEnv>;
  /**
   * Functors declared inside the structure (an SML/NJ extension: `structure
   * A = struct functor F (X : S) = ... end`); absent when there are none.
   */
  readonly functors?: ReadonlyMap<string, FunctorBinding>;
}

/** A signature: a structure environment plus the type names it leaves abstract. */
export interface SignatureBinding {
  readonly body: StructureEnv;
  /** Stamps of the TyCons that are flexible (abstract) in the signature. */
  readonly flexible: readonly number[];
  readonly origin: NodeId | null;
}

export interface FunctorBinding {
  readonly paramName: string | null;
  readonly param: SignatureBinding;
  readonly result: SignatureBinding;
  readonly origin: NodeId | null;
}

/** The full environment at a program point. */
export interface Env extends StructureEnv {
  readonly signatures: ReadonlyMap<string, SignatureBinding>;
  readonly functors: ReadonlyMap<string, FunctorBinding>;
  /** Fixity of infix identifiers in scope (the parser keeps its own copy). */
  readonly fixity: ReadonlyMap<string, { readonly assoc: 'left' | 'right'; readonly prec: number }>;
}

export const emptyStructureEnv: StructureEnv = {
  values: new Map(),
  types: new Map(),
  structures: new Map(),
};

export const emptyEnv: Env = {
  ...emptyStructureEnv,
  signatures: new Map(),
  functors: new Map(),
  fixity: new Map(),
};
