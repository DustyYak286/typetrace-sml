/**
 * Collects the derivation for one top-level declaration.
 *
 * Lines are recorded as the elaborator works, with their types resolved
 * through the substitution at that moment (so a line shows what was known
 * when it was written). Type variable names ('a, 'b, ...) are assigned when
 * the declaration is finished, in order of first appearance, and notes that
 * mention types are rendered then, with the same names.
 */
import type { NodeId } from '../contracts/ast.js';
import type { Binding, ConstraintId } from '../contracts/constraints.js';
import type { DecTrace, Fact, DerivationRule, TraceLine } from '../contracts/trace.js';
import type { RigidType, Type, TyVarId } from '../contracts/types.js';
import { printType, TypeNamer } from '../types/print.js';

/** A note, possibly mentioning types (printed with the derivation's variable names). */
export type Note = string | ((show: (t: Type) => string) => string);

interface DraftLine {
  index: number;
  fact: Fact;
  rule: DerivationRule;
  from: number[];
  focus: NodeId[];
  note: Note;
  bindings: Binding[];
  constraint: ConstraintId | null;
  /** How notes refer to the subject, e.g. "the body" (defaults to the subject text). */
  label: string | null;
  /** The left side of the fact is a name being declared (`pair` in `type pair = ...`). */
  declares: boolean;
}

export interface LineSpec {
  readonly fact: Fact;
  readonly rule: DerivationRule;
  readonly from?: readonly (number | null | undefined)[];
  readonly focus?: readonly NodeId[];
  readonly note: Note;
  readonly bindings?: readonly Binding[];
  readonly constraint?: ConstraintId | null;
  readonly label?: string | null;
  /**
   * The left side of the fact is the name a declaration introduces (`pair =
   * int * int`): it is shown as written, not renamed as the REPL would name
   * a type after the declaration.
   */
  readonly declares?: boolean;
}

function factTypes(f: Fact): Type[] {
  switch (f.kind) {
    case 'name-error':
      return [];
    case 'has-type':
      return [f.type];
    case 'has-scheme':
      return [f.scheme.body];
    case 'equal':
    case 'clash':
      return [f.left, f.right];
  }
}

/** The written type variables ('a in `x : 'a`, by id) and the unification variables in a type. */
function collectVars(t: Type, written: Map<TyVarId, string>, vars: Set<TyVarId>): void {
  switch (t.tag) {
    case 'var':
      vars.add(t.id);
      return;
    case 'rigid':
      if (!written.has(t.id)) written.set(t.id, t.name);
      return;
    case 'con':
      for (const a of t.args) collectVars(a, written, vars);
      break;
    case 'arrow':
      collectVars(t.from, written, vars);
      collectVars(t.to, written, vars);
      break;
    case 'record':
      for (const f of t.fields) collectVars(f.type, written, vars);
      break;
  }
  if (t.alias) for (const a of t.alias.args) collectVars(a, written, vars);
}

export class TraceBuilder {
  private lines: DraftLine[] = [];
  private dec: NodeId = -1;
  private title = '';
  /** After a clash the derivation stops: later lines would build on a contradiction. */
  private stopped = false;
  private readonly clashLines: { line: DraftLine; clash: number }[] = [];
  /** Variables shown under the name of a written type variable (see nameAs). */
  private readonly chosenNames = new Map<TyVarId, RigidType | string>();
  private readonly finished: {
    trace: DecTrace;
    clashLines: { line: TraceLine; clash: number }[];
  }[] = [];

  private readonly conclusionEvidence = new Map<NodeId, number[]>();

  /** The last visible type of this expression, when contextual checking wrote one. */
  lastTypeLine(node: NodeId): number | null {
    for (let i = this.lines.length - 1; i >= 0; i--) {
      const line = this.lines[i]!;
      if (line.fact.kind === 'has-type' && line.fact.subject.node === node) return line.index;
    }
    return null;
  }

  concludeFrom(node: NodeId, line: number | null): void {
    if (line !== null) this.conclusionEvidence.set(node, [line]);
  }

  conclusionFrom(node: NodeId): readonly number[] {
    return this.conclusionEvidence.get(node) ?? [];
  }

