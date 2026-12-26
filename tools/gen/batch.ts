/**
 * Run many generated programs through one SML/NJ session and compare the
 * engine with it, program by program. Generated programs only refer to their
 * own top-level names (every name has the program's prefix), so sharing a
 * session cannot change what SML/NJ says about any of them.
 */
import { check, NotImplementedError } from '../../packages/engine/src/index.js';
import { compareWithOracle, type Comparison } from '../../tests/differential/compare.js';
import { chunkStatus, runSmlnj, type OracleResult } from '../oracle/smlnj.js';
import { printProgram, type Program } from './ir.js';

export interface ProgramRun {
  readonly program: Program;
  readonly source: string;
  readonly oracle: OracleResult;
}

const lineOf = (src: string, offset: number) => src.slice(0, offset).split('\n').length;

/**
 * The part of a batch result that belongs to the program at [start, end) of
 * the batch source, as if the program had been run on its own. A chunk
 * belongs to the program its first non-blank character is in (a chunk starts
 * right after the previous `;`, so it begins with the blank line between two
 * programs).
 */
export function sliceOracle(
  all: OracleResult,
  batchSource: string,
  start: number,
  end: number,
): OracleResult {
  const codeAt = (offset: number) => {
    let o = offset;
    while (o < batchSource.length && /\s/.test(batchSource[o] as string)) o++;
    return o;
  };
  const ks = all.chunks.flatMap((c, k) => {
    const at = codeAt(c.offset);
    return at >= start && at < end ? [k] : [];
  });
  const first = ks[0] ?? 0;
  const inRange = (k: number) => ks.includes(k);
  const lineShift = lineOf(batchSource, start) - 1;
  return {
    smlnjVersion: all.smlnjVersion,
    bindings: all.bindings
      .filter((b) => inRange(b.chunk))
      .map((b) => ({ ...b, chunk: b.chunk - first })),
    messages: all.messages
      .filter((m) => inRange(m.chunk))
      .map((m) => ({
        ...m,
        chunk: m.chunk - first,
        line: m.line > 0 ? m.line - lineShift : m.line,
        endLine: m.endLine > 0 ? m.endLine - lineShift : m.endLine,
      })),
    chunks: ks.map((k) => {
      const c = all.chunks[k] as OracleResult['chunks'][number];
      return { ...c, offset: Math.max(0, c.offset - start) };
    }),
  };
}

/** Run programs through SML/NJ, `batchSize` programs per SML/NJ process. */
export function runPrograms(programs: readonly Program[], batchSize = 200): ProgramRun[] {
  const out: ProgramRun[] = [];
  for (let i = 0; i < programs.length; i += batchSize) {
    const group = programs.slice(i, i + batchSize);
    const sources = group.map(printProgram);
    let batch = '';
    const starts: number[] = [];
    for (const s of sources) {
      starts.push(batch.length);
      batch += s + '\n';
    }
    const all = runSmlnj(batch, { timeoutMs: 20 * 60_000 });
    group.forEach((program, j) => {
      const start = starts[j] as number;
      const source = sources[j] as string;
      out.push({
        program,
        source,
        oracle: sliceOracle(all, batch, start, start + source.length),
      });
    });
  }
  return out;
}

export type EngineVerdict =
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'crash'; readonly message: string }
  | { readonly kind: 'compared'; readonly comparison: Comparison };

/** Compare the engine with SML/NJ on one program. */
export function judge(source: string, oracle: OracleResult): EngineVerdict {
  try {
    return {
      kind: 'compared',
      comparison: compareWithOracle(source, oracle, check(source, { trace: false })),
    };
  } catch (e) {
    if (e instanceof NotImplementedError) return { kind: 'unavailable' };
    return {
      kind: 'crash',
      message: String((e as Error).stack ?? e)
        .split('\n')
        .slice(0, 3)
        .join(' | '),
    };
  }
}

export function disagrees(v: EngineVerdict): boolean {
  return v.kind === 'crash' || (v.kind === 'compared' && !v.comparison.ok);
}

export function describeVerdict(v: EngineVerdict): string {
  if (v.kind === 'unavailable') return 'engine not implemented';
  if (v.kind === 'crash') return `engine crashed: ${v.message}`;
  const m = v.comparison.mismatches[0];
  return m ? `${m.kind} (chunk ${m.chunk}): ${m.detail}` : 'agrees';
}

export type SmlnjOutcome = 'accepted' | 'rejected' | 'runtime' | 'crash';

/** What SML/NJ made of a whole program: the worst status of its declarations. */
export function outcome(o: OracleResult): SmlnjOutcome {
  const st = o.chunks.map((_, k) => chunkStatus(o, k));
  if (st.includes('crash')) return 'crash';
  if (st.includes('error')) return 'rejected';
  if (st.includes('runtime')) return 'runtime';
  return 'accepted';
}

/** The program as a corpus file: a header, and `(* error *)` before each declaration SML/NJ rejects. */
export function corpusText(p: Program, header: string): string {
  const source = printProgram(p).replaceAll(p.prefix, '');
  const o = runSmlnj(source);
  const lines = source.trimEnd().split('\n');
  const body = lines.map((l, k) => {
    const st = o.chunks[k] ? chunkStatus(o, k) : 'ok';
    return st === 'error' || st === 'crash' ? `(* error *)\n${l}` : l;
  });
  return `(* ${header} *)\n${body.join('\n')}\n`;
}
