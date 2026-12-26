/**
 * Diagnostics: errors and warnings shown to students.
 *
 * CONTRACT: built by the parser (syntax errors), inference
 * (unbound names and the like) and error explanation (type errors from
 * RawClash). Rendered by the UI. Change only through a "contract:" PR.
 *
 * Accuracy policy (from the project plan): the statement of a conflict must
 * always be exact. Which side is the bug is a ranked guess, so suspects carry
 * a score and fixes are labelled "likely" or "possible", never certain. A fix
 * is only offered when re-checking the edited program succeeds (`verified`).
 */
import type { NodeId } from './ast.js';
import type { ConstraintId, Reason } from './constraints.js';
import type { Span } from './span.js';
import type { Type } from './types.js';

export type DiagnosticCode =
  // Lexing and parsing
  | 'LEX_UNTERMINATED_STRING'
  | 'LEX_UNTERMINATED_COMMENT'
  | 'LEX_BAD_CHAR'
  | 'LEX_BAD_NUMBER'
  | 'PARSE_UNEXPECTED_TOKEN'
  | 'PARSE_MISSING_TOKEN'
  | 'PARSE_FIXITY'
  | 'PARSE_CLAUSE_NAME_MISMATCH'
  | 'PARSE_OTHER'
  // Name resolution
  | 'UNBOUND_VALUE'
  | 'UNBOUND_TYPE'
  | 'UNBOUND_CONSTRUCTOR'
  | 'UNBOUND_STRUCTURE'
  | 'CONSTRUCTOR_ARITY'
  | 'TYPE_ARITY'
  | 'DUPLICATE_BINDING'
  // Type errors (the explainer classifies RawClash into these)
  | 'TYPE_MISMATCH'
  | 'ARG_MISMATCH'
  | 'NOT_A_FUNCTION'
  | 'TOO_MANY_ARGS'
  | 'CURRIED_VS_TUPLED'
  | 'CLAUSE_RESULT_MISMATCH'
  | 'CLAUSE_PARAM_MISMATCH'
  | 'BRANCH_MISMATCH'
  | 'CASE_PATTERN_MISMATCH'
  | 'IF_CONDITION_NOT_BOOL'
  | 'LIST_ELEMS_MISMATCH'
  | 'INT_REAL_MIX'
  | 'CONS_VS_APPEND'
  | 'STRING_CONCAT_PLUS'
  | 'ANNOTATION_MISMATCH'
  | 'RIGID_TYVAR'
  | 'CIRCULAR_TYPE'
  | 'NOT_EQUALITY_TYPE'
  | 'OVERLOAD_MISMATCH'
  | 'RECORD_FIELDS'
  | 'UNRESOLVED_FLEX_RECORD'
  // Modules
  | 'SIG_MISSING_VALUE'
  | 'SIG_MISSING_TYPE'
  | 'SIG_VALUE_TYPE'
  | 'SIG_TYPE_DEF'
  | 'FUNCTOR_ARG'
  // Warnings
  | 'NONEXHAUSTIVE_MATCH'
  | 'REDUNDANT_MATCH'
  | 'NONEXHAUSTIVE_BINDING'
  | 'VALUE_RESTRICTION'
  | 'POLY_EQUAL'
  // Anything not yet classified (must stay rare; the blame benchmark tracks it)
  | 'OTHER';

/** One link in a chain of evidence: "x : int because of `x mod 2` (line 3)". */
export interface EvidenceStep {
  readonly constraint: ConstraintId;
  readonly reason: Reason;
  readonly node: NodeId;
  readonly span: Span;
  /** Plain English, ready to show: "x is passed to mod, which takes int * int". */
  readonly text: string;
  /** The type this step established. */
  readonly type: Type;
}

/** Why one side of a conflict has the type it has, from the clash back to its origin. */
export interface EvidenceChain {
  readonly summary: string;
  readonly steps: readonly EvidenceStep[];
}

/** A place in the code that may be the actual bug, ranked by `score` (0..1, higher = more likely). */
export interface Suspect {
  readonly node: NodeId;
  readonly span: Span;
  readonly score: number;
  readonly rationale: string;
}

export interface TextEdit {
  readonly span: Span;
  readonly newText: string;
}

export interface FixSuggestion {
  /** "Did you mean f (x, y)?" */
  readonly title: string;
  readonly edits: readonly TextEdit[];
  /** True only if the edited program was re-checked and has no type error at this place. */
  readonly verified: boolean;
  readonly confidence: 'likely' | 'possible';
  /**
   * The suspect this fix belongs to: an index into the diagnostic's `suspects`.
   * Absent when the fix belongs to no one suspect (a warning's fix, moving a clause).
   */
  readonly suspect?: number;
  /**
   * What the fix does, in words, without the code it produces: "Put the element
   * itself in front". Absent when the title is the whole story.
   */
  readonly action?: string;
}

export interface Diagnostic {
  readonly severity: 'error' | 'warning';
  readonly phase: 'lex' | 'parse' | 'elaborate' | 'type' | 'module';
  readonly code: DiagnosticCode;
  /** Where the problem was detected (what SML/NJ would point at). */
  readonly span: Span;
  /** One-line headline, e.g. "x is used as an int and as a string". */
  readonly message: string;
  /** Longer explanation in plain English (may be several sentences). */
  readonly detail: string;
  /** For type conflicts: the two types and the evidence for each. */
  readonly conflict: {
    readonly expected: Type;
    readonly actual: Type;
    readonly expectedEvidence: EvidenceChain;
    readonly actualEvidence: EvidenceChain;
  } | null;
  readonly suspects: readonly Suspect[];
  readonly fixes: readonly FixSuggestion[];
  /** The DecTrace (by TopDec node) and line where the error appears, if any. */
  readonly traceRef: { readonly dec: NodeId; readonly line: number } | null;
  /** What SML/NJ itself would say, when known (helps students map our message to the REPL's). */
  readonly smlnjMessage: string | null;
}
