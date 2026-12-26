/**
 * Test helpers for inference: print a derivation compactly, and run `check`
 * only when the parser is available.
 */
import { check, NotImplementedError, type CheckResult } from '../../src/index.js';
import type { DecTrace, TraceLine } from '../../src/contracts/trace.js';
import { printType, TypeNamer } from '../../src/types/print.js';

/** "x : int", "'a = int", "halved : int -> int", "CLASH string ~ int" with the trace's own names. */
export function factText(t: DecTrace, l: TraceLine): string {
  const namer = new TypeNamer(t.varNames);
  const p = (x: Parameters<typeof printType>[0]) => printType(x, { namer });
  const f = l.fact;
  switch (f.kind) {
    case 'name-error':
      return `${f.subject.text}: not defined`;
    case 'has-type':
      return `${f.subject.text} : ${p(f.type)}`;
    case 'equal':
      return `${p(f.left)} = ${p(f.right)}`;
    case 'has-scheme':
      return `${f.subject.text} : ${p(f.scheme.body)}`;
    case 'clash':
      return `CLASH ${p(f.left)} ~ ${p(f.right)}`;
  }
}

/** One string per line: "(3) x div 2 : 'b  [inputs-outputs] from 1". */
export function traceText(t: DecTrace): string[] {
  return t.lines.map(
    (l) =>
      `(${l.index}) ${factText(t, l)}  [${l.rule}]${l.from.length ? ` from ${l.from.join(',')}` : ''}`,
  );
}

let available: boolean | null = null;

/** Is the whole pipeline (parser included) available? */
export function pipelineAvailable(): boolean {
  if (available === null) {
    try {
      check('val x = 1');
      available = true;
    } catch (e) {
      available = !(e instanceof NotImplementedError);
    }
  }
  return available;
}

/** name -> printed type, for every top-level value binding. */
export function typesOf(r: CheckResult): Record<string, string> {
  const out: Record<string, string> = {};
  for (const b of r.bindings) if (b.kind === 'val') out[b.name] = b.printed;
  return out;
}

export function errorCount(r: CheckResult): number {
  return r.diagnostics.filter((d) => d.severity === 'error').length;
}
