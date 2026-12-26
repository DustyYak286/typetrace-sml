/**
 * Headers that split a long derivation of a `fun` with several clauses into
 * "Start", one part per clause, and "Result", so a student can see which
 * clause each line is working on.
 *
 * SML/NJ checks a one-argument function's clauses in two passes: first the
 * input patterns of every clause, then every body (with its written result
 * type). The derivation follows it, so a clause's lines come in two blocks:
 * "Clause 1 · input" (the code left of the result) and later "Clause 1 ·
 * result" (the written result type and the body).
 */
import type { DecTrace, NodeId, Program, Span } from '@typetrace/engine';
import { shorten } from './nodes';

export interface Section {
  /** Stable key: "start", "result", "clause-<n>", "clause-<n>-input" or "clause-<n>-result". */
  readonly key: string;
  readonly label: string;
  /** The clause's code (or the part of it the block is about), shortened, or null. */
  readonly code: string | null;
}

const START: Section = { key: 'start', label: 'Start', code: null };
const RESULT: Section = { key: 'result', label: 'Result', code: null };

const inside = (outer: Span, inner: Span) => outer.start <= inner.start && inner.end <= outer.end;

interface ClauseInfo {
  readonly span: Span;
  /** Where the input ends (the `:` or `=` after the patterns): the rest is the result. */
  readonly inputEnd: number;
  readonly section: Section;
  readonly input: Section;
  readonly result: Section;
}

/**
 * The section of every line (index i for line i + 1), or null when the
 * declaration is not a `fun` with at least two clauses.
 */
export function clauseSections(
  trace: DecTrace,
  program: Program | null,
  spans: ReadonlyMap<NodeId, Span>,
  source: string,
): Section[] | null {
  const top = program?.decs.find((d) => d.id === trace.dec);
  if (top?.dec.kind !== 'FunDec') return null;
  const several = top.dec.bindings.length > 1;
  const clauses: ClauseInfo[] = top.dec.bindings.flatMap((b) =>
    b.clauses.map((c, i) => {
      const label = several ? `${b.name.name}, clause ${i + 1}` : `Clause ${i + 1}`;
      // The result part starts at the `:` of a written result type, or at the `=`.
      let inputEnd = (c.resultTy ?? c.body).span.start;
      let k = inputEnd - 1;
      while (k > c.span.start && /\s/.test(source[k] ?? '')) k--;
      if (source[k] === ':' || source[k] === '=') inputEnd = k;
      return {
        span: c.span,
        inputEnd,
        section: {
          key: `clause-${c.id}`,
          label,
          code: shorten(source.slice(c.span.start, c.span.end), 60),
        },
        input: {
          key: `clause-${c.id}-input`,
          label: `${label} · input`,
          code: shorten(source.slice(c.span.start, inputEnd).trim(), 60),
        },
        result: {
          key: `clause-${c.id}-result`,
          label: `${label} · result`,
          code: shorten(source.slice(inputEnd, c.span.end).trim(), 60),
        },
      };
    }),
  );
  if (clauses.length < 2) return null;

  const names = trace.lines.filter((l) => l.rule === 'name-resolution').length;

  // `fun f ... and g ...` starts with one line per function and ends with one result each.
  let starts = names;
  while (trace.lines[starts]?.rule === 'start-general') starts++;
  let results = trace.lines.length;
  while (results > starts && trace.lines[results - 1]?.fact.kind === 'has-scheme') results--;

  // Each line's clause, and where its code ends (null: not known).
  const placed: { clause: ClauseInfo | null; at: number | null }[] = [];
  let previous: ClauseInfo | null = null;
  for (const line of trace.lines) {
    if (line.index <= starts || line.index > results) {
      placed.push({ clause: null, at: null });
      continue;
    }
    const focus = line.focus.map((id) => spans.get(id)).filter((s): s is Span => !!s);
    const subject = 'subject' in line.fact ? spans.get(line.fact.subject.node) : undefined;
    const clause: ClauseInfo | null =
      clauses.find((c) => subject && inside(c.span, subject)) ??
      clauses.find((c) => focus.length > 0 && focus.every((s) => inside(c.span, s))) ??
      previous;
    // How far into the clause the line's code reaches: past the input
    // patterns means it is about the result (a body, a result type, the
    // whole clause).
    const own = [...(subject && clause && inside(clause.span, subject) ? [subject] : []), ...focus];
    placed.push({ clause, at: own.length > 0 ? Math.max(...own.map((s) => s.end)) : null });
    previous = clause;
  }

  // A clause whose lines come in more than one block is split into input and result.
  const runs = new Map<ClauseInfo, number>();
  placed.forEach((p, i) => {
    if (p.clause && placed[i - 1]?.clause !== p.clause)
      runs.set(p.clause, (runs.get(p.clause) ?? 0) + 1);
  });
  const split = [...runs.values()].some((n) => n > 1);

  const out: Section[] = [];
  let last: Section = START;
  placed.forEach((p, i) => {
    let section: Section;
    if (i < names) section = { key: 'names', label: 'Check names', code: null };
    else if (i < starts) section = START;
    else if (i >= results) section = RESULT;
    else if (!p.clause) section = last;
    else if (!split) section = p.clause.section;
    else if (p.at === null)
      section = last.key.startsWith(p.clause.section.key) ? last : p.clause.input;
    else section = p.at <= p.clause.inputEnd ? p.clause.input : p.clause.result;
    out.push(section);
    last = section;
  });
  return out;
}
