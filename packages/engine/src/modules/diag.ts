/**
 * Diagnostics produced by module elaboration.
 */
import type { Diagnostic, DiagnosticCode, Suspect } from '../contracts/diagnostics.js';
import type { Span } from '../contracts/span.js';

export interface ModuleDiagnostic {
  readonly code: DiagnosticCode;
  readonly span: Span;
  readonly message: string;
  readonly detail: string;
  readonly smlnj: string | null;
  readonly severity?: 'error' | 'warning';
  readonly conflict?: Diagnostic['conflict'];
  readonly suspects?: readonly Suspect[];
}

export function moduleDiagnostic(d: ModuleDiagnostic): Diagnostic {
  return {
    severity: d.severity ?? 'error',
    phase: 'module',
    code: d.code,
    span: d.span,
    message: d.message,
    detail: d.detail,
    conflict: d.conflict ?? null,
    suspects: d.suspects ?? [],
    fixes: [],
    traceRef: null,
    smlnjMessage: d.smlnj,
  };
}

/** Collects diagnostics during elaboration. */
export class Diagnostics {
  readonly list: Diagnostic[] = [];

  add(d: ModuleDiagnostic): void {
    this.list.push(moduleDiagnostic(d));
  }

  get hasErrors(): boolean {
    return this.list.some((d) => d.severity === 'error');
  }
}
