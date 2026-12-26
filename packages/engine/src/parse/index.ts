/**
 * Lexer and parser entry point.
 *
 * Returns a Program matching contracts/ast.ts, with dense node ids, exact
 * spans, fixity resolved, and student-friendly syntax diagnostics. Never
 * throws: a declaration with a syntax error is reported and skipped, and
 * parsing resumes at the next declaration, so later mistakes are reported
 * too. The program keeps only the declarations SML/NJ would bind: none from
 * a chunk (see chunks.ts) that has a syntax error in it.
 */
import { forEachNode } from '../ast/nodes.js';
import type { Program } from '../contracts/ast.js';
import type { Diagnostic } from '../contracts/diagnostics.js';
import type { ParseResult } from '../contracts/result.js';
import { chunkAt, chunkStarts } from './chunks.js';
import { lex } from './lexer.js';
import { Parser } from './parser.js';

export { lex, type Token, type TokenKind } from './lexer.js';

export function parse(source: string, fileName = 'input.sml'): ParseResult {
  try {
    const { tokens, diagnostics: lexDiagnostics } = lex(source);
    const lexErrorAt = lexDiagnostics.map((d) => d.span.start);
    const parsed = new Parser(source, tokens, fileName, lexErrorAt).parseProgram();
    const all = [...lexDiagnostics, ...parsed.diagnostics].sort(
      (a, b) => a.span.start - b.span.start,
    );
    // Like SML/NJ, bind nothing from a chunk with a lexical or syntax error,
    // even declarations the parser could read after recovering.
    const starts = chunkStarts(source);
    const failed = new Set(
      all.filter((d) => d.severity === 'error').map((d) => chunkAt(starts, d.span.start)),
    );
    const intact = ({ start, end }: { start: number; end: number }) => {
      for (let k = chunkAt(starts, start); k <= chunkAt(starts, Math.max(start, end - 1)); k++)
        if (failed.has(k)) return false;
      return true;
    };
    const program: Program = {
      ...parsed.program,
      decs: parsed.program.decs.filter((d) => intact(d.span)),
    };
    const nodeCount = numberNodes(program);
    return { program, diagnostics: all, nodeCount };
  } catch (e) {
    // A bug in the parser must not take the whole page down.
    const internal: Diagnostic = {
      severity: 'error',
      phase: 'parse',
      code: 'PARSE_OTHER',
      span: { start: 0, end: 0 },
      message: 'TypeTrace could not read this program (internal parser error).',
      detail: e instanceof Error ? e.message : String(e),
      conflict: null,
      suspects: [],
      fixes: [],
      traceRef: null,
      smlnjMessage: null,
    };
    return { program: null, diagnostics: [internal], nodeCount: 0 };
  }
}

/** Give every node its id: pre-order, fields in contract order. Returns the count. */
function numberNodes(program: Program): number {
  let next = 0;
  forEachNode(program, (node) => {
    (node as { id: number }).id = next++;
  });
  return next;
}
