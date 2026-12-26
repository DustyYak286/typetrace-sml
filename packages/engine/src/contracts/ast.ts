/**
 * Abstract syntax of Standard ML '97 (core language and modules).
 *
 * CONTRACT: produced by the parser, consumed by inference,
 * error explanation, modules and the web UI. Change only
 * through a "contract:" PR (see CONTRIBUTING.md).
 *
 * Design rules
 * - Every node has a unique `id` (assigned by the parser, dense from 0) and a
 *   `span`. Trace lines, constraints and diagnostics point at nodes by id; the
 *   UI maps ids back to spans for highlighting.
 * - Infix applications are resolved by the parser (fixity declarations
 *   included) but kept as `InfixApp` / `InfixConPat` nodes, so messages can say
 *   "the left operand of +" instead of talking about tuples.
 * - Derived forms are kept when students write them (tuples, lists, if,
 *   andalso, orelse, sequences, fun clauses). Inference handles them directly;
 *   nothing is desugared before the trace is built.
 * - The parser cannot tell a variable from a constructor in patterns
 *   (`x` vs `Empty`). Both arrive as `VarPat`; inference resolves them against
 *   the environment.
 */
import type { Span } from './span.js';

export type NodeId = number;

interface Node {
  readonly id: NodeId;
  readonly span: Span;
}

/** An identifier occurrence, possibly qualified: `map`, `List.map`, `Int.+`. */
export interface LongId extends Node {
  readonly kind: 'LongId';
  /** Structure path, outermost first. Empty for an unqualified name. */
  readonly qualifiers: readonly string[];
  readonly name: string;
}

/** A bare identifier with its own span (binding occurrences, labels). */
export interface Ident extends Node {
  readonly kind: 'Ident';
  readonly name: string;
}

// ---------------------------------------------------------------------------
// Special constants
// ---------------------------------------------------------------------------

export type SConKind = 'int' | 'word' | 'real' | 'string' | 'char';

export interface SCon {
  readonly type: SConKind;
  /** Exactly as written, e.g. "~3", "0wx1F", "3.0e~2", "\"a\\n\"", "#\"a\"". */
  readonly text: string;
}

// ---------------------------------------------------------------------------
// Type expressions (what users write in annotations and declarations)
// ---------------------------------------------------------------------------

export type TyExp = TyVarExp | TyConExp | TupleTyExp | RecordTyExp | ArrowTyExp;

/** `'a` or `''a` (equality type variable). `name` includes the quotes. */
export interface TyVarExp extends Node {
  readonly kind: 'TyVarExp';
  readonly name: string;
}

/** `int`, `'a list`, `(int, string) forkTree`, `Seq.t`. */
export interface TyConExp extends Node {
  readonly kind: 'TyConExp';
  readonly args: readonly TyExp[];
  readonly con: LongId;
}

/** `int * string`. Always 2 or more elements. */
export interface TupleTyExp extends Node {
  readonly kind: 'TupleTyExp';
  readonly elems: readonly TyExp[];
}

/** `{name : string, age : int}`. */
export interface RecordTyExp extends Node {
  readonly kind: 'RecordTyExp';
  readonly fields: readonly { readonly label: Ident; readonly ty: TyExp }[];
}

export interface ArrowTyExp extends Node {
  readonly kind: 'ArrowTyExp';
  readonly from: TyExp;
  readonly to: TyExp;
}

// ---------------------------------------------------------------------------
// Patterns
// ---------------------------------------------------------------------------

export type Pat =
  | WildPat
  | ConstPat
  | VarPat
  | RecordPat
  | TuplePat
  | ListPat
  | ConAppPat
  | InfixConPat
  | AnnotPat
  | AsPat;

export interface WildPat extends Node {
  readonly kind: 'WildPat';
}

export interface ConstPat extends Node {
  readonly kind: 'ConstPat';
  readonly value: SCon;
}

/** A variable or a nullary constructor (`x`, `Empty`, `nil`, `true`). */
export interface VarPat extends Node {
  readonly kind: 'VarPat';
  readonly name: LongId;
  /** Written with `op`, as in `op ::`. */
  readonly opPrefixed: boolean;
}

/** `{name, age = a, ...}`. Field punning (`{name}`) is expanded by the parser. */
export interface RecordPat extends Node {
  readonly kind: 'RecordPat';
  readonly fields: readonly { readonly label: Ident; readonly pat: Pat }[];
  /** True when the pattern ends with `...` (a flexible record). */
  readonly flexible: boolean;
}