  constructor(
    readonly enabled: boolean,
    private readonly keepFact: (fact: Fact) => boolean = () => true,
  ) {}

  start(dec: NodeId, title: string): void {
    this.lines = [];
    this.dec = dec;
    this.title = title;
    this.stopped = false;
    this.clashLines.length = 0;
    this.chosenNames.clear();
    this.conclusionEvidence.clear();
  }

  get active(): boolean {
    return this.enabled && !this.stopped && this.muted === 0;
  }

  /** Lines written while this is above 0 are dropped (code SML/NJ binds nothing from). */
  private muted = 0;

  /** Run `f` without writing lines. */
  quietly<T>(f: () => T): T {
    this.muted++;
    try {
      return f();
    } finally {
      this.muted--;
    }
  }

  get isStopped(): boolean {
    return this.stopped;
  }

  /** Record a line; returns its index, or null when nothing was recorded. */
  emit(spec: LineSpec): number | null {
    if (!this.active || !this.keepFact(spec.fact)) return null;
    // In citation order: the main reason first ("from (4) and (3)").
    const from = [
      ...new Set(spec.from?.filter((x): x is number => typeof x === 'number' && x > 0)),
    ].filter((x) => x <= this.lines.length);
    const line: DraftLine = {
      index: this.lines.length + 1,
      fact: spec.fact,
      rule: spec.rule,
      from,
      focus: [...new Set(spec.focus ?? subjectNodes(spec.fact))],
      note: spec.note,
      bindings: [...(spec.bindings ?? [])],
      constraint: spec.constraint ?? null,
      label: spec.label ?? null,
      declares: spec.declares ?? false,
    };
    this.lines.push(line);
    return line.index;
  }

  /** Record a clash line (and stop the derivation). */
  emitClash(spec: LineSpec, clashIndex: number): number | null {
    const idx = this.emit(spec);
    if (idx !== null)
      this.clashLines.push({ line: this.lines[idx - 1] as DraftLine, clash: clashIndex });
    this.stop();
    return idx;
  }

  /** Stop the derivation without a clash line (e.g. after an unbound name). */
  stop(): void {
    if (!this.enabled || this.stopped) return;
    this.stopped = true;
    // No line comes after this one, so the variable names are already final:
    // write the notes now, with the types as they are at the clash (the end of
    // the declaration may still default an overloaded type to int).
    const show = this.namer();
    for (const l of this.lines) l.note = this.noteText(l, show, show.renamed);
  }

  line(index: number | null | undefined): Readonly<DraftLine> | undefined {
    if (index === null || index === undefined || index < 1) return undefined;
    return this.lines[index - 1];
  }

  /**
   * A silently assembled pattern can have several component lines. Likewise,
   * one equation in a step can use an equality variable introduced by the
   * preceding equation. Cite the missing component's latest visible witness,
   * including constructors when assembling a compound type. Intrinsic ground
   * premises (bool operands, exception handlers) are supplied by their rule.
   * Never invent a premise for a component that has not been shown yet.
   */
  partsFrom(
    types: readonly Type[],
    from: readonly (number | null)[],
    intrinsicGround = false,
  ): (number | null)[] {
    const components = (ts: readonly Type[], nestedOnly = false) => {
      const out = new Set<string>();
      const visit = (t: Type, nested: boolean) => {
        switch (t.tag) {
          case 'var':
          case 'rigid':
            out.add(`${t.tag}:${t.id}`);
            break;
          case 'con':
            if (!nestedOnly || nested || t.args.length > 0) out.add(`con:${t.con.stamp}`);
            t.args.forEach((a) => visit(a, true));
            break;
          case 'arrow':
            visit(t.from, true);
            visit(t.to, true);
            break;
          case 'record':
            if (t.fields.length === 0 && t.rest === null) out.add('unit');
            t.fields.forEach((f) => visit(f.type, true));
            break;
        }
      };
      ts.forEach((t) => visit(t, false));
      return out;
    };
    const cited = from.flatMap((n) => {
      const l = this.line(n);
      return l ? [l] : [];
    });
    const covered = components(cited.flatMap((l) => factTypes(l.fact)));
    const missing = [...components(types, intrinsicGround)].filter((k) => !covered.has(k));
    const out = [...from];
    for (const key of missing) {
      if (covered.has(key)) continue;
      for (let i = this.lines.length - 1; i >= 0; i--) {
        const l = this.lines[i]!;
        const parts = components(factTypes(l.fact));
        if (!parts.has(key)) continue;
        out.push(l.index);
        for (const k of parts) covered.add(k);
        break;
      }
    }
    // Decomposing a compound comparison need not cite substitutions that
    // changed only a different component. Retain the original subject facts
    // and every equation connected to them or to the equation being emitted.
    const used = components(types);
    for (const l of cited)
      if (l.fact.kind === 'has-type' || l.fact.kind === 'has-scheme')
        for (const k of components(factTypes(l.fact))) used.add(k);
    const pending = out.flatMap((n) => {
      const l = this.line(n);
      return l?.fact.kind === 'equal'
        ? [{ index: l.index, parts: components(factTypes(l.fact)) }]
        : [];
    });
    const keep = new Set<number>();
    let changed = true;
    while (changed) {
      changed = false;
      for (const p of pending)
        if (!keep.has(p.index) && [...p.parts].some((k) => used.has(k))) {
          keep.add(p.index);
          for (const k of p.parts) used.add(k);
          changed = true;
        }
    }
    return out.filter((n) => this.line(n)?.fact.kind !== 'equal' || (n !== null && keep.has(n)));
  }

