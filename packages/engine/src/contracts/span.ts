/**
 * Source positions.
 *
 * CONTRACT: shared by every part of the project. Change only through a "contract:" PR
 * (see CONTRIBUTING.md).
 *
 * All positions are UTF-16 code-unit offsets into the source string, which is
 * what JavaScript strings and CodeMirror use. Lines and columns are derived on
 * demand with `SourceFile.locate`.
 */

/** Half-open range [start, end) of offsets into the source text. */
export interface Span {
  readonly start: number;
  readonly end: number;
}

/** 1-based line and column, as SML/NJ and editors display them. */
export interface LineCol {
  readonly line: number;
  readonly column: number;
}

export const span = (start: number, end: number): Span => ({ start, end });

/** The smallest span covering both arguments. */
export function joinSpans(a: Span, b: Span): Span {
  return { start: Math.min(a.start, b.start), end: Math.max(a.end, b.end) };
}

export class SourceFile {
  readonly text: string;
  readonly name: string;
  private readonly lineStarts: number[];

  constructor(text: string, name = 'input.sml') {
    this.text = text;
    this.name = name;
    this.lineStarts = [0];
    for (let i = 0; i < text.length; i++) {
      if (text.charCodeAt(i) === 10 /* \n */) this.lineStarts.push(i + 1);
    }
  }

  /** Line and column of an offset (both 1-based). */
  locate(offset: number): LineCol {
    let lo = 0;
    let hi = this.lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((this.lineStarts[mid] ?? 0) <= offset) lo = mid;
      else hi = mid - 1;
    }
    return { line: lo + 1, column: offset - (this.lineStarts[lo] ?? 0) + 1 };
  }

  /** Offset of a 1-based line and column. */
  offsetOf(pos: LineCol): number {
    const start = this.lineStarts[pos.line - 1];
    if (start === undefined) return this.text.length;
    return start + pos.column - 1;
  }

  slice(s: Span): string {
    return this.text.slice(s.start, s.end);
  }

  /** "3.5-3.20", the format SML/NJ uses in its messages. */
  formatSpan(s: Span): string {
    const a = this.locate(s.start);
    const b = this.locate(Math.max(s.start, s.end - 1));
    return `${a.line}.${a.column}-${b.line}.${b.column + 1}`;
  }
}
