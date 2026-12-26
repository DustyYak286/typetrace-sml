/**
 * Lookups from source positions to AST nodes, for hover types and for
 * finding which declaration the cursor is in.
 */
import {
  forEachNode,
  printScheme,
  printType,
  TypeNamer,
  type CheckResult,
  type DecTrace,
  type NodeId,
  type Program,
  type Span,
} from '@typetrace/engine';

export interface ProgramIndex {
  /** Span of every node. */
  readonly spans: ReadonlyMap<NodeId, Span>;
  /** Top-level declarations in program order. */
  readonly topDecs: readonly { readonly id: NodeId; readonly span: Span }[];
}

export const emptyIndex: ProgramIndex = { spans: new Map(), topDecs: [] };

export function indexProgram(program: Program | null): ProgramIndex {
  if (!program) return emptyIndex;
  const spans = new Map<NodeId, Span>();
  forEachNode(program, (n) => spans.set(n.id, n.span));
  return { spans, topDecs: program.decs.map((d) => ({ id: d.id, span: d.span })) };
}

/** Whether the half-open span contains the position, for a caret on `side` (-1 before, 1 after). */
function covers(span: Span, pos: number, side: -1 | 1): boolean {
  return side < 0 ? span.start < pos && pos <= span.end : span.start <= pos && pos < span.end;
}

/** The top-level declaration whose span contains the position, or the nearest one before it. */
export function topDecAt(index: ProgramIndex, pos: number): number {
  let found = -1;
  index.topDecs.forEach((d, i) => {
    if (d.span.start <= pos) found = i;
  });
  return found;
}

/** The trace for the top-level declaration that contains a span. */
export function traceFor(result: CheckResult, index: ProgramIndex, span: Span): DecTrace | null {
  const dec = index.topDecs.find((d) => d.span.start <= span.start && span.end <= d.span.end);
  if (!dec) return null;
  return result.traces.find((t) => t.dec === dec.id) ?? null;
}

export interface HoverInfo {
  readonly node: NodeId;
  readonly span: Span;
  /** The code, whitespace collapsed and shortened for display. */
  readonly text: string;
  /** The type, as the trace for that declaration names its type variables. */
  readonly type: string;
  /** True for a binding occurrence with a final (possibly polymorphic) type. */
  readonly final: boolean;
}

export function shorten(code: string, max = 48): string {
  const flat = code.replace(/\s+/g, ' ').trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`;
}

/**
 * The type of the innermost typed node at a position. Binding occurrences
 * (with a scheme) win over plain types when both cover the same code.
 */
export function hoverAt(
  result: CheckResult,
  index: ProgramIndex,
  source: string,
  pos: number,
  side: -1 | 1 = 1,
): HoverInfo | null {
  let best: { node: NodeId; span: Span; final: boolean } | null = null;
  const consider = (node: NodeId, final: boolean) => {
    const span = index.spans.get(node);
    if (!span || span.end <= span.start || !covers(span, pos, side)) return;
    const len = span.end - span.start;
    const bestLen = best ? best.span.end - best.span.start : Infinity;
    if (len < bestLen || (len === bestLen && final && best && !best.final)) {
      best = { node, span, final };
    }
  };
  for (const node of result.nodeTypes.keys()) consider(node, false);
  for (const node of result.nodeSchemes.keys()) consider(node, true);
  if (!best) return null;
  const { node, span, final } = best as { node: NodeId; span: Span; final: boolean };

  let type: string;
  const scheme = final ? result.nodeSchemes.get(node) : undefined;
  if (scheme) {
    // A top-level name prints exactly as the REPL would (this covers ?.X1 dummies).
    const top = result.bindings.find(
      (b) => b.span.start === span.start && b.span.end === span.end && b.scheme,
    );
    type = top ? top.printed : printScheme(scheme);
  } else {
    const t = result.nodeTypes.get(node);
    if (!t) return null;
    const trace = traceFor(result, index, span);
    type = printType(t, { namer: new TypeNamer(trace?.varNames) });
  }
  return { node, span, text: shorten(source.slice(span.start, span.end)), type, final };
}

/** The parts of [0, length) not covered by any of the spans. */
export function complementSpans(spans: readonly Span[], length: number): Span[] {
  const sorted = [...spans].sort((a, b) => a.start - b.start);
  const out: Span[] = [];
  let pos = 0;
  for (const s of sorted) {
    if (s.start > pos) out.push({ start: pos, end: Math.min(s.start, length) });
    pos = Math.max(pos, s.end);
  }
  if (pos < length) out.push({ start: pos, end: length });
  return out.filter((s) => s.start < s.end);
}