  /** Record an additional reason without restating an already known type. */
  appendNote(index: number | null, reason: string): void {
    const line = this.line(index) as DraftLine | undefined;
    if (!line || !this.active) return;
    const before = line.note;
    line.note = (show) => `${typeof before === 'string' ? before : before(show)}; ${reason}`;
  }

  /** Add substitution bindings made at an earlier line's step. */
  addBindings(index: number, bindings: readonly Binding[]): void {
    const l = this.line(index) as DraftLine | undefined;
    if (l) l.bindings.push(...bindings);
  }

  /** Attach a constraint to an earlier line that did not have one yet. */
  setConstraint(index: number | null | undefined, c: ConstraintId): void {
    const l = this.line(index) as DraftLine | undefined;
    if (l && l.constraint === null) l.constraint = c;
  }

  /** The subject node of a has-type line, if it is one. */
  subjectOf(index: number | null | undefined): NodeId | null {
    const l = this.line(index);
    if (!l) return null;
    return l.fact.kind === 'has-type' || l.fact.kind === 'has-scheme' ? l.fact.subject.node : null;
  }

  /** What notes call the subject of a line ("the body", or its text). */
  labelOf(index: number | null | undefined): string | null {
    const l = this.line(index);
    if (!l) return null;
    if (l.label) return l.label;
    return l.fact.kind === 'has-type' || l.fact.kind === 'has-scheme' ? l.fact.subject.text : null;
  }

  get count(): number {
    return this.lines.length;
  }

  /**
   * Show a variable as a written type variable: generalizing `fun f (x :
   * 'a) = ...` replaces the written 'a by a fresh variable, which should
   * still read 'a in the final line; a datatype's parameters read as written
   * (`'elem tree`).
   */
  nameAs(id: TyVarId, written: RigidType | string): void {
    if (this.enabled) this.chosenNames.set(id, written);
  }