/** `(p1, p2, ...)`. Zero elements is `()`; one element never occurs (that is parentheses). */
export interface TuplePat extends Node {
  readonly kind: 'TuplePat';
  readonly elems: readonly Pat[];
}

/** `[p1, p2]`, or `#[p1, p2]` when `vector` is set. */
export interface ListPat extends Node {
  readonly kind: 'ListPat';
  readonly elems: readonly Pat[];
  /**
   * Written `#[p1, p2]`: SML/NJ's vector pattern, matching a vector of
   * exactly these elements (type `t vector`, not `t list`).
   */
  readonly vector?: boolean;
}

/** `Node (l, x, r)`, `SOME x`. */
export interface ConAppPat extends Node {
  readonly kind: 'ConAppPat';
  readonly con: LongId;
  readonly opPrefixed: boolean;
  readonly arg: Pat;
}

/** `x :: xs`, or any constructor declared infix. */
export interface InfixConPat extends Node {
  readonly kind: 'InfixConPat';
  readonly op: LongId;
  readonly left: Pat;
  readonly right: Pat;
}

/** `(p : ty)`. */
export interface AnnotPat extends Node {
  readonly kind: 'AnnotPat';
  readonly pat: Pat;
  readonly ty: TyExp;
}

/** `x as p` (optionally `x : ty as p`). */
export interface AsPat extends Node {
  readonly kind: 'AsPat';
  readonly name: Ident;
  readonly ty: TyExp | null;
  readonly pat: Pat;
}

// ---------------------------------------------------------------------------
// Expressions
// ---------------------------------------------------------------------------

export type Exp =
  | ConstExp
  | VarExp
  | RecordExp
  | TupleExp
  | ListExp
  | SelectorExp
  | SeqExp
  | LetExp
  | AppExp
  | InfixAppExp
  | AnnotExp
  | AndalsoExp
  | OrelseExp
  | HandleExp
  | RaiseExp
  | IfExp
  | WhileExp
  | CaseExp
  | FnExp;

export interface ConstExp extends Node {
  readonly kind: 'ConstExp';
  readonly value: SCon;
}

/** A value identifier: variable, constructor or exception constructor. */
export interface VarExp extends Node {
  readonly kind: 'VarExp';
  readonly name: LongId;
  readonly opPrefixed: boolean;
}

export interface RecordExp extends Node {
  readonly kind: 'RecordExp';
  readonly fields: readonly { readonly label: Ident; readonly exp: Exp }[];
}

/** `(e1, e2, ...)`. Zero elements is `()`. */
export interface TupleExp extends Node {
  readonly kind: 'TupleExp';
  readonly elems: readonly Exp[];
}

/** `[e1, e2]`, or `#[e1, e2]` when `vector` is set. */
export interface ListExp extends Node {
  readonly kind: 'ListExp';
  readonly elems: readonly Exp[];
  /**
   * Written `#[e1, e2]`: SML/NJ's vector expression, of type `t vector`
   * (not `t list`).
   */
  readonly vector?: boolean;
}

/** `#label` (e.g. `#1`, `#name`). */
export interface SelectorExp extends Node {
  readonly kind: 'SelectorExp';
  readonly label: Ident;
}

/** `(e1; e2; e3)`. At least 2 expressions. */
export interface SeqExp extends Node {
  readonly kind: 'SeqExp';
  readonly exps: readonly Exp[];
}

/** `let decs in e1; ...; en end`. `body` holds e1..en (at least 1). */
export interface LetExp extends Node {
  readonly kind: 'LetExp';
  readonly decs: readonly Dec[];
  readonly body: readonly Exp[];
}

/** Prefix application `f x`. Curried calls nest: `f x y` = App(App(f, x), y). */
export interface AppExp extends Node {
  readonly kind: 'AppExp';
  readonly fn: Exp;
  readonly arg: Exp;
}

/** `a + b`, `x :: xs`, `f o g`: an identifier with infix status applied to two operands. */
export interface InfixAppExp extends Node {
  readonly kind: 'InfixAppExp';
  readonly op: LongId;
  readonly left: Exp;
  readonly right: Exp;
}

/** `(e : ty)`. */
export interface AnnotExp extends Node {
  readonly kind: 'AnnotExp';
  readonly exp: Exp;
  readonly ty: TyExp;
}

export interface AndalsoExp extends Node {
  readonly kind: 'AndalsoExp';
  readonly left: Exp;
  readonly right: Exp;
}

