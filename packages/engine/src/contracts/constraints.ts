/**
 * Constraints, their provenance, and the solver log.
 *
 * CONTRACT: produced by inference, consumed by error explanation
 * and the UI. Change only through a "contract:" PR.
 *
 * The rule that makes good error messages possible: every constraint records
 * WHY it exists (a Reason) and WHICH code created it (a node and span). Every
 * substitution binding records WHICH constraint caused it. From that, the explainer can
 * walk back from a clash to the lines of code that forced each side.
 */
import type { NodeId } from './ast.js';
import type { Span } from './span.js';
import type { OverloadClass, Type, TyVarId } from './types.js';

export type ConstraintId = number;

/**
 * Why a constraint exists. Names follow the situations students meet; the explainer
 * turns them into sentences ("the argument of + must be ...").
 */
export type Reason =
  /** A literal has a fixed type: `0 : int`, `"a" : string` (rule 5). */
  | 'literal'
  /** A use of a bound name takes (an instance of) its type. */
  | 'var-use'
  /** In `f x`, `f` must be a function. */
  | 'app-fn'
  /** In `f x`, the argument's type must equal the parameter type. */
  | 'app-arg'
  /** Operands of an infix operator: `a + b` relates a and b to +'s parameter type. */
  | 'infix-operands'
  /** A written annotation `(e : ty)`, `(p : ty)` or a result annotation `fun f x : ty`. */
  | 'annotation'
  /** A function's input pattern has the input type (rule 2). */
  | 'fun-param'
  /** A function's body has the result type (rule 2). */
  | 'fun-result'
  /** All clauses of a `fun` take the same argument types (rule 6). */
  | 'clause-params'
  /** All clauses of a `fun` return the same type (rule 6). */
  | 'clause-result'
  /** A recursive call inside a `fun` uses the function's own (monomorphic) type. */
  | 'recursive-use'
  /** The patterns of a case/fn/handle must match the scrutinee or argument type (rule 4). */
  | 'match-pattern'
  /** All arms of a case/fn/handle return the same type (rule 6). */
  | 'match-result'
  /** A constructor pattern or expression fixes the datatype (rule 4). */
  | 'constructor'
  /** `if` condition must be bool. */
  | 'if-cond'
  /** Both branches of `if` have the same type (rule 6). */
  | 'if-branches'
  /** Operands of andalso / orelse, and the while condition, must be bool. */
  | 'bool-operand'
  /** Elements of a list literal have the same type. */
  | 'list-elems'
  /** Components of a tuple or record expression/pattern. */
  | 'tuple-record'
  /** `#label r`: r must be a record with that field. */
  | 'selector'
  /** In `val p = e`, the pattern and expression have the same type. */
  | 'val-binding'
  /** `raise e`: e must be exn. */
  | 'raise'
  /** `e handle ...`: handlers return e's type and match exn. */
  | 'handle'
  /** `=` and `<>` require an equality type. */
  | 'equality'
  /** An overloaded operator was used (+, <, ~, div, ...). */
  | 'overload'
  /** An overloaded type was defaulted (to int, or real). */
  | 'overload-default'
  /** A structure must match its signature. */
  | 'signature-match'
  /** A `where type` or `sharing` constraint. */
  | 'type-sharing';

export interface Provenance {
  readonly reason: Reason;
  /** The node whose typing rule created the constraint (e.g. the AppExp). */
  readonly node: NodeId;
  /** Span to highlight; usually the node's span, sometimes narrower (just the operator). */
  readonly span: Span;
  /** Other nodes involved, e.g. the first clause when checking the second. */
  readonly related: readonly NodeId[];
  /** Index of the trace line that introduced this constraint, if any. */
  readonly traceLine: number | null;
}

/** The two types must be equal. */
export interface EqualConstraint {
  readonly kind: 'equal';
  readonly id: ConstraintId;
  /** By convention: what the context EXPECTS (e.g. the parameter type). */
  readonly expected: Type;
  /** By convention: what the code PROVIDES (e.g. the argument's type). */
  readonly actual: Type;
  readonly prov: Provenance;
}

/** The type must admit equality (`=`, `<>`, ''a). */
export interface EqualityConstraint {
  readonly kind: 'admits-equality';
  readonly id: ConstraintId;
  readonly type: Type;
  readonly prov: Provenance;
}

/** The type must belong to an overloading class (int/real/word/...). */
export interface OverloadConstraint {
  readonly kind: 'overload';
  readonly id: ConstraintId;
  readonly type: Type;
  readonly cls: OverloadClass;
  /** The operator, e.g. "+". */
  readonly operator: string;
  readonly prov: Provenance;
}

export type Constraint = EqualConstraint | EqualityConstraint | OverloadConstraint;

/**
 * One entry of the solver log: unification variable `var` was bound to `to`
 * while solving constraint `cause`. Chains of bindings are how the explainer explains
 * "x is int because ...".
 */
export interface Binding {
  readonly var: TyVarId;
  readonly to: Type;
  readonly cause: ConstraintId;
  /** Order in which bindings happened (0, 1, 2, ...). */
  readonly seq: number;
}

/**
 * A constraint the solver could not satisfy. Inference emits these;
 * error explanation turns each into a Diagnostic.
 */
export type RawClash =
  | {
      readonly kind: 'mismatch';
      readonly constraint: ConstraintId;
      /** The two sub-types that failed to unify (may be nested inside the constraint's types). */
      readonly left: Type;
      readonly right: Type;
      /** Path from the constraint's top-level types to the failing parts, e.g. ["arrow.from", "tuple.2"]. */
      readonly path: readonly string[];
    }
  | {
      /** Occurs check: 'a = ... 'a ... (an infinite type). */
      readonly kind: 'circular';
      readonly constraint: ConstraintId;
      readonly var: TyVarId;
      readonly type: Type;
    }
  | {
      /** A rigid (user-written) type variable was forced to a specific type or another variable. */
      readonly kind: 'rigid';
      readonly constraint: ConstraintId;
      readonly rigidName: string;
      readonly other: Type;
    }
  | {
      readonly kind: 'record-fields';
      readonly constraint: ConstraintId;
      readonly missing: readonly string[];
      readonly extra: readonly string[];
    }
  | {
      readonly kind: 'not-equality';
      readonly constraint: ConstraintId;
      readonly type: Type;
    }
  | {
      readonly kind: 'not-in-overload-class';
      readonly constraint: ConstraintId;
      readonly type: Type;
      readonly cls: OverloadClass;
    }
  | {
      /** A flexible record whose fields were never determined (`fn r => #x r`). */
      readonly kind: 'unresolved-flex-record';
      readonly node: NodeId;
    };
