/**
 * Where SML/NJ would stop. Loading a file with `use`, SML/NJ compiles it a
 * phrase at a time (a phrase ends at a `;`) and gives up at the first phrase
 * with an error: nothing from that phrase or after it is bound. TypeTrace
 * checks those declarations anyway, so a student sees every mistake at once;
 * the page says so next to their types.
 */
import type { Diagnostic, NodeId, Program } from '@typetrace/engine';

/** Is there a `;` outside comments in source[from, to)? It ends an SML/NJ phrase. */
export function hasSemicolon(source: string, from: number, to: number): boolean {
  let depth = 0;
  for (let i = from; i < to; i++) {
    if (source[i] === '(' && source[i + 1] === '*') {
      depth++;
      i++;
    } else if (depth > 0 && source[i] === '*' && source[i + 1] === ')') {
      depth--;
      i++;
    } else if (depth === 0 && source[i] === ';') return true;
  }
  return false;
}

export interface Stop {
  /** The top-level declarations SML/NJ would not bind (the failed phrase and everything after). */
  readonly decs: ReadonlySet<NodeId>;
  /** The declaration holding the first error, or null if the error is outside every declaration. */
  readonly errorDec: NodeId | null;
  /** 1-based line of the first error. */
  readonly line: number;
}

/** Where `use` would stop on this program, or null when it has no error. */
export function whereSmlnjStops(
  program: Program | null,
  source: string,
  diagnostics: readonly Diagnostic[],
): Stop | null {
  const errors = diagnostics.filter((d) => d.severity === 'error');
  if (!program || errors.length === 0) return null;
  const at = Math.min(...errors.map((d) => d.span.start));
  const decs = program.decs;
  // The declaration holding the error, or the first one after it.
  let k = decs.findIndex((d) => at < d.span.end);
  if (k < 0) return null;
  const holder = decs[k];
  const errorDec = holder && holder.span.start <= at ? holder.id : null;
  // Back to the start of its phrase.
  while (k > 0) {
    const prev = decs[k - 1];
    const cur = decs[k];
    if (!prev || !cur || hasSemicolon(source, prev.span.end, cur.span.start)) break;
    k--;
  }
  const line = source.slice(0, at).split('\n').length;
  return { decs: new Set(decs.slice(k).map((d) => d.id)), errorDec, line };
}