export interface OrelseExp extends Node {
  readonly kind: 'OrelseExp';
  readonly left: Exp;
  readonly right: Exp;
}

export interface HandleExp extends Node {
  readonly kind: 'HandleExp';
  readonly exp: Exp;
  readonly rules: readonly MatchRule[];
}

export interface RaiseExp extends Node {
  readonly kind: 'RaiseExp';
  readonly exp: Exp;
}

export interface IfExp extends Node {
  readonly kind: 'IfExp';
  readonly cond: Exp;
  readonly then: Exp;
  readonly else: Exp;
}

export interface WhileExp extends Node {
  readonly kind: 'WhileExp';
  readonly cond: Exp;
  readonly body: Exp;
}

export interface CaseExp extends Node {
  readonly kind: 'CaseExp';
  readonly scrutinee: Exp;
  readonly rules: readonly MatchRule[];
}

export interface FnExp extends Node {
  readonly kind: 'FnExp';
  readonly rules: readonly MatchRule[];
}

/** One `pat => exp` arm of a fn, case or handle. */
export interface MatchRule extends Node {
  readonly kind: 'MatchRule';
  readonly pat: Pat;
  readonly exp: Exp;
}

// ---------------------------------------------------------------------------
// Core declarations
// ---------------------------------------------------------------------------

export type Dec =
  | ValDec
  | FunDec
  | TypeDec
  | DatatypeDec
  | DatatypeReplDec
  | AbstypeDec
  | ExceptionDec
  | LocalDec
  | OpenDec
  | FixityDec;

/** `val [tyvars] p1 = e1 and p2 = e2`, or `val rec f = fn ...`. */
export interface ValDec extends Node {
  readonly kind: 'ValDec';
  /** Explicitly scoped type variables: `val 'a f = ...`. Usually empty. */
  readonly tyvars: readonly TyVarExp[];
  readonly bindings: readonly ValBind[];
}

export interface ValBind extends Node {
  readonly kind: 'ValBind';
  readonly rec: boolean;
  readonly pat: Pat;
  readonly exp: Exp;
}

/** `fun f ... = ... | f ... = ... and g ... = ...`. */
export interface FunDec extends Node {
  readonly kind: 'FunDec';
  readonly tyvars: readonly TyVarExp[];
  readonly bindings: readonly FunBind[];
}

/** One function of a (possibly mutually recursive) `fun ... and ...`. */
export interface FunBind extends Node {
  readonly kind: 'FunBind';
  readonly name: Ident;
  readonly clauses: readonly FunClause[];
}

/** `f p1 p2 ... pn [: ty] = exp`. Infix definitions (`fun x ++ y`) give 1 tuple pattern. */
export interface FunClause extends Node {
  readonly kind: 'FunClause';
  /** The function name as written in this clause (students misspell it; the explainer reports that). */
  readonly name: Ident;
  /** Curried argument patterns, at least 1. */
  readonly params: readonly Pat[];
  readonly resultTy: TyExp | null;
  readonly body: Exp;
  /** True for `fun x ++ y = ...` / `fun (x ++ y) = ...`. */
  readonly infix: boolean;
}

/** `type 'a pair = 'a * 'a and ...`. */
export interface TypeDec extends Node {
  readonly kind: 'TypeDec';
  readonly bindings: readonly TypBind[];
}

export interface TypBind extends Node {
  readonly kind: 'TypBind';
  readonly tyvars: readonly TyVarExp[];
  readonly name: Ident;
  readonly ty: TyExp;
}

/** `datatype 'a tree = Empty | Node of ... and ... withtype ...`. */
export interface DatatypeDec extends Node {
  readonly kind: 'DatatypeDec';
  readonly bindings: readonly DatBind[];
  readonly withtype: readonly TypBind[];
}

export interface DatBind extends Node {
  readonly kind: 'DatBind';
  readonly tyvars: readonly TyVarExp[];
  readonly name: Ident;
  readonly constructors: readonly ConBind[];
}

export interface ConBind extends Node {
  readonly kind: 'ConBind';
  readonly name: Ident;
  readonly opPrefixed: boolean;
  /** The `of` type, or null for a nullary constructor. */
  readonly arg: TyExp | null;
}

/** `datatype t = datatype M.t`. */
export interface DatatypeReplDec extends Node {
  readonly kind: 'DatatypeReplDec';
  readonly name: Ident;
  readonly from: LongId;
}

