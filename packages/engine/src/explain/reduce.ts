/**
 * Re-checks cut down to the declarations that matter. An edit to one
 * top-level declaration can only change the errors of that declaration and
 * of later ones that use what it binds; checking the rest again is wasted
 * work, and with many errors in a long file it made explanations quadratic.
 *
 * So a re-check keeps the edited declarations, the later ones that may use
 * them (and the ones that may use those, and so on), the declarations the
 * caller asks for, and every earlier declaration all of these may use, one
 * after another; error spans are mapped back. The errors of the others are
 * the same as before the edit, since nothing they use changed.
 *
 * "May use" is decided from the text: a declaration may use another when it
 * mentions a name the other binds at top level (any namespace). Over-
 * approximating only costs time. Declarations that bind names we cannot list
 * (open, infix, datatype replication, CM.make) are kept with everything after
 * them.
 */
import type { Dec, Pat, StrDec, TopDec } from '../contracts/ast.js';
import type { TextEdit } from '../contracts/diagnostics.js';
import type { Span } from '../contracts/span.js';
import type { ExplainContext } from './context.js';
import { applyEdits } from './recheck.js';

const IDENT = /[A-Za-z][\w']*|[!%&$#+\-/:<=>?@\\~`^|*]+/g;

export class Reducer {
  private readonly decs: readonly TopDec[];
  /** For each declaration, the earlier declarations it may use. */
  private readonly uses: number[][];
  /** For each declaration, the later declarations that may use it. */
  private readonly usedBy: number[][];
  private readonly memo = new Map<string, ReadonlySet<number>>();
  /** False when the program cannot be cut safely (syntax errors): keep everything. */
  readonly enabled: boolean;

  constructor(private readonly ctx: ExplainContext) {
    this.decs = ctx.program.decs;
    const n = this.decs.length;
    this.uses = Array.from({ length: n }, () => []);
    this.usedBy = Array.from({ length: n }, () => []);
    this.enabled = n > 1 && !this.syntaxErrors();
    if (!this.enabled) return;
    const binders = new Map<string, number[]>();
    const opaque: number[] = [];
    this.decs.forEach((d, j) => {
      const text = ctx.text(d.span);
      const deps = new Set<number>(opaque);
      for (const tok of text.match(IDENT) ?? [])
        for (const i of binders.get(tok) ?? []) deps.add(i);
      for (const i of deps) {
        this.uses[j]!.push(i);
        this.usedBy[i]!.push(j);
      }
      const b = bindsOf(d.dec);
      if (b === null || /\bCM\s*\.\s*make\b/.test(text)) opaque.push(j);
      else
        for (const name of b) {
          const list = binders.get(name) ?? [];
          list.push(j);
          binders.set(name, list);
        }
    });
  }

  private syntaxErrors(): boolean {
    // The explainer only sees the program; a declaration that failed to parse is not there.
    let at = 0;
    for (const d of this.decs) {
      const gap = this.ctx.input.source.slice(at, d.span.start);
      if (!/^(\s|;|\(\*[\s\S]*?\*\))*$/.test(gap)) return true;
      at = d.span.end;
    }
    return !/^(\s|;|\(\*[\s\S]*?\*\))*$/.test(this.ctx.input.source.slice(at));
  }

  /** The index of the top-level declaration holding an offset, or -1. */
  indexAt(offset: number): number {
    return this.decs.findIndex((d) => d.span.start <= offset && offset <= d.span.end);
  }

  indexOf(d: TopDec): number {
    return this.decs.indexOf(d);
  }

  /**
   * The declarations a re-check must keep when `edited` change and the
   * errors of `wanted` are looked at.
   */
  keep(edited: readonly number[], wanted: readonly number[]): ReadonlySet<number> {
    const key = `${[...edited].sort((a, b) => a - b).join(',')}|${[...wanted].sort((a, b) => a - b).join(',')}`;
    const hit = this.memo.get(key);
    if (hit) return hit;
    const affected = new Set<number>();
    const forward = [...edited];
    while (forward.length > 0) {
      const i = forward.pop()!;
      if (affected.has(i)) continue;
      affected.add(i);
      forward.push(...this.usedBy[i]!);
    }
    const out = new Set<number>();
    const back = [...affected, ...wanted];
    while (back.length > 0) {
      const i = back.pop()!;
      if (out.has(i)) continue;
      out.add(i);
      back.push(...this.uses[i]!);
    }
    this.memo.set(key, out);
    return out;
  }

  /**
   * The program with only the kept declarations, after `edits` (which must lie
   * inside kept ones), and how to map a span in it back to the edited
   * program.
   */
  cut(keep: ReadonlySet<number>, edits: readonly TextEdit[]): Cut {
    const source = this.ctx.input.source;
    if (!this.enabled || keep.size === this.decs.length) {
      const text = applyEdits(source, edits);
      return { text, back: (s) => s };
    }
    // Where an offset of the original ends up after the edits (an insertion
    // at the end of a declaration belongs to it).
    const moved = (at: number, end: boolean): number => {
      let out = at;
      for (const e of edits)
        if (e.span.end < at || (e.span.end === at && (end || e.span.start < at)))
          out += e.newText.length - (e.span.end - e.span.start);
      return out;
    };
    const edited = applyEdits(source, edits);
    const segments: { from: number; to: number; at: number }[] = [];
    let text = '';
    this.decs.forEach((d, i) => {
      if (!keep.has(i)) return;
      const from = moved(d.span.start, false);
      const to = moved(d.span.end, true);
      if (text) text += '\n;\n';
      segments.push({ from, to, at: text.length });
      text += edited.slice(from, to);
    });
    text += '\n;\n';
    const back = (s: Span): Span => {
      let seg = segments[0]!;
      for (const g of segments) if (g.at <= s.start) seg = g;
      const shift = seg.from - seg.at;
      return {
        start: Math.min(s.start + shift, seg.to),
        end: Math.min(Math.max(s.end, s.start) + shift, seg.to),
      };
    };
    return { text, back };
  }
}

/** A program cut down to some declarations, and how to map its spans back. */
export interface Cut {
  readonly text: string;
  readonly back: (s: Span) => Span;
}

/** The names a top-level declaration binds, in every namespace; null when they cannot be listed. */
function bindsOf(d: TopDec['dec']): string[] | null {
  const out: string[] = [];
  const pat = (p: Pat): void => {
    switch (p.kind) {
      case 'VarPat':
        out.push(p.name.name);
        return;
      case 'AsPat':
        out.push(p.name.name);
        pat(p.pat);
        return;
      case 'TuplePat':
      case 'ListPat':
        p.elems.forEach(pat);
        return;
      case 'RecordPat':
        for (const f of p.fields) pat(f.pat);
        return;
      case 'ConAppPat':
        pat(p.arg);
        return;
      case 'InfixConPat':
        pat(p.left);
        pat(p.right);
        return;
      case 'AnnotPat':
        pat(p.pat);
        return;
      default:
        return;
    }
  };
  const dec = (x: Dec | StrDec): boolean => {
    switch (x.kind) {
      case 'ValDec':
        for (const b of x.bindings) pat(b.pat);
        return true;
      case 'FunDec':
        for (const b of x.bindings) out.push(b.name.name);
        return true;
      case 'TypeDec':
        for (const b of x.bindings) out.push(b.name.name);
        return true;
      case 'DatatypeDec':
      case 'AbstypeDec':
        for (const b of x.bindings) {
          out.push(b.name.name);
          for (const c of b.constructors) out.push(c.name.name);
        }
        for (const b of x.withtype) out.push(b.name.name);
        return x.kind === 'AbstypeDec' ? x.body.every(dec) : true;
      case 'ExceptionDec':
        for (const b of x.bindings) out.push(b.name.name);
        return true;
      case 'LocalDec':
      case 'LocalStrDec':
        return (x.body as readonly (Dec | StrDec)[]).every(dec);
      case 'StructureDec':
        for (const b of x.bindings) out.push(b.name.name);
        return true;
      case 'DatatypeReplDec':
      case 'OpenDec':
      case 'FixityDec':
        return false;
      case 'FunctorDec':
        // Inside a structure (SML/NJ): binds a functor, no value or type.
        return true;
    }
  };
  switch (d.kind) {
    case 'SignatureDec':
    case 'FunctorDec':
      for (const b of d.bindings) out.push(b.name.name);
      return out;
    default:
      return dec(d) ? out : null;
  }
}
