/**
 * The per-declaration checks as the engine reports them (check() runs
 * checkDeclaration after each declaration, in its real environment, so
 * structures, opened names and exceptions are all known), and the oracle's
 * view of a message for comparing with SML/NJ.
 */
import type { Diagnostic } from '../../src/contracts/diagnostics.js';
import { check } from '../../src/check/index.js';
import { SourceFile } from '../../src/contracts/span.js';

const CODES = new Set<Diagnostic['code']>([
  'REDUNDANT_MATCH',
  'NONEXHAUSTIVE_MATCH',
  'NONEXHAUSTIVE_BINDING',
  'VALUE_RESTRICTION',
  'POLY_EQUAL',
]);

/** The diagnostics of these kinds, for a whole program. */
export function warningsOf(source: string): Diagnostic[] {
  return check(source, { trace: false, explain: false }).diagnostics.filter((d) =>
    CODES.has(d.code),
  );
}

/** "severity L.C-L.C text", the oracle's view of a message. */
export function asOracle(source: string, d: Diagnostic): string {
  const f = new SourceFile(source);
  const a = f.locate(d.span.start);
  const b = f.locate(d.span.end);
  return `${d.severity} ${a.line}.${a.column}-${b.line}.${b.column} ${d.smlnjMessage}`;
}
