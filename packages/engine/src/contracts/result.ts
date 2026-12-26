/**
 * The public results of the engine: what `parse` and `check` return.
 *
 * CONTRACT: this is what the web UI and the test harness
 * consume. Change only through a "contract:" PR.
 */
import type { NodeId, Program } from './ast.js';
import type { Binding, Constraint, RawClash } from './constraints.js';
import type { Diagnostic } from './diagnostics.js';
import type { Env } from './env.js';
import type { Span } from './span.js';
import type { DecTrace } from './trace.js';
import type { Scheme, Type } from './types.js';

export interface ParseResult {
  /** Best-effort tree; present even with syntax errors when the parser could recover. */
  readonly program: Program | null;
  readonly diagnostics: readonly Diagnostic[];
  /** Number of node ids handed out (ids are 0 .. nodeCount-1). */
  readonly nodeCount: number;
}

/** A name bound at top level, with the type the REPL would print. */
export interface TopBinding {
  readonly name: string;
  readonly kind:
    'val' | 'con' | 'exn' | 'type' | 'datatype' | 'structure' | 'signature' | 'functor';
  /** For values: the generalized type. */
  readonly scheme: Scheme | null;
  /**
   * Exactly what SML/NJ would print after the colon, e.g. "int -> int",
   * "'a tree -> int", "?.X1 list ref". For non-values, the REPL's line
   * ("datatype 'a tree = Empty | Node of 'a tree * 'a * 'a tree").
   * The differential tests compare this field against SML/NJ.
   */
  readonly printed: string;
  /** The TopDec that bound it. */
  readonly dec: NodeId;
  readonly span: Span;
}

export interface CheckResult {
  readonly parse: ParseResult;
  /** Top-level bindings in program order (later bindings may shadow earlier ones). */
  readonly bindings: readonly TopBinding[];
  /** One derivation per top-level declaration, in program order. */
  readonly traces: readonly DecTrace[];
  /** Final type of every expression and pattern node, for hover (after substitution). */
  readonly nodeTypes: ReadonlyMap<NodeId, Type>;
  /** Final schemes of binding occurrences (fun names, val-bound variables), for hover. */
  readonly nodeSchemes: ReadonlyMap<NodeId, Scheme>;
  /** Every constraint generated, by id. */
  readonly constraints: readonly Constraint[];
  /** Every substitution binding, in order. */
  readonly solverLog: readonly Binding[];
  /** Constraints that failed, before explanation. */
  readonly clashes: readonly RawClash[];
  /** Everything to show the student: syntax errors, type errors, warnings. */
  readonly diagnostics: readonly Diagnostic[];
  /** Environment after the whole program. */
  readonly env: Env;
}

export interface CheckOptions {
  /** File name used in messages. */
  readonly fileName?: string;
  /** Skip building trace lines (faster; used by the fix verifier and random tests). */
  readonly trace?: boolean;
  /** Skip error explanation (used by the explainer's fix verifier to avoid recursion). */
  readonly explain?: boolean;
}