  /**
   * Names for the variables of the lines so far, in order of appearance,
   * line by line; and the written type variables shown under another name,
   * with the line that first shows each.
   */
  private namer(): ((t: Type) => string) & {
    readonly namer: TypeNamer;
    readonly renamed: readonly { line: number; name: string; shown: string }[];
  } {
    const namer = new TypeNamer();
    // The programmer's own type variables keep their names, so fresh ones
    // must not reuse them: "'a = 'a -> 'b" would read like a circular type.
    const written = new Map<TyVarId, string>();
    const vars = new Set<TyVarId>();
    const firstLine = new Map<TyVarId, number>();
    for (const l of this.lines)
      for (const t of factTypes(l.fact)) {
        collectVars(t, written, vars);
        for (const id of written.keys()) if (!firstLine.has(id)) firstLine.set(id, l.index);
      }
    const taken = new Set([
      ...written.values(),
      ...[...this.chosenNames.values()].map((r) => (typeof r === 'string' ? r : r.name)),
    ]);
    namer.reserve(taken);
    // Two different written type variables with one name (the inner one bound
    // by `fun 'a g` inside a function with its own 'a): the later one is
    // shown as 'a2, so a student can tell them apart.
    const shown = new Map<string, TyVarId>();
    const renamed: { line: number; name: string; shown: string }[] = [];
    for (const [id, name] of written) {
      if (!shown.has(name)) {
        shown.set(name, id);
        continue;
      }
      let k = 2;
      while (taken.has(`${name}${k}`)) k++;
      const other = `${name}${k}`;
      taken.add(other);
      namer.reserve([other]);
      namer.assign(id, other);
      renamed.push({ line: firstLine.get(id) ?? 0, name, shown: other });
    }
    for (const [id, r] of this.chosenNames)
      if (vars.has(id)) namer.assign(id, typeof r === 'string' ? r : namer.written(r.id, r.name));
    const show = (t: Type) => printType(t, { namer });
    for (const l of this.lines) {
      switch (l.fact.kind) {
        case 'has-type':
          show(l.fact.type);
          break;
        case 'equal':
        case 'clash':
          show(l.fact.left);
          show(l.fact.right);
          break;
        case 'has-scheme':
          show(l.fact.scheme.body);
          break;
      }
    }
    return Object.assign(show, { namer, renamed });
  }

  /** A line's note, with types named by `show`, and what a renamed written variable is. */
  private noteText(
    l: DraftLine,
    show: (t: Type) => string,
    renamed: readonly { line: number; name: string; shown: string }[],
  ): string {
    const text = typeof l.note === 'string' ? l.note : l.note(show);
    const here = renamed.filter((r) => r.line === l.index);
    return here.reduce(
      (n, r) =>
        `${n}; this ${r.name} is a new type variable, shown as ${r.shown} to tell it from the ${r.name} before`,
      text,
    );
  }

  /**
   * End the derivation. `display` renames the type constructors of its types
   * as the REPL names them after the declaration (`?.t` for a datatype since
   * shadowed); notes already written when the derivation stopped keep theirs.
   */
  finish(display?: (t: Type) => Type): void {
    if (!this.enabled) return;
    if (display)
      for (const l of this.lines) {
        l.fact = displayFact(l.fact, display, l.declares);
        l.bindings = l.bindings.map((b) => ({ ...b, to: display(b.to) }));
      }
    const named = this.namer();
    const namer = named.namer;
    const show = display ? (t: Type) => named(display(t)) : named;
    const lines: TraceLine[] = this.lines.map((l) => ({
      index: l.index,
      fact: l.fact,
      rule: l.rule,
      from: l.from,
      focus: l.focus,
      note: this.stopped ? (l.note as string) : this.noteText(l, show, named.renamed),
      bindings: l.bindings,
      constraint: l.constraint,
    }));
    const clashLines = this.clashLines.map((c) => ({
      line: lines[c.line.index - 1] as TraceLine,
      clash: c.clash,
    }));
    this.finished.push({
      trace: { dec: this.dec, title: this.title, lines, varNames: namer.toRecord() },
      clashLines,
    });
  }

  get traces(): DecTrace[] {
    return this.finished.map((f) => f.trace);
  }

  /** Clash lines of all finished traces, with the clash index each one reports. */
  get allClashLines(): readonly { line: TraceLine; clash: number }[] {
    return this.finished.flatMap((f) => f.clashLines);
  }
}

function displayFact(f: Fact, display: (t: Type) => Type, declares: boolean): Fact {
  switch (f.kind) {
    case 'name-error':
      return f;
    case 'has-type':
      return { ...f, type: display(f.type) };
    case 'equal':
    case 'clash':
      return { ...f, left: declares ? f.left : display(f.left), right: display(f.right) };
    case 'has-scheme':
      return { ...f, scheme: { ...f.scheme, body: display(f.scheme.body) } };
  }
}

function subjectNodes(f: Fact): NodeId[] {
  return f.kind === 'has-type' || f.kind === 'has-scheme' ? [f.subject.node] : [];
}