export interface AbstypeDec extends Node {
  readonly kind: 'AbstypeDec';
  readonly bindings: readonly DatBind[];
  readonly withtype: readonly TypBind[];
  readonly body: readonly Dec[];
}

/** `exception E`, `exception E of ty`, `exception E = M.F`. */
export interface ExceptionDec extends Node {
  readonly kind: 'ExceptionDec';
  readonly bindings: readonly ExBind[];
}

export type ExBind =
  | {
      readonly kind: 'ExNew';
      readonly id: NodeId;
      readonly span: Span;
      readonly name: Ident;
      readonly arg: TyExp | null;
    }
  | {
      readonly kind: 'ExAlias';
      readonly id: NodeId;
      readonly span: Span;
      readonly name: Ident;
      readonly target: LongId;
    };

/** `local decs in decs end`. */
export interface LocalDec extends Node {
  readonly kind: 'LocalDec';
  readonly locals: readonly Dec[];
  readonly body: readonly Dec[];
}

export interface OpenDec extends Node {
  readonly kind: 'OpenDec';
  readonly structures: readonly LongId[];
}

/** `infix 5 ++`, `infixr 5 @@`, `nonfix +`. Already applied by the parser; kept for completeness. */
export interface FixityDec extends Node {
  readonly kind: 'FixityDec';
  readonly fixity: 'infix' | 'infixr' | 'nonfix';
  readonly precedence: number;
  readonly names: readonly Ident[];
}

// ---------------------------------------------------------------------------
// Modules
// ---------------------------------------------------------------------------

export type StrExp = StructStrExp | VarStrExp | AscribedStrExp | FunctorAppStrExp | LetStrExp;

/** `struct decs end`. */
export interface StructStrExp extends Node {
  readonly kind: 'StructStrExp';
  readonly decs: readonly StrDec[];
}

export interface VarStrExp extends Node {
  readonly kind: 'VarStrExp';
  readonly name: LongId;
}

/** `S : SIG` (transparent) or `S :> SIG` (opaque). */
export interface AscribedStrExp extends Node {
  readonly kind: 'AscribedStrExp';
  readonly str: StrExp;
  readonly opaque: boolean;
  readonly sig: SigExp;
}

/** `F (S)` or `F (decs)` (the second is sugar for `F (struct decs end)`). */
export interface FunctorAppStrExp extends Node {
  readonly kind: 'FunctorAppStrExp';
  readonly functor: Ident;
  /**
   * The structures before the functor's name, for a functor declared inside
   * a structure (`A.F (S)`, an SML/NJ extension); absent or empty otherwise.
   */
  readonly qualifiers?: readonly string[];
  readonly arg: StrExp;
}

export interface LetStrExp extends Node {
  readonly kind: 'LetStrExp';
  readonly decs: readonly StrDec[];
  readonly body: StrExp;
}

/**
 * A declaration allowed inside `struct ... end`: core decs plus structure
 * decs. SML/NJ also accepts functor declarations there (and in `local`),
 * though not signature declarations.
 */
export type StrDec = Dec | StructureDec | LocalStrDec | FunctorDec;

/** `structure S = ... and T : SIG = ...`. */
export interface StructureDec extends Node {
  readonly kind: 'StructureDec';
  readonly bindings: readonly StrBind[];
}

export interface StrBind extends Node {
  readonly kind: 'StrBind';
  readonly name: Ident;
  /** `structure S : SIG = ...` / `:> SIG`, or null. */
  readonly ascription: { readonly opaque: boolean; readonly sig: SigExp } | null;
  readonly str: StrExp;
}

export interface LocalStrDec extends Node {
  readonly kind: 'LocalStrDec';
  readonly locals: readonly StrDec[];
  readonly body: readonly StrDec[];
}

export type SigExp = SigSigExp | VarSigExp | WhereSigExp;

export interface SigSigExp extends Node {
  readonly kind: 'SigSigExp';
  readonly specs: readonly Spec[];
}

export interface VarSigExp extends Node {
  readonly kind: 'VarSigExp';
  readonly name: Ident;
}

/**
 * `SIG where type 'a t = ty and type u = ty'`. SML/NJ also accepts `SIG
 * where S = T`, which defines the signature's structure S as the structure T
 * in scope; one `where` may mix both (`where type t = int and S = T`).
 */
export interface WhereSigExp extends Node {
  readonly kind: 'WhereSigExp';
  readonly sig: SigExp;
  readonly constraints: readonly {
    readonly tyvars: readonly TyVarExp[];
    readonly name: LongId;
    readonly ty: TyExp;
  }[];
  /** The `S = T` definitions, in order; absent when there are none. */
  readonly structures?: readonly { readonly name: LongId; readonly target: LongId }[];
}

export type Spec =
  | ValSpec
  | TypeSpec
  | EqTypeSpec
  | DatatypeSpec
  | DatatypeReplSpec
  | ExceptionSpec
  | StructureSpec
  | IncludeSpec
  | SharingSpec;

export interface ValSpec extends Node {
  readonly kind: 'ValSpec';
  readonly items: readonly { readonly name: Ident; readonly ty: TyExp }[];
}

/** `type 'a t` or `type 'a t = ty` (a definitional spec). */
export interface TypeSpec extends Node {
  readonly kind: 'TypeSpec';
  readonly items: readonly {
    readonly tyvars: readonly TyVarExp[];
    readonly name: Ident;
    readonly def: TyExp | null;
  }[];
}

export interface EqTypeSpec extends Node {
  readonly kind: 'EqTypeSpec';
  readonly items: readonly { readonly tyvars: readonly TyVarExp[]; readonly name: Ident }[];
}

export interface DatatypeSpec extends Node {
  readonly kind: 'DatatypeSpec';
  readonly bindings: readonly DatBind[];
  /** `withtype` abbreviations (SML/NJ accepts them in specs); absent when there are none. */
  readonly withtype?: readonly TypBind[];
}

export interface DatatypeReplSpec extends Node {
  readonly kind: 'DatatypeReplSpec';
  readonly name: Ident;
  readonly from: LongId;
}

export interface ExceptionSpec extends Node {
  readonly kind: 'ExceptionSpec';
  readonly items: readonly { readonly name: Ident; readonly arg: TyExp | null }[];
}

export interface StructureSpec extends Node {
  readonly kind: 'StructureSpec';
  readonly items: readonly { readonly name: Ident; readonly sig: SigExp }[];
}

export interface IncludeSpec extends Node {
  readonly kind: 'IncludeSpec';
  readonly sigs: readonly SigExp[];
}

/** `sharing type t1 = t2` or `sharing S1 = S2`. */
export interface SharingSpec extends Node {
  readonly kind: 'SharingSpec';
  readonly typeSharing: boolean;
  readonly names: readonly LongId[];
}

/** `signature S = sig ... end and ...`. */
export interface SignatureDec extends Node {
  readonly kind: 'SignatureDec';
  readonly bindings: readonly { readonly name: Ident; readonly sig: SigExp }[];
}

/** `functor F (X : SIG) : RES = struct ... end`, or the opened form `functor F (specs) = ...`. */
export interface FunctorDec extends Node {
  readonly kind: 'FunctorDec';
  readonly bindings: readonly FunctorBind[];
}

export interface FunctorBind extends Node {
  readonly kind: 'FunctorBind';
  readonly name: Ident;
  readonly param:
    | { readonly kind: 'Named'; readonly name: Ident; readonly sig: SigExp }
    | { readonly kind: 'Opened'; readonly specs: readonly Spec[] };
  readonly ascription: { readonly opaque: boolean; readonly sig: SigExp } | null;
  readonly body: StrExp;
}

// ---------------------------------------------------------------------------
// Programs
// ---------------------------------------------------------------------------

/**
 * A top-level declaration. A bare top-level expression `e;` is parsed as
 * `val it = e` (a ValDec whose `fromTopExp` flag the parser records in
 * `TopDec.topExp`), matching the REPL.
 */
export interface TopDec extends Node {
  readonly kind: 'TopDec';
  readonly dec: StrDec | SignatureDec | FunctorDec;
  /** True when this came from a bare top-level expression (`val it = e`). */
  readonly topExp: boolean;
}

export interface Program extends Node {
  readonly kind: 'Program';
  readonly decs: readonly TopDec[];
}

/** Any AST node. Useful for maps keyed by NodeId. */
export type AnyNode =
  | LongId
  | Ident
  | TyExp
  | Pat
  | Exp
  | MatchRule
  | Dec
  | ValBind
  | FunBind
  | FunClause
  | TypBind
  | DatBind
  | ConBind
  | ExBind
  | StrExp
  | StrDec
  | StrBind
  | SigExp
  | Spec
  | SignatureDec
  | FunctorDec
  | FunctorBind
  | TopDec
  | Program;
