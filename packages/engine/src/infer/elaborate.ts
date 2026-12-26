/**
 * Core-language elaboration: infers types for expressions, patterns and
 * declarations, records every constraint with its provenance, and writes the
 * derivation as it goes.
 *
 * The method:
 *  - a function starts fully general ('a -> 'b), its inputs and body take
 *    those types (rules 1 and 2);
 *  - known types (operators, constructors, earlier definitions) are written
 *    down when used, and their parameter types are pushed onto the arguments
 *    ("x : int, from mod's input type"), so a value that gets a second type
 *    produces an equation ("'a = int", rule 7);
 *  - literals, patterns and clauses fix the rest (rules 3 to 6);
 *  - at the end the start type is resolved, and what stayed unknown is
 *    polymorphic (rule 8).
 *
 * The algorithm underneath is Hindley-Milner with levels, online
 * unification (solver.ts), the value restriction, equality types,
 * overloading resolved at the end of each top-level declaration (as SML/NJ
 * does), flexible records and explicitly scoped type variables.
 */
import type {
  AnyNode,
  ConBind,
  DatBind,
  DatatypeDec,
  DatatypeReplDec,
  Dec,
  Exp,
  ExceptionDec,
  FunBind,
  FunDec,
  LongId,
  MatchRule,
  NodeId,
  Pat,
  TopDec,
  SCon,
  TyExp,
  TypBind,
  TypeDec,
  ValDec,
  VarExp,
} from '../contracts/ast.js';
import type {
  Binding,
  Constraint,
  ConstraintId,
  EqualConstraint,
  RawClash,
  Reason,
} from '../contracts/constraints.js';
import type { Diagnostic, DiagnosticCode } from '../contracts/diagnostics.js';
import type { Env, StructureEnv, TypeBinding, ValueBinding } from '../contracts/env.js';
import type { TopBinding } from '../contracts/result.js';
import { SourceFile, type Span } from '../contracts/span.js';
import type { Fact, DerivationRule } from '../contracts/trace.js';
import {
  arrow,
  arrows,
  con,
  isTupleRecord,
  monoScheme,
  record,
  tuple,
  tvar,
  typeEquals,
  unitType,
  type RecordField,
  type RecordType,
  type RigidType,
  type Scheme,
  type TyCon,
  type Type,
  type TyVarId,
  type VarType,
} from '../contracts/types.js';
import { initialEnv } from '../basis/initial.js';
import { boolType, exnType, FIRST_USER_STAMP, listOf, TYCONS } from '../types/builtins.js';
import { displayType, printTypeIn } from '../modules/display.js';
import { ERROR_STAMP } from '../modules/semantics.js';
import { printType, TypeNamer } from '../types/print.js';
import { tyvarName } from '../types/term.js';
import {
  concatDeltas,
  emptyDelta,
  extendEnv,
  lookupStructure,
  lookupStructurePath,
  lookupType,
  lookupValue,
  deltaToStructure,
  structureToDelta,
  type EnvDelta,
} from './env.js';
import {
  describeType,
  displayText,
  ordinal,
  overloadNotDefinedNote,
  returnsNote,
  typeList,
} from './notes.js';
import { isTypeConstant, overloadMembers, Solver } from './solver.js';
import { integerProblem, realProblem, type LiteralProblem } from './literals.js';
import {
  isNonExpansive,
  literalType,
  simpleVarPat,
  tyvarsOfTy,
  unguardedTyvars,
} from './syntax.js';
import { TraceBuilder, type Note } from './trace-builder.js';

// ---------------------------------------------------------------------------
// Public shapes
// ---------------------------------------------------------------------------

/** Where elaboration currently is. */
export interface Scope {
  readonly env: Env;
  /** Let-depth: 0 at top level; variables deeper than a binding's level generalize. */
  readonly level: number;
  /** Explicit type variables in scope ('a in annotations), and datatype parameters. */
  readonly tyvars: ReadonlyMap<string, Type>;
  /** Structure path for type constructors declared here (["S"] inside `structure S`). */
  readonly path: readonly string[];
  /**
   * Inside a match (the body of a fn, case, handle or fun clause), exception
   * payloads may use implicitly scoped type variables too.
   */
  readonly inMatch?: boolean;
  /** Explicitly bound variables may also occur in local exception payloads. */
  readonly explicitTyvars?: ReadonlySet<TyVarId>;
}

/** A value a declaration binds, before the final lines of its derivation are written. */
export interface BoundValue {
  readonly name: string;
  readonly binding: ValueBinding;
  /** Binding occurrence (fun name, variable pattern, constructor). */
  readonly node: NodeId;
  readonly span: Span;
  /** Was it generalized? (false: the value restriction applied.) */
  readonly generalized: boolean;
  /** The trace line that started its derivation. */
  readonly startLine: number | null;
  /** The type its derivation started from ('a -> 'b for a fun). */
  readonly startType: Type;
}

/** A non-value top-level binding (datatype, type, exception) as the REPL prints it. */
export interface DeclaredThing {
  readonly name: string;
  readonly kind: 'datatype' | 'type' | 'exn' | 'con';
  readonly printed: string;
  readonly node: NodeId;
  readonly span: Span;
}

export interface DecResult {
  readonly delta: EnvDelta;
  readonly values: readonly BoundValue[];
  readonly things: readonly DeclaredThing[];
}

const emptyResult: DecResult = { delta: emptyDelta, values: [], things: [] };

export interface ElaborateOptions {
  readonly source: string;
  readonly trace: boolean;
  /**
   * Curried functions (FunBind nodes) to type the way SML/NJ does: as
   * `fn x1 => fn x2 => case (x1, x2) of ...`, with only `'a -> 'b` known for
   * the function inside its own body. check() asks for this when such a
   * function is used in its own declaration and that declaration failed:
   * the errors then match SML/NJ's.
   */
  readonly curriedAsFn?: ReadonlySet<NodeId>;
  /**
   * The program can reach integer and word types besides int and word
   * (IntInf.int, Word8.word, ...). Then an int or word literal has SML/NJ's
   * overloaded type ('Z[INT]: any integer type, int by default) instead of
   * plain int, as the context may make it another integer type.
   */
  readonly wideNumbers?: boolean;
}

// ---------------------------------------------------------------------------
// Internal shapes
// ---------------------------------------------------------------------------

interface Typed {
  readonly type: Type;
  /** The trace line that states this type (null if none was written). */
  readonly line: number | null;
}

interface Slot {
  readonly cid: ConstraintId;
  readonly path: readonly string[];
}

/** What the context expects of an expression (checking mode). */
interface Expect {
  readonly type: Type;
  readonly reason: Reason;
  readonly node: NodeId;
  readonly span: Span;
  readonly related: readonly NodeId[];
  /** Lines the expectation comes from (cited by the line that states it). */
  readonly from: readonly (number | null)[];
  /**
   * Lines that establish the expected type itself (cited by equations and
   * clashes). Defaults to `from`; differs when `from` also cites the context,
   * as in "x : int, from (4) and the function definition".
   */
  readonly typeFrom?: readonly (number | null)[];
  /** Rule of the line that states the expectation. */
  readonly rule: DerivationRule;
  /** The expression's role, for notes: "mod's first argument", "the result". */
  readonly role: string;
  /** Note for the line stating the expectation (default: "<text> is <role>"). */
  readonly note?: Note;
  /** Write "e : expected" before working out e (rule 2: "the body is the result"). */
  readonly announce: boolean;
  /**
   * The expression (by node) whose expected type the line in `from` already
   * states (a written type): it is not stated again.
   */
  readonly stated?: NodeId;
  /** How later notes refer to the announced expression ("the body"). */
  readonly label?: string;
  /** Note for equations when the two sides are about different code. */
  readonly unifyNote?: Note;
  readonly slot?: Slot;
  /**
   * The error site the expectation comes from: a disagreement with it is that
   * site's error (`(3 + 4) / 2` is one error at `/`, as in SML/NJ).
   */
  readonly site?: ErrorSite;
  /**
   * The expression's type, already worked out: SML/NJ types all the parts of
   * a tuple before comparing any of them with what is expected.
   */
  readonly synthed?: Typed;
}

interface ErrorSite {
  hit: boolean;
}

interface PatWhy {
  readonly reason: Reason;
  readonly node: NodeId;
  readonly span: Span;
  readonly related: readonly NodeId[];
  /** Rule for the line that introduces a variable. */
  readonly rule: DerivationRule;
  readonly from: readonly (number | null)[];
  /** "the input", "the first input", "Node's argument". */
  readonly role: string;
  readonly slot?: Slot;
  /**
   * A fresh variable standing for the pattern's type (SML/NJ types each rule
   * of a match on its own): binding it writes no line, the pattern's own
   * lines say what it is.
   */
  readonly silentFor?: Type;
  /** Note for the equation between the pattern's type and the expected one. */
  readonly matchNote?: Note;
}

/** How the later rules of a match are compared with the first. */
interface AgreeHow {
  readonly patReason: Reason;
  readonly resultReason: Reason;
  readonly patNote: string;
  readonly resultNote: string;
}

interface PatVar {
  readonly name: string;
  readonly node: NodeId;
  readonly span: Span;
  readonly type: Type;
  readonly line: number | null;
}

type PatBinds = Map<string, PatVar>;

interface PendingOverload {
  readonly v: VarType;
  readonly op: string;
  readonly node: NodeId;
  readonly line: number | null;
  /** The overload constraint written for this use. */
  readonly constraint: ConstraintId;
}

const BASE_TITLE_MAX = 40;

// ---------------------------------------------------------------------------
// The elaborator
// ---------------------------------------------------------------------------

export class Elaborator {
  readonly solver = new Solver(0);
  readonly trace: TraceBuilder;
  readonly file: SourceFile;

  private readonly constraintDrafts: (Constraint | null)[] = [];
  private readonly traceLineOf = new Map<ConstraintId, number>();
  readonly clashes: RawClash[] = [];
  readonly diagnostics: Diagnostic[] = [];
  /** Number of clashes already found when each direct diagnostic was reported. */
  readonly diagnosticClashCounts: number[] = [];
  readonly nodeTypes = new Map<NodeId, Type>();
  readonly nodeSchemes = new Map<NodeId, Scheme>();
  readonly topBindings: TopBinding[] = [];

  private stamp = FIRST_USER_STAMP;
  /** Lines (in the current derivation) that state the type of a bound name, by binding node. */
  private binderLines = new Map<NodeId, number>();
  /** Lines where a variable was bound, by variable id (for "substitute" lines). */
  private varLines = new Map<TyVarId, number>();
  /** Lines about a variable, by line: the variable's binding node (see sameSubjectNote). */
  private lineValue = new Map<number, NodeId>();
  /** Binding nodes of monomorphic local names (inputs, pattern variables). */
  private readonly monoLocals = new Set<NodeId>();
  /** Binding nodes of functions being defined (recursive uses inside their own body). */
  private readonly recursive = new Set<NodeId>();
  /** Binders of declarations that failed earlier in the current phrase. */
  private readonly failedBinders = new Set<NodeId>();
  /** "fun shout, line 1": where a top-level name came from, for notes. */
  private readonly originInfo = new Map<NodeId, string>();
  /** The constructors of each datatype declared so far, by stamp (for `datatype t = datatype u`). */
  private readonly datatypeConstructors = new Map<number, [string, ValueBinding][]>();
  /** Variables of patterns SML/NJ binds nothing from (`Var x` with Var unbound), with the pattern. */
  private lostPatVars = new Map<string, string>();
  /**
   * Names whose top-level declaration failed (SML/NJ then reports them
   * unbound), with its line; `dependent` when the declaration itself had no
   * error but used a name whose declaration failed earlier in its phrase.
   */
  private readonly failedNames = new Map<string, { line: number; dependent: boolean }>();

  // Per top-level declaration
  private decFailed = false;
  private unknownWrittenType = false;
  /** Where the current top-level declaration's errors are (SML/NJ's "in expression" regions). */
  private decErrorSpans: Span[] = [];
  private pending: PendingOverload[] = [];
  /** Int and word literals whose type is not known yet: their range is checked at the end. */
  private pendingLiterals: {
    readonly value: SCon;
    readonly node: NodeId;
    readonly span: Span;
    readonly type: Type;
  }[] = [];
  /** Stamps of the dummy types (?.X1, ...) the current top-level declaration introduced. */
  private readonly dummies = new Set<number>();

  private readonly curriedAsFn: ReadonlySet<NodeId>;

  constructor(opts: ElaborateOptions) {
    this.file = new SourceFile(opts.source);
    this.trace = new TraceBuilder(opts.trace, (fact) => {
      // Recovery types are compiler bookkeeping, not facts about the program.
      const visited = new Set<Type>();
      const bad = (t: Type): boolean => {
        const p = this.solver.prune(t);
        if (visited.has(p)) return false;
        visited.add(p);
        if (this.isErrorType(p)) return true;
        if (p.tag === 'arrow') return bad(p.from) || bad(p.to);
        if (p.tag === 'record') return p.fields.some((f) => bad(f.type));
        if (p.tag === 'con') return p.args.some(bad);
        return false;
      };
      if (fact.kind === 'has-type') return !bad(fact.type);
      if (fact.kind === 'has-scheme') return !bad(fact.scheme.body);
      if (fact.kind === 'equal') return !bad(fact.left) && !bad(fact.right);
      return true;
    });
    this.curriedAsFn = opts.curriedAsFn ?? new Set();
    this.solver.wide = opts.wideNumbers ?? false;
  }

  /** "2 is an int"; for an overloaded literal, what its type variable can become. */
  private literalNote(text: string, t: Type): Note {
    const kind = t.tag === 'var' ? this.solver.literalKind(t.id) : undefined;
    if (kind === 'int')
      return `${text} is an integer constant: an int, unless the code around it needs another integer type (such as IntInf.int)`;
    if (kind === 'word')
      return `${text} is a word constant: a word, unless the code around it needs another word type (such as Word8.word)`;
    return (show) => `${text} is ${describeType(t, show)}`;
  }

  /**
   * The type of a literal: plain int, word, real, string or char; with
   * `wideNumbers`, an int or word literal gets a variable that can only
   * become an integer (word) type.
   */
  private literalTypeAt(c: SCon, level: number): Type {
    if ((this.solver.wide || this.unknownWrittenType) && (c.type === 'int' || c.type === 'word'))
      return this.solver.freshLiteral(level, c.type);
    return literalType(c);
  }

  /**
   * Whether a constant can have type t: its own type, or (when the program
   * uses other sizes of int and word) any type of its kind, as 0w0 can be a
   * Word8.word.
   */
  private literalCanBe(c: SCon, t: Type, level: number): boolean {
    const own = this.literalTypeAt(c, level);
    if (typeEquals(own, t)) return true;
    if (own.tag !== 'var' || !this.solver.isOverloaded(own)) return false;
    if (t.tag !== 'con' || t.args.length > 0) return false;
    return this.solver.membersOf(own).some((m) => m.stamp === t.con.stamp);
  }

  // -------------------------------------------------------------------------
  // Small utilities
  // -------------------------------------------------------------------------

  text(n: { readonly span: Span }): string {
    return displayText(this.file.slice(n.span));
  }

  lineOf(n: { readonly span: Span }): number {
    return this.file.locate(n.span.start).line;
  }

  freshStamp(): number {
    return this.stamp++;
  }

  get failed(): boolean {
    return this.decFailed;
  }

  /** Expressions being checked where SML/NJ reports at most one error (innermost last). */
  private readonly sites: ErrorSite[] = [];
  /**
   * Where a unification checked piece by piece (a tuple against its expected
   * type) first clashed. SML/NJ unifies left to right and stops there.
   */
  private readonly clashAt = new Map<ConstraintId, readonly string[]>();

  /** Dummy type stamps of the current top-level declaration. */
  get decDummies(): ReadonlySet<number> {
    return this.dummies;
  }

  /** Every node's type so far, resolved when read. */
  get resolvedNodeTypes(): ReadonlyMap<NodeId, Type> {
    return new ResolvedTypes(this.nodeTypes, (t) => this.resolve(t));
  }

  markFailed(): void {
    this.decFailed = true;
  }

  /** The type of code that failed to type check: anything can come of it. */
  /** SML/NJ's error type: the type of code that failed to type check (Solver.markError). */
  private errorType(level: number): VarType {
    const v = this.solver.fresh(level);
    this.solver.markError(v.id);
    return v;
  }

  /** Whether this type is the type of code that failed to type check. */
  private isErrorType(t: Type): boolean {
    const p = this.solver.prune(t);
    return (
      (p.tag === 'var' && this.solver.isError(p.id)) ||
      (p.tag === 'con' && this.solver.isErrorConstructor(p.con.stamp))
    );
  }

  /** The declaration has an error here. */
  private failAt(span: Span): void {
    this.decFailed = true;
    this.decErrorSpans.push(span);
  }

  private setNodeType(id: NodeId, t: Type): void {
    this.nodeTypes.set(id, t);
  }

  private resolve(t: Type): Type {
    return this.solver.resolve(t);
  }

  /** Report a diagnostic found during elaboration (unbound names, arity, ...). */
  error(
    code: DiagnosticCode,
    span: Span,
    message: string,
    detail: string,
    smlnjMessage: string | null,
    severity: 'error' | 'warning' = 'error',
  ): void {
    this.diagnosticClashCounts.push(this.clashes.length);
    this.diagnostics.push({
      severity,
      phase: 'elaborate',
      code,
      span,
      message,
      detail: code.startsWith('UNBOUND_')
        ? `SML/NJ reports this before it checks types. ${detail}`
        : detail,
      conflict: null,
      suspects: [],
      fixes: [],
      traceRef: null,
      smlnjMessage,
    });
    if (severity === 'error') {
      this.failAt(span);
      // Name resolution does not stop type checking. The check pipeline presents
      // these diagnostics before the type derivation, including names after a clash.
      if (
        !code.startsWith('UNBOUND_') ||
        (code === 'UNBOUND_CONSTRUCTOR' && !message.includes('is not a defined constructor'))
      )
        this.trace.stop();
    }
  }

  // -------------------------------------------------------------------------
  // Constraints and unification
  // -------------------------------------------------------------------------

  private reserveConstraint(): ConstraintId {
    this.constraintDrafts.push(null);
    return this.constraintDrafts.length - 1;
  }

  private fillConstraint(id: ConstraintId, c: Constraint): void {
    this.constraintDrafts[id] = c;
  }

  addConstraint(make: (id: ConstraintId) => Constraint): ConstraintId {
    const id = this.reserveConstraint();
    this.fillConstraint(id, make(id));
    return id;
  }

  /**
   * When elaborating a declaration stops halfway (its expression is too deep
   * for the stack), the constraints it reserved have nothing to say: fill
   * them with one that always holds, so ids stay dense.
   */
  fillAbandonedConstraints(node: NodeId, span: Span): void {
    this.constraintDrafts.forEach((c, id) => {
      if (c === null)
        this.fillConstraint(
          id,
          this.equalConstraint(id, unitType, unitType, 'tuple-record', node, span),
        );
    });
  }

  private equalConstraint(
    id: ConstraintId,
    expected: Type,
    actual: Type,
    reason: Reason,
    node: NodeId,
    span: Span,
    related: readonly NodeId[] = [],
  ): EqualConstraint {
    return {
      kind: 'equal',
      id,
      expected,
      actual,
      prov: { reason, node, span, related: [...related], traceLine: null },
    };
  }

  private noteTraceLine(cid: ConstraintId, line: number | null): void {
    if (line === null) return;
    const old = this.traceLineOf.get(cid);
    if (old === undefined || line < old) this.traceLineOf.set(cid, line);
  }

  /** All constraints with their trace lines filled in. */
  get constraints(): Constraint[] {
    return this.constraintDrafts.map((c, id) => {
      if (c === null) throw new Error(`constraint ${id} was reserved but never filled`);
      const traceLine = this.traceLineOf.get(id) ?? null;
      return { ...c, prov: { ...c.prov, traceLine } } as Constraint;
    });
  }

  /**
   * Make `expected` and `actual` equal, writing one equation line per
   * variable bound, or a clash line if they cannot be equal.
   */
  relate(a: {
    expected: Type;
    actual: Type;
    reason: Reason;
    node: NodeId;
    span: Span;
    related?: readonly NodeId[];
    slot?: Slot;
    fromE: readonly (number | null)[];
    fromA: readonly (number | null)[];
    patch?: readonly (number | null)[];
    rule?: DerivationRule;
    note: Note;
    clashNote?: Note;
    focus?: readonly NodeId[];
    site?: ErrorSite;
    /** Write no equation lines (the variable being bound was never shown). */
    silent?: boolean;
    /** An explicit check note takes precedence over the same-value shorthand. */
    preferNote?: boolean;
    /** Show the function types before decomposing a higher-order argument. */
    whole?: boolean;
    /** Keep a required contextual check visible even when it binds no variable. */
    explicit?: boolean;
  }): { ok: boolean; lines: number[] } {
    const cid =
      a.slot?.cid ??
      this.addConstraint((id) =>
        this.equalConstraint(id, a.expected, a.actual, a.reason, a.node, a.span, a.related),
      );
    for (const p of a.patch ?? []) {
      if (p === null) continue;
      this.trace.setConstraint(p, cid);
      this.noteTraceLine(cid, p);
    }
    // An equation cites the two facts it equates, older first ("from (2) and
    // (5)"), and the equations that changed them since they were written.
    const updates = [
      ...this.linesSince(a.expected, latest(a.fromE)),
      ...this.linesSince(a.actual, latest(a.fromA)),
    ];
    // How the records of both sides look now, to show a flexible one closing.
    const flexible =
      this.trace.active && !a.silent ? this.flexibleRecords([a.expected, a.actual]) : null;
    const wholeE = this.resolve(a.expected);
    const wholeA = this.resolve(a.actual);
    const res = this.solver.unify(a.expected, a.actual, cid, a.slot?.path ?? []);
    const facts = [...a.fromE, ...a.fromA].sort((x, y) => (x ?? 0) - (y ?? 0));
    const focus = [...(a.focus ?? this.focusOf(facts))];
    const from = [...facts, ...updates].sort((x, y) => (x ?? 0) - (y ?? 0));
    const lines: number[] = [];
    if (res.ok) {
      if (a.silent) return { ok: true, lines };
      const note = a.preferNote ? a.note : (this.sameSubjectNote(a.fromE, a.fromA) ?? a.note);
      let equationFrom = from;
      if (
        (a.whole &&
          wholeE.tag === 'arrow' &&
          wholeA.tag === 'arrow' &&
          !typeEquals(wholeE, wholeA)) ||
        // A required check is shown when it teaches something: `bool = bool`
        // (a condition that is already a bool) says nothing new.
        (a.explicit &&
          !typeEquals(wholeE, wholeA) &&
          (res.bindings.length === 0 || (wholeE.tag !== 'var' && wholeA.tag !== 'var')))
      ) {
        const whole = this.trace.emit({
          fact: { kind: 'equal', left: wholeE, right: wholeA },
          rule: a.explicit ? (a.rule ?? 'unify') : 'unify',
          from: this.trace.partsFrom([wholeE, wholeA], from),
          focus,
          note: a.note,
          constraint: cid,
        });
        if (whole !== null) {
          lines.push(whole);
          equationFrom = [whole];
          this.noteTraceLine(cid, whole);
        }
      }
      const renames: Binding[] = [];
      // A variable that must now support equality first ('f = ''g), so the
      // new ''g is there before an equation uses it.
      const eqFirst = (b: Binding) => {
        const to = this.resolve(b.to);
        return to.tag === 'var' && to.eq && !this.solver.varType(b.var).eq ? 0 : 1;
      };
      const ordered = [...res.bindings].sort((x, y) => eqFirst(x) - eqFirst(y));
      for (const b of ordered) {
        if (this.solver.isRow(b.var)) {
          const line = this.rowLine(b, flexible, { from, focus, note, cid });
          if (line === null) renames.push(b);
          else {
            lines.push(line);
            this.varLines.set(b.var, line);
            this.noteTraceLine(cid, line);
          }
          continue;
        }
        const v = this.solver.varType(b.var);
        const to = this.resolve(b.to);
        // Meeting the error type of code that failed says nothing new.
        if (to.tag === 'var' && this.solver.isError(to.id)) continue;
        const eqProp = to.tag === 'var' && to.eq && !v.eq;
        const line = this.trace.emit({
          fact: { kind: 'equal', left: v, right: to },
          rule: eqProp ? 'equality-type' : (a.rule ?? 'unify'),
          from: this.trace.partsFrom(
            [v, to],
            equationFrom,
            a.reason === 'bool-operand' ||
              a.reason === 'raise' ||
              a.note === 'handlers match exceptions',
          ),
          focus,
          note: eqProp ? 'this type must support equality (=)' : note,
          bindings: [b],
          constraint: cid,
        });
        if (line !== null) {
          lines.push(line);
          this.varLines.set(b.var, line);
          this.noteTraceLine(cid, line);
        }
      }
      // A row that only gets a new name changes nothing a student sees; its
      // binding goes with this step's last line, so the bindings stay complete.
      const last = lines[lines.length - 1] ?? null;
      if (renames.length > 0 && last !== null) this.trace.addBindings(last, renames);
      return { ok: true, lines };
    }
    if (a.slot) {
      const path = res.clash.kind === 'mismatch' ? res.clash.path : a.slot.path;
      const at = this.clashAt.get(a.slot.cid);
      if (!at || precedes(path, at)) this.clashAt.set(a.slot.cid, path);
    }
    // One error per place SML/NJ would report one ("in expression: ..."): a
    // second disagreement at the same site is a consequence of the first.
    const site = a.site ?? this.sites[this.sites.length - 1];
    if (site?.hit) {
      this.decFailed = true;
      return { ok: false, lines: [] };
    }
    if (site) site.hit = true;
    this.decErrorSpans.push(a.span);
    const clashIndex = this.clashes.push(res.clash) - 1;
    const [left, right] = clashSides(res.clash, this.resolve(a.expected), this.resolve(a.actual));
    const line = this.trace.emitClash(
      {
        fact: { kind: 'clash', left, right, diagnostic: -1 },
        // Two types that cannot be equal: whatever the step was for.
        rule: a.rule === undefined || a.rule === 'start-general' ? 'unify' : a.rule,
        from,
        focus,
        note: a.clashNote ?? a.note,
        constraint: cid,
      },
      clashIndex,
    );
    if (line !== null) {
      lines.push(line);
      this.noteTraceLine(cid, line);
    }
    this.decFailed = true;
    return { ok: false, lines };
  }

  private focusOf(lines: readonly (number | null)[]): NodeId[] {
    const out: NodeId[] = [];
    for (const l of lines) {
      const n = this.trace.subjectOf(l);
      if (n !== null && !out.includes(n)) out.push(n);
    }
    return out;
  }

  /**
   * "x cannot have two different types" when both sides are about the same
   * value: the same code, or the same variable (its binding and a use of it,
   * or a written type and what it is written on). Two occurrences of one
   * name are different values when each has a type of its own (the two SOMEs
   * of `SOME (SOME x)`, two variables both named x).
   */
  private sameSubjectNote(
    fromE: readonly (number | null)[],
    fromA: readonly (number | null)[],
  ): string | null {
    const e = fromE.find((l) => l !== null && this.trace.subjectOf(l) !== null) ?? null;
    const a = fromA.find((l) => l !== null && this.trace.subjectOf(l) !== null) ?? null;
    if (e === null || a === null) return null;
    if (this.valueOfLine(e) !== this.valueOfLine(a)) return null;
    return `${displayText(this.trace.labelOf(e) ?? this.trace.labelOf(a) ?? 'it', 30)} cannot have two different types`;
  }

  /** The value a line is about: its subject, or the variable it states the type of. */
  private valueOfLine(line: number): NodeId | null {
    return this.lineValue.get(line) ?? this.trace.subjectOf(line);
  }

  /** Record that a line is about the value `v` (a variable's binding node). */
  private about(line: number | null, v: NodeId): void {
    if (line !== null) this.lineValue.set(line, v);
  }

  /**
   * The value an expression stands for: a variable bound in a pattern (one
   * value wherever it is used), or the expression itself. A use of a
   * polymorphic name is a value of its own (each use has its own type).
   */
  private valueOfExp(e: Exp, s: Scope): NodeId {
    if (e.kind === 'VarExp') {
      const r = lookupValue(s.env, e.name);
      if (r.ok && r.value.origin !== null && this.monoLocals.has(r.value.origin))
        return r.value.origin;
    }
    return e.id;
  }

  /**
   * Equations written after line `base` that bound type variables of `t` (the
   * type as that line stated it): a fact that follows from that line follows
   * from them too, as in "halved : int -> int, from (1), (6) and
   * (9)". An equation already written when `base` was is part of `base`.
   */
  private linesSince(t: Type, base: number | null): number[] {
    const out = new Set<number>();
    const seen = new Set<TyVarId>();
    const follow = (id: TyVarId, after: number) => {
      if (seen.has(id)) return;
      seen.add(id);
      const b = this.solver.boundTo(id);
      if (b === undefined) return;
      const l = this.varLines.get(id);
      if (l !== undefined && l > after) {
        out.add(l);
        go(b, l);
      } else go(b, after);
    };
    const go = (u: Type, after: number): void => {
      switch (u.tag) {
        case 'var':
          return follow(u.id, after);
        case 'rigid':
          return;
        case 'con':
          for (const x of u.args) go(x, after);
          return;
        case 'arrow':
          go(u.from, after);
          go(u.to, after);
          return;
        case 'record':
          for (const f of u.fields) go(f.type, after);
          if (u.rest !== null) follow(u.rest, after);
          return;
      }
    };
    go(t, base ?? 0);
    return [...out].sort((x, y) => x - y);
  }

  /**
   * Equations since line `base` that made a variable type into the type it
   * is now at the top (f : 'a, then 'a = 'd -> 'e): what using it as a
   * function cites.
   */
  private shapeLines(t: Type, base: number | null): number[] {
    const out: number[] = [];
    let after = base ?? 0;
    let u = t;
    while (u.tag === 'var') {
      const b = this.solver.boundTo(u.id);
      if (b === undefined) break;
      const l = this.varLines.get(u.id);
      if (l !== undefined && l > after) {
        out.push(l);
        after = l;
      }
      u = b;
    }
    return out;
  }

  /** A fact and the equations that changed it since: what a line using it cites. */
  private cite(t: Typed): (number | null)[] {
    return [t.line, ...this.linesSince(t.type, t.line)];
  }

  /**
   * What the parts of an expected tuple or list type come from: the lines of
   * the whole type and the equations that changed it since.
   */
  private partsFrom(ex: Expect): { from: (number | null)[]; typeFrom: (number | null)[] } {
    const src = ex.typeFrom ?? ex.from;
    const since = this.linesSince(ex.type, latest(src));
    return { from: [...ex.from, ...since], typeFrom: [...src, ...since] };
  }

  /** The lines an expectation's type comes from, with the equations that changed it since. */
  private expectFrom(ex: Expect): (number | null)[] {
    return [...ex.from, ...this.linesSince(ex.type, latest(ex.typeFrom ?? ex.from))];
  }

  /** The lines a pattern's expected type comes from, with the equations that changed it since. */
  private patFrom(why: PatWhy, expected: Type): (number | null)[] {
    return [...why.from, ...this.linesSince(expected, latest(why.from))];
  }

  /**
   * The flexible records (`{a:'c, ...}`) inside some types, by row, as they
   * are now: when a row is bound, the line shows the record before and after.
   */
  private flexibleRecords(ts: readonly Type[]): Map<TyVarId, RecordType> {
    const out = new Map<TyVarId, RecordType>();
    const go = (u: Type): void => {
      switch (u.tag) {
        case 'var':
        case 'rigid':
          return;
        case 'con':
          u.args.forEach(go);
          return;
        case 'arrow':
          go(u.from);
          go(u.to);
          return;
        case 'record':
          u.fields.forEach((f) => go(f.type));
          if (u.rest !== null && !out.has(u.rest)) out.set(u.rest, u);
          return;
      }
    };
    for (const t of ts) go(this.resolve(t));
    return out;
  }

  /**
   * The line for a record row getting bound: the flexible record it ends
   * (`{a:int, ...}`) and what it is now (`{a:int, b:bool}`). Null when the
   * row only gets a new name (no new fields): nothing to show.
   */
  private rowLine(
    b: Binding,
    flexible: ReadonlyMap<TyVarId, RecordType> | null,
    at: { from: (number | null)[]; focus: NodeId[]; note: Note; cid: ConstraintId },
  ): number | null {
    const to = b.to;
    if (to.tag !== 'record' || to.fields.length === 0) return null;
    const before = flexible?.get(b.var);
    if (!before) return null;
    // The fields as they are now (earlier lines of this step may have fixed them).
    const left = record(
      before.fields.map((f) => ({ label: f.label, type: this.resolve(f.type) })),
      b.var,
    );
    const right = this.resolve(record(before.fields, b.var));
    return this.trace.emit({
      fact: { kind: 'equal', left, right },
      rule: 'unify',
      from: at.from,
      focus: at.focus,
      note: at.note,
      bindings: [b],
      constraint: at.cid,
    });
  }

  private emitHas(
    node: NodeId,
    text: string,
    type: Type,
    rule: DerivationRule,
    from: readonly (number | null)[],
    note: Note,
    extra: { label?: string; constraint?: ConstraintId | null; focus?: NodeId[] } = {},
  ): number | null {
    if (!this.trace.active) return null;
    return this.trace.emit({
      fact: { kind: 'has-type', subject: { node, text }, type: this.resolve(type) },
      rule,
      from,
      note,
      label: extra.label ?? null,
      constraint: extra.constraint ?? null,
      ...(extra.focus ? { focus: extra.focus } : {}),
    });
  }

  // -------------------------------------------------------------------------
  // Schemes
  // -------------------------------------------------------------------------

  /** A copy of the scheme's type with fresh variables (or `preset` types) for its quantified ones. */
  instantiate(
    sc: Scheme,
    level: number,
    preset?: ReadonlyMap<TyVarId, Type>,
  ): { type: Type; fresh: VarType[]; copies: ReadonlyMap<TyVarId, Type> } {
    if (sc.quantified.length === 0) return { type: sc.body, fresh: [], copies: new Map() };
    const q = new Set(sc.quantified);
    const map = new Map<TyVarId, Type>();
    const fresh: VarType[] = [];
    const go = (t: Type): Type => {
      switch (t.tag) {
        case 'var': {
          if (!q.has(t.id)) return t;
          let r = map.get(t.id);
          if (r === undefined) {
            r = preset?.get(t.id);
            if (r === undefined) {
              const v = this.solver.fresh(level, t.eq, t.overload);
              fresh.push(v);
              r = v;
            }
            map.set(t.id, r);
          }
          return r;
        }
        case 'rigid':
          return t;
        case 'con': {
          if (t.args.length === 0 && !t.alias) return t;
          const out = con(t.con, t.args.map(go));
          return t.alias ? { ...out, alias: { ...t.alias, args: t.alias.args.map(go) } } : out;
        }
        case 'arrow': {
          const out = arrow(go(t.from), go(t.to));
          return t.alias ? { ...out, alias: { ...t.alias, args: t.alias.args.map(go) } } : out;
        }
        case 'record': {
          const out = record(
            t.fields.map((f) => ({ label: f.label, type: go(f.type) })),
            t.rest,
          );
          return t.alias ? { ...out, alias: { ...t.alias, args: t.alias.args.map(go) } } : out;
        }
      }
    };
    return { type: go(sc.body), fresh, copies: map };
  }

  /**
   * Generalize a binding's type at the end of its declaration. Variables
   * deeper than `outerLevel` become polymorphic, except overloaded ones
   * (resolved at the end of the top-level declaration) and when the value
   * restriction applies.
   */
  generalize(
    t: Type,
    outerLevel: number,
    nonExpansive: boolean,
    rigids: readonly RigidType[],
    at: { node: NodeId; span: Span },
  ): { scheme: Scheme; generalized: boolean } {
    const r = this.resolve(t);
    const { vars, rows } = this.solver.freeVars(r);
    for (const row of rows) {
      if (this.solver.levelOf(row) > outerLevel && (nonExpansive || outerLevel === 0)) {
        this.unresolvedFlex(at.node);
        break;
      }
    }
    const rigidHere = this.solver.rigidVars(r).filter((x) => rigids.some((y) => y.id === x.id));
    if (!nonExpansive) {
      // The value restriction only matters if something could have been
      // generalized: variables the code around still uses stay anyway.
      let restricted = rigidHere.length > 0;
      for (const v of vars)
        if (this.solver.levelOf(v.id) > outerLevel && !this.solver.isError(v.id)) {
          if (v.overload === null) restricted = true;
          this.solver.setLevel(v.id, outerLevel);
        }
      for (const row of rows)
        if (this.solver.levelOf(row) > outerLevel) this.solver.setLevel(row, outerLevel);
      if (rigidHere.length > 0) this.rigidNotGeneralized(rigidHere, at.span);
      return { scheme: monoScheme(r), generalized: !restricted };
    }
    const quantified: TyVarId[] = [];
    for (const v of vars) {
      if (this.solver.levelOf(v.id) <= outerLevel) continue;
      // SML/NJ's error type is not a type variable.
      if (this.solver.isOverloaded(v) || this.solver.isError(v.id)) {
        this.solver.setLevel(v.id, outerLevel);
        continue;
      }
      quantified.push(v.id);
    }
    if (rigidHere.length === 0) return { scheme: { quantified, body: r }, generalized: true };
    const escaped = rigidHere.filter((x) => this.solver.escapedRigids.has(x.id));
    if (escaped.length > 0) this.rigidNotGeneralized(escaped, at.span);
    const swap = new Map<TyVarId, VarType>();
    for (const x of rigidHere) {
      const v = this.solver.fresh(outerLevel + 1, x.eq);
      swap.set(x.id, v);
      quantified.push(v.id);
      this.trace.nameAs(v.id, x);
    }
    return { scheme: { quantified, body: replaceRigids(r, swap) }, generalized: true };
  }

  private unresolvedFlex(node: NodeId): void {
    if (this.clashes.some((c) => c.kind === 'unresolved-flex-record' && c.node === node)) return;
    const clash: RawClash = { kind: 'unresolved-flex-record', node };
    this.clashes.push(clash);
    this.decFailed = true;
    this.trace.stop();
  }

  private rigidNotGeneralized(rs: readonly RigidType[], span: Span): void {
    const names = rs.map((x) => x.name).join(', ');
    this.error(
      'RIGID_TYVAR',
      span,
      `${names} cannot be polymorphic here`,
      `You wrote ${names} in a type, which promises that this value works for every type. ` +
        'But the value is computed (not a function or constructor), so the value restriction ' +
        'keeps its type from being polymorphic.',
      `explicit type variable cannot be generalized at its binding declaration: ${names}`,
    );
  }

  /** Whether a written type is an instance, without changing inference state. */
  private writtenInstance(scheme: Scheme, written: Type): boolean {
    const chosen = new Map<TyVarId, Type>();
    const match = (own: Type, target: Type): boolean => {
      own = this.resolve(own);
      target = this.resolve(target);
      if (own.tag === 'var' && scheme.quantified.includes(own.id)) {
        if (own.eq && !this.solver.admitsEquality(target)) return false;
        if (own.overload !== null) return false;
        const previous = chosen.get(own.id);
        if (previous) return typeEquals(previous, target);
        chosen.set(own.id, target);
        return true;
      }
      if (own.tag === 'con' && target.tag === 'con')
        return (
          own.con.stamp === target.con.stamp &&
          own.args.length === target.args.length &&
          own.args.every((t, i) => match(t, target.args[i]!))
        );
      if (own.tag === 'arrow' && target.tag === 'arrow')
        return match(own.from, target.from) && match(own.to, target.to);
      if (own.tag === 'record' && target.tag === 'record')
        return (
          own.rest === null &&
          target.rest === null &&
          own.fields.length === target.fields.length &&
          own.fields.every(
            (f, i) => f.label === target.fields[i]!.label && match(f.type, target.fields[i]!.type),
          )
        );
      return typeEquals(own, target);
    };
    return match(scheme.body, written);
  }

  /** The note for an expression that disagrees with its written type (`x : real`). */
  private writtenTypeClash(text: string) {
    return (show: (t: Type) => string, E: Type, A: Type): string =>
      A.tag === 'var' && A.eq && !this.solver.admitsEquality(E)
        ? `${text} must support =, but it is written as ${describeType(E, show)}, which does not`
        : `${text} is ${describeType(A, show)}, but it is written as ${describeType(E, show)}`;
  }

  // -------------------------------------------------------------------------
  // Type expressions
  // -------------------------------------------------------------------------

  /** Elaborate a written type. Unknown names are reported and replaced by fresh variables. */
  elabTy(t: TyExp, s: Scope): Type {
    switch (t.kind) {
      case 'TyVarExp': {
        const v = s.tyvars.get(t.name);
        if (v) return v;
        this.error(
          'UNBOUND_TYPE',
          t.span,
          `the type variable ${t.name} is not in scope here`,
          `${t.name} is not bound at this point.`,
          `unbound type variable in type declaration: ${t.name}`,
        );
        return this.errorType(s.level);
      }
      case 'TupleTyExp':
        return tuple(t.elems.map((e) => this.elabTy(e, s)));
      case 'RecordTyExp':
        this.checkDuplicateLabels(t.fields.map((f) => f.label));
        return record(t.fields.map((f) => ({ label: f.label.name, type: this.elabTy(f.ty, s) })));
      case 'ArrowTyExp':
        return arrow(this.elabTy(t.from, s), this.elabTy(t.to, s));
      case 'TyConExp': {
        const args = t.args.map((a) => this.elabTy(a, s));
        const r = lookupType(s.env, t.con);
        const name = longName(t.con);
        if (!r.ok) {
          if (r.failedAt !== null) this.unboundStructure(r.failedAt, t.con, s.env);
          else
            this.error(
              'UNBOUND_TYPE',
              t.con.span,
              `the type ${name} is not defined`,
              `There is no type named ${name} at this point. Check the spelling, or declare it with datatype or type first.${this.nameSuggestion(t.con, s.env, 'types')}`,
              `unbound type constructor: ${name}`,
            );
          this.unknownWrittenType = true;
          const stamp = ERROR_STAMP;
          this.solver.markErrorConstructor(stamp);
          return con(
            { name: '[E]', stamp, arity: args.length, path: [], equality: 'always' },
            args,
          );
        }
        const b = r.value;
        if (b.params.length !== args.length) {
          this.error(
            'TYPE_ARITY',
            t.span,
            `${name} takes ${b.params.length} type argument${b.params.length === 1 ? '' : 's'}, but ${args.length} ${args.length === 1 ? 'is' : 'are'} given`,
            `The type ${name} was declared with ${b.params.length} type parameter${b.params.length === 1 ? '' : 's'}.`,
            `type constructor ${name} given ${args.length} arguments, wants ${b.params.length}`,
          );
          return this.solver.fresh(s.level);
        }
        return applyTypeBinding(b, args);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Identifiers
  // -------------------------------------------------------------------------

  private unboundStructure(name: string, at: LongId, env?: Env): void {
    this.error(
      'UNBOUND_STRUCTURE',
      at.span,
      `the structure ${name} is not defined`,
      `There is no structure named ${name} at this point.${env ? this.nameSuggestion({ ...at, qualifiers: at.qualifiers.slice(0, at.qualifiers.indexOf(name)), name }, env, 'structures') : ''}`,
      `unbound structure: ${name}${at.qualifiers.length > 0 ? ` in path ${longName(at)}` : ''}`,
    );
  }

  private unboundValue(id: LongId, env?: Env): void {
    const name = longName(id);
    const lostIn = id.qualifiers.length === 0 ? this.lostPatVars.get(id.name) : undefined;
    if (lostIn !== undefined) {
      this.error(
        'UNBOUND_VALUE',
        id.span,
        `${name} is not defined, because the pattern ${lostIn} that would name it has an error`,
        `SML binds no names from a constructor pattern with an error. Fix the pattern ${lostIn} first.`,
        `unbound variable or constructor: ${id.name}${id.qualifiers.length > 0 ? ` in path ${name}` : ''}`,
      );
      return;
    }
    const failed = id.qualifiers.length === 0 ? this.failedNames.get(id.name) : undefined;
    this.error(
      'UNBOUND_VALUE',
      id.span,
      failed === undefined
        ? `${name} is not defined`
        : failed.dependent
          ? `${name} is not defined, because its declaration on line ${failed.line} uses a declaration with an error`
          : `${name} is not defined, because its declaration on line ${failed.line} has an error`,
      failed === undefined
        ? `There is no value named ${name} at this point. Check the spelling, or define it before this line.${env ? this.nameSuggestion(id, env, 'values') : ''}`
        : failed.dependent
          ? `SML/NJ compiles the declarations up to a ; together, and binds none of them if one has an error. The declaration of ${name} on line ${failed.line} uses a name from such a declaration, so ${name} was never defined. Fix that error first.`
          : `SML rejects a declaration with a type error, so ${name} was never defined. Fix the error on line ${failed.line} first.`,
      `unbound variable or constructor: ${id.name}${id.qualifiers.length > 0 ? ` in path ${name}` : ''}`,
    );
  }

  /** A single nearby spelling in the namespace actually searched. Never a verified fix. */
  private nameSuggestion(id: LongId, env: Env, space: 'values' | 'types' | 'structures'): string {
    const scope = lookupStructurePath(env, id.qualifiers);
    if (!scope.ok) return '';
    const close = (a: string, b: string) => {
      if (a === b || Math.abs(a.length - b.length) > 1) return false;
      let i = 0;
      while (i < a.length && a[i] === b[i]) i++;
      const x = a.slice(i),
        y = b.slice(i);
      return (
        x.slice(1) === y.slice(1) ||
        x.slice(1) === y ||
        x === y.slice(1) ||
        (x.length >= 2 && x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2))
      );
    };
    const candidates = [...scope.value[space].keys()].filter((n) => close(id.name, n));
    if (candidates.length === 1) {
      const name = [...id.qualifiers, candidates[0]!].join('.');
      return ` A possible fix is ${name}, which is defined here.`;
    }
    if (space === 'values' && id.qualifiers.length === 0) {
      const recursive = [...env.values].filter(
        ([, b]) => b.origin !== null && this.recursive.has(b.origin),
      );
      if (recursive.length === 1 && id.name.startsWith(recursive[0]![0]))
        return ` A possible fix is ${recursive[0]![0]}, if this is meant to be a recursive call.`;
    }
    return '';
  }

  /** Is this long identifier a constructor (value or exception) in scope, other than `ref`? */
  isConstructor(id: LongId, env: Env): boolean {
    const r = lookupValue(env, id);
    return r.ok && r.value.status !== 'var';
  }

  private isNonExpansive(e: Exp, env: Env): boolean {
    return isNonExpansive(e, (id) => {
      if (id.qualifiers.length === 0 && id.name === 'ref') {
        const r = lookupValue(env, id);
        if (r.ok && r.value.origin === null) return false;
      }
      return this.isConstructor(id, env);
    });
  }

  /** How the trace introduces the type of a name from the environment. */
  /** The names a failed declaration binds stay usable for the rest of its phrase. */
  noteFailedBinders(values: readonly (readonly [string, ValueBinding])[]): void {
    for (const [, b] of values) if (b.origin !== null) this.failedBinders.add(b.origin);
  }

  private envUse(
    name: string,
    b: ValueBinding,
    copies: ReadonlyMap<TyVarId, Type>,
  ): { rule: DerivationRule; note: Note; from: (number | null)[] } {
    // In the rest of a phrase, a name whose declaration failed keeps the
    // (partial) type SML worked out for it before the error.
    if (b.origin !== null && this.failedBinders.has(b.origin))
      return {
        rule: 'environment',
        note: `${name}'s declaration failed, so SML goes on with the type it had found for it`,
        from: [],
      };
    if (b.origin !== null && this.recursive.has(b.origin)) {
      const l = this.binderLines.get(b.origin) ?? null;
      return {
        rule: 'recursive-call',
        // The UI writes "from (n)" after the note, so the note does not repeat it.
        note: `recursive call: ${name} keeps its type`,
        from: [l],
      };
    }
    if (b.origin === null || b.status !== 'var')
      return { rule: 'known-types', note: `definition of ${name}`, from: [] };
    const where = this.originInfo.get(b.origin);
    const local = this.binderLines.get(b.origin) ?? null;
    if (b.scheme.quantified.length > 0) {
      // Defined in this derivation: its polymorphic variables were shown, so
      // say which new one stands for which ("has its own 'e in its place").
      const pairs = b.scheme.quantified.flatMap((q) => {
        const v = findVar(b.scheme.body, q);
        const c = copies.get(q);
        return v && c ? [[v, c] as const] : [];
      });
      return {
        rule: 'instantiate',
        note:
          local !== null && pairs.length > 0
            ? (show) =>
                `${name} is polymorphic in ${andList(pairs.map(([v]) => show(v)))}: this use has its own ${andList(pairs.map(([, c]) => show(c)))} in ${pairs.length === 1 ? 'its' : 'their'} place`
            : `${name} is polymorphic${where ? ` (${where})` : ''}: this use gets its own type variables`,
        from: [local],
      };
    }
    return {
      rule: 'environment',
      note: where ? `defined earlier (${where})` : `defined earlier`,
      from: [local],
    };
  }

  /**
   * Shorthand for direct operands only: when every operand is a
   * name or literal, a concrete operand selects the operator's instance.
   * This keeps halved's mod and 2 lines. Literal syntax counts as known
   * here, the one exception to requiring a previous evidence line.
   * If any operand needs working out, keep that operator general. Never inspect inside
   * a compound operand to guess its result. Wider integer/word literals
   * remain general until context or end-of-declaration defaulting fixes them.
   */
  private overloadPreset(
    b: ValueBinding,
    operands: readonly Exp[],
    s: Scope,
  ): Map<TyVarId, Type> | undefined {
    if (operands.some((e) => !isLeafExp(e))) return undefined;
    // An applied unknown type must meet the overloaded operator before any
    // shorthand selects a concrete instance (SML/NJ's int [E]).
    if (
      operands.some((e) => {
        const t = this.peekType(e, s);
        return t?.tag === 'con' && this.solver.isErrorConstructor(t.con.stamp);
      })
    )
      return undefined;
    const q = b.scheme.quantified;
    if (q.length !== 1) return undefined;
    const qv = findVar(b.scheme.body, q[0] as TyVarId);
    if (!qv || qv.overload === null) return undefined;
    const members = new Set(overloadMembers(qv.overload, qv.eq).map((c) => c.stamp));
    for (const o of operands) {
      const t = this.peekType(o, s);
      // An operand the operator works on decides (`true + 1`: the 1 makes it
      // int + int, so the error is about true). SML/NJ fixes the operator from
      // the first operand instead and reports operator domain bool * bool; the
      // same two types disagree at the same place, and its exact message is
      // shown with the error. Saying "+ needs a bool" would mislead a student:
      // + is never defined on bool.
      if (t && t.tag === 'con' && t.args.length === 0 && members.has(t.con.stamp))
        return new Map([[qv.id, con(t.con)]]);
    }
    return undefined;
  }

  /** The type of an expression if it is obvious without inferring anything (a literal or a typed variable). */
  private peekType(e: Exp, s: Scope): Type | null {
    if (e.kind === 'ConstExp') {
      // With other integer types around, an int literal's type is not known yet.
      const t = literalType(e.value);
      return this.solver.wide && (e.value.type === 'int' || e.value.type === 'word') ? null : t;
    }
    if (e.kind === 'VarExp') {
      const r = lookupValue(s.env, e.name);
      if (!r.ok || r.value.scheme.quantified.length > 0) return null;
      const t = this.solver.prune(r.value.scheme.body);
      return t.tag === 'con' ? t : null;
    }
    if (e.kind === 'AnnotExp') return this.peekType(e.exp, s);
    return null;
  }

  // -------------------------------------------------------------------------
  // Expressions: synthesis (work out the type)
  // -------------------------------------------------------------------------

  synthExp(e: Exp, s: Scope, ctx: number | null = null): Typed {
    if (!ERROR_SITES.has(e.kind)) return this.synthExpHere(e, s, ctx);
    const site: ErrorSite = { hit: false };
    this.sites.push(site);
    try {
      const r = this.synthExpHere(e, s, ctx);
      // A failed site has no trustworthy type: give its context a fresh one, so
      // the error is not reported again further out (SML/NJ does the same).
      // `raise e` keeps its own fresh type: SML/NJ gives it 'a even when e is no exception.
      return site.hit && e.kind !== 'RaiseExp'
        ? { type: this.errorType(s.level), line: r.line }
        : r;
    } finally {
      this.sites.pop();
    }
  }

  /** A context names the value being examined without changing its type. */
  private synthContext(e: Exp, s: Scope, note: string): Typed {
    const own = this.synthExp(e, s);
    if (this.trace.subjectOf(own.line) === e.id) return own;
    const line = this.emitHas(e.id, this.text(e), own.type, 'environment', this.cite(own), note);
    this.about(line, this.valueOfExp(e, s));
    return { type: own.type, line };
  }

  private synthExpHere(e: Exp, s: Scope, ctx: number | null): Typed {
    switch (e.kind) {
      case 'ConstExp': {
        const t = this.literalTypeAt(e.value, s.level);
        this.checkLiteral(e.value, e, t);
        this.setNodeType(e.id, t);
        const line = this.emitHas(
          e.id,
          this.text(e),
          t,
          'literals',
          [],
          this.literalNote(this.text(e), t),
        );
        return { type: t, line };
      }
      case 'VarExp':
        return this.synthVar(e, s);
      case 'TupleExp': {
        if (e.elems.length === 0) {
          this.setNodeType(e.id, unitType);
          const line = this.emitHas(e.id, '()', unitType, 'literals', [], '() is the unit value');
          return { type: unitType, line };
        }
        const parts = e.elems.map((x) => this.synthExp(x, s));
        const t = tuple(parts.map((p) => p.type));
        this.setNodeType(e.id, t);
        const line = this.emitHas(
          e.id,
          this.text(e),
          t,
          'tuples',
          byLine(parts.flatMap((p) => this.cite(p))),
          'a tuple has the types of its components',
        );
        return { type: t, line };
      }
      case 'RecordExp': {
        this.checkDuplicateLabels(e.fields.map((f) => f.label));
        const parts = e.fields.map((f) => ({ label: f.label.name, r: this.synthExp(f.exp, s) }));
        const t = record(parts.map((p) => ({ label: p.label, type: p.r.type })));
        this.setNodeType(e.id, t);
        const line = this.emitHas(
          e.id,
          this.text(e),
          t,
          'tuples',
          byLine(parts.flatMap((p) => this.cite(p.r))),
          'a record has the types of its fields',
        );
        return { type: t, line };
      }
      case 'ListExp': {
        if (e.vector) return this.synthVector(e, s);
        if (e.elems.length === 0) {
          const t = listOf(this.solver.fresh(s.level));
          this.setNodeType(e.id, t);
          const line = this.emitHas(e.id, '[]', t, 'literals', [], '[] is a list of any type');
          return { type: t, line };
        }
        // SML/NJ reads [a, b, c] as a :: (b :: (c :: nil)): it types every
        // element, then checks the innermost :: first, so each element must
        // have the type of the elements after it. Each :: is its own error,
        // and one that fails has the error type, which fits the element
        // before it.
        const parts = e.elems.map((x) => this.synthExp(x, s));
        let after = parts.length - 1;
        let failedAfter = false;
        for (let i = parts.length - 2; i >= 0; i--) {
          const el = e.elems[i] as Exp;
          const next = e.elems[after] as Exp;
          const mine = parts[i] as Typed;
          const theirs = parts[after] as Typed;
          if (failedAfter) {
            failedAfter = false;
            after = i;
            continue;
          }
          const site: ErrorSite = { hit: false };
          this.relate({
            expected: mine.type,
            actual: theirs.type,
            reason: 'list-elems',
            node: e.id,
            span: next.span,
            related: [el.id],
            site,
            rule: 'list-elements',
            fromE: [mine.line],
            fromA: [theirs.line],
            note: 'all elements of a list have the same type',
            clashNote: (show) =>
              `${this.text(el)} is ${describeType(this.resolve(mine.type), show)}, but the elements after it are ${describeType(this.resolve(theirs.type), show)}`,
          });
          if (site.hit) {
            failedAfter = true;
            this.decErrorSpans.push({ start: el.span.start, end: e.span.end });
          }
          after = i;
        }
        const first = parts[0] as Typed;
        const t = listOf(first.type);
        this.setNodeType(e.id, t);
        if (failedAfter) return { type: this.errorType(s.level), line: null };
        const line = this.emitHas(
          e.id,
          this.text(e),
          t,
          'list-elements',
          byLine(parts.flatMap((p) => this.cite(p))),
          'a list of its elements’ type',
        );
        return { type: t, line };
      }
      case 'SelectorExp': {
        const a = this.solver.fresh(s.level);
        const row = this.solver.freshRow(s.level);
        const t = arrow(record([{ label: e.label.name, type: a }], row), a);
        this.setNodeType(e.id, t);
        const line = this.emitHas(
          e.id,
          `#${e.label.name}`,
          t,
          'known-types',
          [],
          `#${e.label.name} takes the ${e.label.name} field of a record`,
        );
        return { type: t, line };
      }
      case 'SeqExp': {
        let last: Typed = { type: unitType, line: null };
        for (const x of e.exps) last = this.synthExp(x, s);
        this.setNodeType(e.id, last.type);
        return last;
      }
      case 'LetExp': {
        const inner = this.elabLocalDecs(e.decs, s);
        let last: Typed = { type: unitType, line: null };
        for (const x of e.body) last = this.synthExp(x, inner);
        this.setNodeType(e.id, last.type);
        return last;
      }
      case 'AppExp':
        return this.synthApp(e, s, ctx);
      case 'InfixAppExp':
        return this.synthInfix(e, s, ctx);
      case 'AnnotExp':
        return this.synthAnnot(e, s);
      case 'AndalsoExp':
      case 'OrelseExp': {
        const op = e.kind === 'AndalsoExp' ? 'andalso' : 'orelse';
        const operands = this.checkBoolOperands(e.left, e.right, op, e.id, s);
        this.setNodeType(e.id, boolType);
        const line = this.emitHas(
          e.id,
          this.text(e),
          boolType,
          'known-types',
          operands,
          `${op} gives a bool`,
        );
        return { type: boolType, line };
      }
      case 'HandleExp': {
        const body = this.synthExp(e.exp, s);
        this.checkHandlers(e, body, s);
        this.setNodeType(e.id, body.type);
        return body;
      }
      case 'RaiseExp': {
        this.checkRaised(e.exp, e.id, s);
        const t = this.solver.fresh(s.level);
        this.setNodeType(e.id, t);
        const line = this.emitHas(
          e.id,
          this.text(e),
          t,
          'start-general',
          [],
          'raise can have any type',
        );
        return { type: t, line };
      }
      case 'IfExp': {
        // SML/NJ works out all three expressions before imposing bool, then
        // compares the branches only if the boolean check succeeds.
        const cond = this.synthContext(e.cond, s, 'the condition of if');
        const thenT = this.synthExp(e.then, s);
        const elseT = this.synthExp(e.else, s);
        const test = this.checkCond(e.cond, e.id, s, 'the condition of if', cond);
        if (!test.ok) {
          this.setNodeType(e.id, thenT.type);
          return { type: this.errorType(s.level), line: null };
        }
        this.relate({
          expected: thenT.type,
          actual: elseT.type,
          reason: 'if-branches',
          node: e.id,
          span: e.else.span,
          related: [e.then.id],
          rule: 'if-branches',
          fromE: [thenT.line],
          fromA: [elseT.line],
          note: 'both branches of if have the same type',
          clashNote: (show) =>
            `the then branch is ${describeType(this.resolve(thenT.type), show)}, but the else branch is ${describeType(this.resolve(elseT.type), show)}`,
        });
        this.setNodeType(e.id, thenT.type);
        const line = this.emitHas(
          e.id,
          this.text(e),
          thenT.type,
          'if-branches',
          byLine([...this.cite(thenT), ...this.cite(elseT)]),
          'an if has the type of its branches',
        );
        return { type: thenT.type, line };
      }
      case 'WhileExp': {
        const cond = this.synthContext(e.cond, s, 'the condition of while');
        this.synthExp(e.body, s);
        this.checkCond(e.cond, e.id, s, 'the condition of while', cond);
        this.setNodeType(e.id, unitType);
        const line = this.emitHas(
          e.id,
          this.text(e),
          unitType,
          'known-types',
          [],
          'a while loop gives unit',
        );
        return { type: unitType, line };
      }
      case 'CaseExp': {
        const r = this.synthCase(e, s);
        this.setNodeType(e.id, r.type);
        return r;
      }
      case 'FnExp': {
        const d = this.solver.fresh(s.level);
        const r = this.solver.fresh(s.level);
        const t = arrow(d, r);
        const line = this.emitHas(
          e.id,
          this.text(e),
          t,
          'start-general',
          [],
          'start with the most general type',
        );
        this.checkFnRules(e.rules, d, r, [line], s);
        this.setNodeType(e.id, t);
        return { type: t, line };
      }
    }
  }

  /**
   * Work out an expression, then check its written type. A known instance
   * or an already equal type needs only one fact with both reasons.
   */
  private synthAnnot(e: Extract<Exp, { kind: 'AnnotExp' }>, s: Scope): Typed {
    const t = this.elabTy(e.ty, s);
    const text = this.text(e.exp);
    if (e.exp.kind === 'ListExp' && e.exp.elems.length === 0) {
      const T = this.resolve(t);
      if (T.tag === 'con' && T.con.stamp === TYCONS.list.stamp) {
        const line = this.emitHas(
          e.exp.id,
          text,
          t,
          'annotation',
          [],
          `${text} is a list, with the written type`,
          { focus: [e.id] },
        );
        this.setNodeType(e.exp.id, t);
        this.setNodeType(e.id, t);
        return { type: t, line };
      }
    }
    if (e.exp.kind === 'VarExp') {
      const found = lookupValue(s.env, e.exp.name);
      if (
        found.ok &&
        (found.value.scheme.quantified.length > 0 || found.value.status !== 'var') &&
        this.writtenInstance(found.value.scheme, t)
      ) {
        const line = this.emitHas(
          e.exp.id,
          text,
          t,
          'annotation',
          [found.value.origin === null ? null : (this.binderLines.get(found.value.origin) ?? null)],
          `definition of ${text}, with the written type`,
          { focus: [e.id] },
        );
        this.setNodeType(e.exp.id, t);
        this.setNodeType(e.id, t);
        return { type: t, line };
      }
    }
    const own = this.synthExp(e.exp, s);
    if (typeEquals(this.resolve(own.type), this.resolve(t))) {
      this.trace.appendNote(own.line, 'matches the written type');
      this.setNodeType(e.id, t);
      return { type: t, line: own.line };
    }
    const line = this.emitHas(e.exp.id, text, t, 'annotation', [], 'written type', {
      focus: [e.id],
    });
    this.about(line, this.valueOfExp(e.exp, s));
    this.relate({
      expected: t,
      actual: own.type,
      reason: 'annotation',
      node: e.id,
      span: e.span,
      fromE: [line],
      fromA: [own.line],
      note: `${text} matches the written type`,
      preferNote: e.exp.kind !== 'VarExp',
      clashNote: (show) => this.writtenTypeClash(text)(show, t, this.resolve(own.type)),
    });
    this.setNodeType(e.id, t);
    return { type: t, line };
  }

  private synthVar(e: VarExp, s: Scope, preset?: Map<TyVarId, Type>): Typed {
    const r = lookupValue(s.env, e.name);
    if (!r.ok) {
      if (r.failedAt !== null) this.unboundStructure(r.failedAt, e.name, s.env);
      else this.unboundValue(e.name, s.env);
      const t = this.errorType(s.level);
      this.setNodeType(e.id, t);
      return { type: t, line: null };
    }
    const b = r.value;
    if (b.origin !== null && this.monoLocals.has(b.origin)) {
      this.setNodeType(e.id, b.scheme.body);
      return { type: b.scheme.body, line: this.binderLines.get(b.origin) ?? null };
    }
    return this.useEnvValue(e.id, longName(e.name), b, s, preset);
  }

  /** Write down the (instantiated) type of a name from the environment. */
  private useEnvValue(
    node: NodeId,
    name: string,
    b: ValueBinding,
    s: Scope,
    preset?: Map<TyVarId, Type>,
  ): Typed {
    const { type, fresh, copies } = this.instantiate(b.scheme, s.level, preset);
    this.setNodeType(node, type);
    const how = this.envUse(name, b, copies);
    // `+ : 'c * 'c -> 'c`: the definition holds for some types only.
    const over = fresh.find((v) => v.overload !== null);
    if (how.rule === 'known-types' && over && over.overload !== null) {
      const members = overloadMembers(over.overload, over.eq).map((c) => c.name);
      // The other sizes of int and word only when the program uses them.
      const listed = typeList(members, this.solver.wide);
      how.note = (show) => `${name} works on ${listed}: ${show(over)} is one of them`;
    }
    // A name of this derivation: cite its line and the equations since.
    const base = latest(how.from);
    const from = base === null ? how.from : [...how.from, ...this.linesSince(type, base)];
    const line = this.emitHas(node, name, type, how.rule, from, how.note);
    if (how.rule === 'recursive-call' && b.origin !== null) this.about(line, b.origin);
    for (const v of fresh) {
      if (v.overload === null) continue;
      const constraint = this.addConstraint((id) => ({
        kind: 'overload',
        id,
        type: v,
        cls: v.overload as NonNullable<VarType['overload']>,
        operator: name,
        prov: { reason: 'overload', node, span: this.spanOf(node), related: [], traceLine: line },
      }));
      this.pending.push({ v, op: name, node, line, constraint });
    }
    return { type, line };
  }

  private spanOfNode = new Map<NodeId, Span>();

  /** Remember spans of nodes we refer to by id only. */
  private spanOf(node: NodeId): Span {
    return this.spanOfNode.get(node) ?? { start: 0, end: 0 };
  }

  private rememberSpan(n: { id: NodeId; span: Span }): void {
    this.spanOfNode.set(n.id, n.span);
  }

  private synthApp(e: Extract<Exp, { kind: 'AppExp' }>, s: Scope, ctx: number | null): Typed {
    let fn: Typed;
    if (e.fn.kind === 'VarExp') {
      this.rememberSpan(e.fn);
      const r = lookupValue(s.env, e.fn.name);
      const operands = e.arg.kind === 'TupleExp' ? e.arg.elems : [e.arg];
      const preset =
        r.ok && r.value.origin === null ? this.overloadPreset(r.value, operands, s) : undefined;
      fn = this.synthVar(e.fn, s, preset);
    } else {
      fn = this.synthExp(e.fn, s);
    }
    const fnText = this.text(e.fn);
    const argText = displayText(this.text(e.arg), 30);
    let head = e.fn;
    let argumentIndex = 0;
    while (head.kind === 'AppExp') {
      argumentIndex++;
      head = head.fn;
    }
    // The function's type as known now: its line and the equations since
    // that made it a function type (f : 'a, then 'a = 'd -> 'e).
    let f = this.solver.prune(fn.type);
    // "the argument of Node", not "the first": a function whose result is
    // not a function takes just the one argument.
    const only =
      argumentIndex === 0 && f.tag === 'arrow' && this.solver.prune(f.to).tag !== 'arrow';
    const argumentRole = `the ${only ? '' : `${ordinal(argumentIndex)} `}argument of ${displayText(this.text(head), 30)}`;
    const argument = !isLeafExp(e.arg) || f.tag !== 'arrow' ? this.synthExp(e.arg, s) : undefined;
    f = this.solver.prune(fn.type);
    let fnFrom = [fn.line, ...this.shapeLines(fn.type, fn.line)];
    if (f.tag !== 'arrow') {
      const d = this.solver.fresh(s.level);
      const r = this.solver.fresh(s.level);
      // Applying something that failed to type check gives the error type.
      if (this.isErrorType(f)) this.solver.markError(r.id);
      const res = this.relate({
        expected: arrow(d, r),
        actual: fn.type,
        reason: 'app-fn',
        node: e.id,
        span: e.span,
        fromE: [],
        fromA: fnFrom,
        rule: 'start-general',
        note: `${fnText} is applied to an argument, so it is a function: start with the most general function type`,
        clashNote: (show) =>
          `${fnText} is ${describeType(this.resolve(fn.type), show)}, not a function, but it is applied to ${argText}`,
        focus: [e.fn.id],
      });
      if (!res.ok) {
        if (!argument) this.synthExp(e.arg, s);
        this.solver.markError(r.id);
        this.setNodeType(e.id, r);
        return { type: r, line: null };
      }
      if (res.lines.length > 0) fnFrom = [res.lines[res.lines.length - 1] as number];
      f = arrow(d, r);
    }
    const fnLine = latest(fnFrom);
    const dom = f.from;
    const res = f.to;
    this.checkExp(
      e.arg,
      {
        type: dom,
        ...(argument && !(e.arg.kind === 'VarExp' && this.valueOfExp(e.arg, s) !== e.arg.id)
          ? { synthed: argument }
          : {}),
        reason: 'app-arg',
        node: e.id,
        span: e.span,
        related: [],
        from: [...fnFrom, ctx],
        typeFrom: fnFrom,
        rule: 'known-types',
        role: argumentRole,
        announce: false,
        unifyNote: `${argumentRole} must have its input type`,
      },
      s,
      (show, expected, actual) =>
        `${fnText} expects ${describeType(expected, show)}, but ${argText} is ${describeType(actual, show)}`,
    );
    this.setNodeType(e.id, res);
    // The note describes the type as it is now, like the line's fact.
    const resNow = this.resolve(res);
    const line = this.emitHas(
      e.id,
      this.text(e),
      res,
      'known-types',
      [...fnFrom, ...this.linesSince(res, fnLine)],
      (show) => returnsNote(argumentIndex === 0 ? fnText : 'this application', resNow, show),
    );
    return { type: res, line };
  }

  private synthInfix(
    e: Extract<Exp, { kind: 'InfixAppExp' }>,
    s: Scope,
    ctx: number | null,
  ): Typed {
    const opName = longName(e.op);
    this.rememberSpan(e.op);
    const r = lookupValue(s.env, e.op);
    if (!r.ok) {
      if (r.failedAt !== null) this.unboundStructure(r.failedAt, e.op, s.env);
      else this.unboundValue(e.op, s.env);
      this.synthExp(e.left, s);
      this.synthExp(e.right, s);
      const t = this.errorType(s.level);
      this.setNodeType(e.id, t);
      return { type: t, line: null };
    }
    const b = r.value;
    let op: Typed;
    if (b.origin !== null && this.monoLocals.has(b.origin)) {
      this.setNodeType(e.op.id, b.scheme.body);
      op = { type: b.scheme.body, line: this.binderLines.get(b.origin) ?? null };
    } else {
      const preset = b.origin === null ? this.overloadPreset(b, [e.left, e.right], s) : undefined;
      op = this.useEnvValue(e.op.id, opName, b, s, preset);
    }
    let opFrom = [op.line, ...this.shapeLines(op.type, op.line)];
    let f = this.solver.prune(op.type);
    if (f.tag !== 'arrow') {
      const d = this.solver.fresh(s.level);
      const rr = this.solver.fresh(s.level);
      if (this.isErrorType(f)) this.solver.markError(rr.id);
      const res = this.relate({
        expected: arrow(d, rr),
        actual: op.type,
        reason: 'app-fn',
        node: e.id,
        span: e.span,
        fromE: [],
        fromA: opFrom,
        rule: 'start-general',
        note: `${opName} is applied to two operands, so it is a function: start with the most general function type`,
        clashNote: `${opName} is not a function, but it is used as an infix operator`,
        focus: [e.op.id],
      });
      if (!res.ok) {
        this.synthExp(e.left, s);
        this.synthExp(e.right, s);
        this.solver.markError(rr.id);
        this.setNodeType(e.id, rr);
        return { type: rr, line: null };
      }
      if (res.lines.length > 0) opFrom = [res.lines[res.lines.length - 1] as number];
      f = arrow(d, rr);
    }
    const opLine = latest(opFrom);
    const dom = f.from;
    const result = f.to;
    const cid = this.reserveConstraint();
    const domP = this.solver.prune(dom);
    const prov = { reason: 'infix-operands' as const, node: e.id, span: e.span };
    const operandClash =
      (side: string, operand: Exp) => (show: (t: Type) => string, ex: Type, ac: Type) =>
        `${opName} needs ${describeType(ex, show)} as its ${side} argument, but ${this.text(operand)} is ${describeType(ac, show)}`;
    if (
      domP.tag === 'record' &&
      domP.rest === null &&
      isTupleRecord(domP) &&
      domP.fields.length === 2
    ) {
      const [f1, f2] = domP.fields as [RecordField, RecordField];
      let leftRequirement: number | null = null;
      const left = (synthed?: Typed) =>
        this.checkExp(
          e.left,
          {
            type: f1.type,
            ...prov,
            related: [],
            from: leftRequirement === null ? [...opFrom, ctx] : [leftRequirement],
            typeFrom: opFrom,
            rule: 'known-types',
            role: operandRole(opName, 'left'),
            announce: false,
            slot: { cid, path: ['tuple.1'] },
            ...(leftRequirement === null ? {} : { stated: e.left.id }),
            ...(synthed ? { synthed } : {}),
          },
          s,
          operandClash('first', e.left),
        );
      const right = (synthed?: Typed) =>
        this.checkExp(
          e.right,
          {
            type: f2.type,
            ...prov,
            related: [],
            from: [...opFrom, ctx],
            typeFrom: opFrom,
            rule: 'known-types',
            role: operandRole(opName, 'right'),
            announce: false,
            slot: { cid, path: ['tuple.2'] },
            ...(synthed ? { synthed } : {}),
          },
          s,
          operandClash('second', e.right),
        );
      // SML/NJ types both operands before comparing them with the operator's
      // input, left first.
      const delayed = typeFirst([e.left, e.right]);
      if (delayed && e.left.kind === 'VarExp') {
        leftRequirement = this.emitHas(
          e.left.id,
          this.text(e.left),
          f1.type,
          'known-types',
          [...opFrom, ctx],
          `${this.text(e.left)} is ${operandRole(opName, 'left')}`,
        );
        this.about(leftRequirement, this.valueOfExp(e.left, s));
      }
      const pre = delayed
        ? [e.left, e.right].map((x) => (isLeafExp(x) ? undefined : this.synthExp(x, s)))
        : [];
      const lt = left(pre[0]);
      const rt = right(pre[1]);
      this.fillConstraint(
        cid,
        this.equalConstraint(cid, dom, tuple([lt, rt]), prov.reason, e.id, e.span),
      );
    } else {
      const lt = this.synthExp(e.left, s);
      const rt = this.synthExp(e.right, s);
      const actual = tuple([lt.type, rt.type]);
      this.fillConstraint(cid, this.equalConstraint(cid, dom, actual, prov.reason, e.id, e.span));
      this.relate({
        expected: dom,
        actual,
        ...prov,
        slot: { cid, path: [] },
        fromE: opFrom,
        fromA: [lt.line, rt.line],
        note: `the operands of ${opName} must fit its input type`,
        clashNote: (show) =>
          `${opName} takes ${describeType(this.resolve(dom), show)}, but its operands are ${describeType(this.resolve(actual), show)}`,
      });
    }
    this.setNodeType(e.id, result);
    const resultNow = this.resolve(result);
    const line = this.emitHas(
      e.id,
      this.text(e),
      result,
      'known-types',
      [...opFrom, ...this.linesSince(result, opLine)],
      (show) => returnsNote(opName, resultNow, show),
    );
    return { type: result, line };
  }

  // -------------------------------------------------------------------------
  // Expressions: checking (the context says what type to expect)
  // -------------------------------------------------------------------------

  /**
   * Check `e` against an expected type; returns e's own type (as generated,
   * for the constraint record). `clash` writes the note of a clash line.
   */
  checkExp(
    e: Exp,
    ex: Expect,
    s: Scope,
    clash?: (show: (t: Type) => string, expected: Type, actual: Type) => string,
  ): Type {
    // A part after the clash is typed but never compared with what was expected.
    const at = ex.slot ? this.clashAt.get(ex.slot.cid) : undefined;
    if (ex.slot && at && !precedes(ex.slot.path, at))
      return ex.synthed?.type ?? this.synthExp(e, s).type;
    if (!ERROR_SITES.has(e.kind)) return this.checkExpHere(e, ex, s, clash);
    const outer = this.sites[this.sites.length - 1];
    const site: ErrorSite = { hit: false };
    this.sites.push(site);
    try {
      const t = this.checkExpHere(e, ex.site || !outer ? ex : { ...ex, site: outer }, s, clash);
      if (!site.hit || e.kind === 'RaiseExp') return t;
      // SML/NJ's error type fits any context: what the context expected is
      // now unknown too (and no longer a type variable to generalize).
      const want = this.solver.prune(ex.type);
      if (want.tag === 'var') this.solver.markError(want.id);
      return this.errorType(s.level);
    } finally {
      this.sites.pop();
    }
  }

  private checkExpHere(
    e: Exp,
    ex: Expect,
    s: Scope,
    clash?: (show: (t: Type) => string, expected: Type, actual: Type) => string,
  ): Type {
    const clashNote =
      (actual: Type): Note =>
      (show) => {
        const E = this.resolve(ex.type);
        const A = this.resolve(actual);
        return clash
          ? clash(show, E, A)
          : `${this.text(e)} is ${describeType(A, show)}, but ${ex.role} must be ${describeType(E, show)}`;
      };
    if (ex.synthed) return this.checkBySynth(e, ex, s, clashNote);
    // "e : int, all clauses return the same type" says nothing when int is
    // known already: working e out shows it (and a clash if it is not).
    if (ex.announce && this.isKnown(ex.type))
      return this.checkExpHere(e, { ...ex, announce: false }, s, clash);
    switch (e.kind) {
      case 'ConstExp': {
        const t = this.literalTypeAt(e.value, s.level);
        this.checkLiteral(e.value, e, t);
        const isVar = t.tag === 'var';
        return this.checkLeaf(
          e,
          t,
          null,
          ex,
          clashNote,
          isVar ? this.literalNote(this.text(e), t) : undefined,
        );
      }
      case 'ListExp':
        // A list's elements must agree before its written type is checked.
        if (e.vector || ex.reason === 'annotation') return this.checkBySynth(e, ex, s, clashNote);
        // `[] : 'c list` (any type), then an equation.
        if (e.elems.length === 0)
          return this.checkLeaf(
            e,
            listOf(this.solver.fresh(s.level)),
            null,
            ex,
            clashNote,
            '[] is a list of any type',
          );
        {
          const E = this.solver.prune(ex.type);
          if (E.tag === 'con' && E.con.stamp === TYCONS.list.stamp && !ex.announce) {
            const elemT = E.args[0] as Type;
            const parts = this.partsFrom(ex);
            const actuals = e.elems.map((el, i) =>
              this.checkExp(
                el,
                {
                  ...ex,
                  ...parts,
                  type: elemT,
                  reason: i === 0 ? ex.reason : 'list-elems',
                  related: i === 0 ? ex.related : [(e.elems[0] as Exp).id],
                  role: `an element of ${ex.role}`,
                  note: undefined,
                  label: undefined,
                  announce: false,
                  slot: undefined,
                  unifyNote: undefined,
                },
                s,
              ),
            );
            const t = listOf(actuals[0] as Type);
            this.setNodeType(e.id, t);
            return t;
          }
        }
        return this.checkBySynth(e, ex, s, clashNote);
      case 'VarExp':
        return this.checkVar(e, ex, s, clashNote);
      case 'TupleExp': {
        const E = this.solver.prune(ex.type);
        if (
          e.elems.length >= 2 &&
          E.tag === 'record' &&
          E.rest === null &&
          isTupleRecord(E) &&
          E.fields.length === e.elems.length
        ) {
          const announced = ex.announce
            ? this.emitHas(
                e.id,
                this.text(e),
                ex.type,
                ex.rule,
                this.expectFrom(ex),
                ex.note ?? `${this.text(e)} is ${ex.role}`,
                {
                  ...(ex.label ? { label: ex.label } : {}),
                },
              )
            : null;
          const own = ex.slot === undefined;
          const cid = ex.slot?.cid ?? this.reserveConstraint();
          const path = ex.slot?.path ?? [];
          const parts = announced !== null ? { from: [announced] } : this.partsFrom(ex);
          const component = (el: Exp, i: number, synthed: Typed | undefined) =>
            this.checkExp(
              el,
              {
                ...ex,
                ...parts,
                type: (E.fields[i] as RecordField).type,
                role: `the ${ordinal(i)} component of ${ex.role}`,
                note: undefined,
                label: undefined,
                announce: false,
                unifyNote: undefined,
                slot: { cid, path: [...path, `tuple.${i + 1}`] },
                ...(synthed ? { synthed } : {}),
              },
              s,
            );
          // SML/NJ types every component, then compares them with what is
          // expected, left to right.
          const pre = typeFirst(e.elems)
            ? e.elems.map((el) => (isLeafExp(el) ? undefined : this.synthExp(el, s)))
            : [];
          const actuals = e.elems.map((el, i) => component(el, i, pre[i]));
          const actual = tuple(actuals);
          if (own)
            this.fillConstraint(
              cid,
              this.equalConstraint(cid, ex.type, actual, ex.reason, ex.node, ex.span, ex.related),
            );
          this.setNodeType(e.id, actual);
          return actual;
        }
        return this.checkBySynth(e, ex, s, clashNote);
      }
      // SML/NJ works out the type of an if, case, fn or handle on its own and
      // then compares it with what the context expects: the context's type is
      // not pushed into the branches (one error for disagreeing branches,
      // another if the first branch's type does not fit the context).
      case 'IfExp':
      case 'CaseExp':
      case 'FnExp':
        return this.checkBySynth(e, ex, s, clashNote);
      case 'LetExp': {
        const from = this.announce(e, ex);
        const inner = this.elabLocalDecs(e.decs, s);
        const body = e.body;
        for (let i = 0; i < body.length - 1; i++) this.synthExp(body[i] as Exp, inner);
        const t = this.checkExp(
          body[body.length - 1] as Exp,
          { ...ex, from, role: ex.role, announce: false },
          inner,
          clash,
        );
        this.setNodeType(e.id, ex.type);
        return t;
      }
      case 'SeqExp': {
        const from = this.announce(e, ex);
        for (let i = 0; i < e.exps.length - 1; i++) this.synthExp(e.exps[i] as Exp, s);
        const t = this.checkExp(
          e.exps[e.exps.length - 1] as Exp,
          { ...ex, from, announce: false },
          s,
          clash,
        );
        this.setNodeType(e.id, ex.type);
        return t;
      }
      case 'AnnotExp': {
        const { type: t, line } = this.synthAnnot(e, s);
        this.relate({
          expected: ex.type,
          actual: t,
          ...this.prov(ex),
          ...(ex.slot ? { slot: ex.slot } : {}),
          fromE: ex.typeFrom ?? ex.from,
          fromA: [line],
          note: ex.unifyNote ?? `${this.text(e)} is ${ex.role}`,
          clashNote: clashNote(t),
        });
        return t;
      }
      case 'HandleExp':
        return this.checkBySynth(e, ex, s, clashNote);
      case 'RaiseExp': {
        this.announce(e, ex);
        this.checkRaised(e.exp, e.id, s);
        this.setNodeType(e.id, ex.type);
        return ex.type;
      }
      default:
        return this.checkBySynth(e, ex, s, clashNote);
    }
  }

  /** A type with no type variables left to find. */
  private isKnown(t: Type): boolean {
    const { vars, rows } = this.solver.freeVars(this.resolve(t));
    return vars.length === 0 && rows.length === 0;
  }

  private prov(ex: Expect): {
    reason: Reason;
    node: NodeId;
    span: Span;
    related: readonly NodeId[];
    site?: ErrorSite;
  } {
    return {
      reason: ex.reason,
      node: ex.node,
      span: ex.span,
      related: ex.related,
      ...(ex.site ? { site: ex.site } : {}),
    };
  }

  /** Write "e : expected" when the context asks for it; returns the lines later steps come from. */
  private announce(e: Exp, ex: Expect): (number | null)[] {
    if (!ex.announce) return [...(ex.typeFrom ?? ex.from)];
    const line = this.emitHas(
      e.id,
      this.text(e),
      ex.type,
      ex.rule,
      this.expectFrom(ex),
      ex.note ?? `${this.text(e)} is ${ex.role}`,
      {
        ...(ex.label ? { label: ex.label } : {}),
      },
    );
    return [line];
  }

  /**
   * A vector expression `#[e1, ..., en]` (SML/NJ extension), typed as SML/NJ
   * types it: every element first, then each element's type, from the last
   * to the first, made equal to one element type. A disagreement is one
   * error for the whole vector ("vector expression type failure").
   */
  private synthVector(e: Extract<Exp, { kind: 'ListExp' }>, s: Scope): Typed {
    const parts = e.elems.map((x) => this.synthExp(x, s));
    const elem = this.solver.fresh(s.level);
    const site: ErrorSite = { hit: false };
    let elemLine: number | null = null;
    for (let i = parts.length - 1; i >= 0 && !site.hit; i--) {
      const x = e.elems[i] as Exp;
      const part = parts[i] as Typed;
      const before = elemLine;
      const r = this.relate({
        expected: elem,
        actual: part.type,
        reason: 'list-elems',
        node: e.id,
        span: x.span,
        related: [x.id],
        site,
        rule: 'clauses-agree',
        fromE: [before],
        fromA: [part.line],
        silent: before === null,
        note: 'all elements of a vector have the same type',
        clashNote: (show) =>
          `${this.text(x)} is ${describeType(this.resolve(part.type), show)}, but the elements after it are ${describeType(this.resolve(elem), show)}`,
      });
      if (r.ok && before === null) elemLine = part.line;
    }
    const t = con(TYCONS.vector, [elem]);
    this.setNodeType(e.id, t);
    const line = this.emitHas(
      e.id,
      this.text(e),
      t,
      e.elems.length === 0 ? 'literals' : 'known-types',
      e.elems.length === 0 ? [] : [elemLine],
      e.elems.length === 0 ? '#[] is a vector of any type' : 'a vector of its elements’ type',
    );
    return { type: t, line };
  }

  private checkBySynth(e: Exp, ex: Expect, s: Scope, clashNote: (a: Type) => Note): Type {
    const from = this.announce(e, ex);
    const r = ex.synthed ?? this.synthExp(e, s, ex.announce ? (from[0] ?? null) : null);
    // Keep the same element provenance as contextual list checking. The
    // whole list has already been inferred, so this cannot move an error
    // ahead of an error inside one of its elements.
    const E = this.solver.prune(ex.type);
    const A = this.solver.prune(r.type);
    const listArgument =
      ex.reason === 'app-arg' &&
      e.kind === 'ListExp' &&
      !e.vector &&
      e.elems.length > 0 &&
      E.tag === 'con' &&
      E.con.stamp === TYCONS.list.stamp &&
      A.tag === 'con' &&
      A.con.stamp === TYCONS.list.stamp;
    let actualLine = r.line;
    if (listArgument) {
      for (let i = this.trace.count; i > 0; i--)
        if (this.trace.subjectOf(i) === e.elems[0]!.id) {
          actualLine = i;
          break;
        }
    }
    this.relate({
      whole: ex.reason === 'app-arg',
      expected: listArgument ? E.args[0]! : ex.type,
      actual: listArgument ? A.args[0]! : r.type,
      ...this.prov(ex),
      ...(ex.slot
        ? { slot: listArgument ? { ...ex.slot, path: [...ex.slot.path, 'con.1'] } : ex.slot }
        : {}),
      fromE: from,
      fromA: [actualLine],
      patch: [r.line],
      note: ex.unifyNote ?? `${this.text(e)} is ${ex.role}`,
      clashNote: clashNote(r.type),
    });
    return r.type;
  }

  /** A literal (or []) where a type is expected. */
  private checkLeaf(
    e: Exp,
    t: Type,
    _unused: null,
    ex: Expect,
    clashNote: (a: Type) => Note,
    literalNote?: Note,
  ): Type {
    this.setNodeType(e.id, t);
    const text = this.text(e);
    if (typeEquals(this.resolve(ex.type), this.resolve(t))) {
      // A written type already says it: nothing new to state.
      if (ex.stated === e.id) return t;
      const line = this.emitHas(
        e.id,
        text,
        t,
        ex.rule,
        this.expectFrom(ex),
        ex.note ?? `${text} is ${ex.role}`,
        {
          ...(ex.label ? { label: ex.label } : {}),
        },
      );
      this.relate({
        expected: ex.type,
        actual: t,
        ...this.prov(ex),
        ...(ex.slot ? { slot: ex.slot } : {}),
        fromE: ex.typeFrom ?? ex.from,
        fromA: [line],
        patch: [line],
        note: ex.unifyNote ?? `${text} is ${ex.role}`,
      });
      return t;
    }
    const line = this.emitHas(
      e.id,
      text,
      t,
      'literals',
      [],
      literalNote ?? ((show) => `${text} is ${describeType(t, show)}`),
    );
    this.relate({
      expected: ex.type,
      actual: t,
      ...this.prov(ex),
      ...(ex.slot ? { slot: ex.slot } : {}),
      fromE: ex.typeFrom ?? ex.from,
      fromA: [line],
      note: ex.unifyNote ?? `${text} is ${ex.role}`,
      clashNote: clashNote(t),
    });
    return t;
  }

  private checkVar(e: VarExp, ex: Expect, s: Scope, clashNote: (a: Type) => Note): Type {
    const r = lookupValue(s.env, e.name);
    const b = r.ok ? r.value : null;
    if (b && b.origin !== null && this.monoLocals.has(b.origin)) {
      const actual = b.scheme.body;
      this.setNodeType(e.id, actual);
      if (this.isErrorType(actual)) {
        // Preserve recovery in the surrounding type, but claim no type for this use.
        this.relate({
          expected: ex.type,
          actual,
          ...this.prov(ex),
          ...(ex.slot ? { slot: ex.slot } : {}),
          fromE: ex.typeFrom ?? ex.from,
          fromA: [],
          note: ex.unifyNote ?? `${this.text(e)} is ${ex.role}`,
          silent: true,
        });
        return actual;
      }
      const binder = this.binderLines.get(b.origin) ?? null;
      const same = typeEquals(this.resolve(ex.type), this.resolve(actual));
      // "x : int, x is mod's first argument", unless a written type said it.
      const line = same
        ? null
        : ex.stated === e.id
          ? (ex.from[0] ?? null)
          : this.emitHas(
              e.id,
              this.text(e),
              ex.type,
              ex.rule,
              this.expectFrom(ex),
              ex.note ?? `${this.text(e)} is ${ex.role}`,
              {
                ...(ex.label ? { label: ex.label } : {}),
              },
            );
      if (ex.stated !== e.id) this.about(line, b.origin);
      this.relate({
        whole: ex.reason === 'app-arg',
        expected: ex.type,
        actual,
        ...this.prov(ex),
        ...(ex.slot ? { slot: ex.slot } : {}),
        fromE: line !== null ? [line] : ex.from,
        fromA: [binder],
        patch: [line],
        note: ex.unifyNote ?? `${this.text(e)} is ${ex.role}`,
        clashNote: clashNote(actual),
      });
      return actual;
    }
    // `fun f ... : iTree = iEmpty`: the written type already says it.
    if (
      ex.stated === e.id &&
      b &&
      b.scheme.quantified.length === 0 &&
      typeEquals(this.resolve(b.scheme.body), this.resolve(ex.type))
    ) {
      this.setNodeType(e.id, b.scheme.body);
      this.relate({
        whole: ex.reason === 'app-arg',
        expected: ex.type,
        actual: b.scheme.body,
        ...this.prov(ex),
        ...(ex.slot ? { slot: ex.slot } : {}),
        fromE: ex.from,
        fromA: [],
        note: ex.unifyNote ?? `${this.text(e)} is ${ex.role}`,
        clashNote: clashNote(b.scheme.body),
      });
      return b.scheme.body;
    }
    const used = this.synthVar(e, s);
    this.relate({
      whole: ex.reason === 'app-arg',
      expected: ex.type,
      actual: used.type,
      ...this.prov(ex),
      ...(ex.slot ? { slot: ex.slot } : {}),
      fromE: ex.typeFrom ?? ex.from,
      fromA: [used.line],
      patch: [used.line],
      note: ex.unifyNote ?? `${this.text(e)} is ${ex.role}`,
      clashNote: clashNote(used.type),
    });
    return used.type;
  }

  private checkCond(
    cond: Exp,
    node: NodeId,
    s: Scope,
    role = 'the condition of if',
    own?: Typed,
  ): { ok: boolean; lines: number[] } {
    const actual = own ?? this.synthContext(cond, s, role);
    const same = typeEquals(this.resolve(actual.type), boolType);
    const required = same
      ? null
      : this.emitHas(
          cond.id,
          this.text(cond),
          boolType,
          'boolean-context',
          this.cite(actual),
          `${role} must be a bool`,
        );
    this.about(required, this.valueOfExp(cond, s));
    return this.relate({
      expected: boolType,
      actual: actual.type,
      reason: role.includes('while') ? 'bool-operand' : 'if-cond',
      node,
      span: cond.span,
      fromE: [required],
      fromA: [actual.line],
      explicit: same,
      rule: same ? 'boolean-context' : 'unify',
      note: `${role} must be a bool`,
      clashNote: (show) =>
        `${role} must be a bool, but ${this.text(cond)} is ${describeType(this.resolve(actual.type), show)}`,
    });
  }

  private checkBoolOperands(l: Exp, r: Exp, op: string, node: NodeId, s: Scope): number[] {
    const from: number[] = [];
    const own = [
      this.synthContext(l, s, `the left operand of ${op}`),
      this.synthContext(r, s, `the right operand of ${op}`),
    ];
    let operandIndex = 0;
    for (const [x, side] of [
      [l, 'left'],
      [r, 'right'],
    ] as const) {
      const before = this.trace.count;
      const synthed = own[operandIndex++]!;
      const actual = this.checkExp(
        x,
        {
          type: boolType,
          synthed,
          reason: 'bool-operand',
          node,
          span: x.span,
          related: [],
          from: [],
          rule: 'boolean-context',
          role: `the ${side} operand of ${op}`,
          announce: false,
          unifyNote: `the operands of ${op} are bools`,
        },
        s,
        (show, _E, A) => `${op} needs bools, but ${this.text(x)} is ${describeType(A, show)}`,
      );
      let line: number | null = synthed.line;
      for (let i = before + 1; i <= this.trace.count; i++)
        if (this.trace.subjectOf(i) === x.id) line = i;
      const ownFact = this.trace.line(synthed.line)?.fact;
      if (
        line === synthed.line &&
        x.kind === 'VarExp' &&
        !(ownFact?.kind === 'has-type' && typeEquals(ownFact.type, boolType))
      ) {
        const binding = lookupValue(s.env, x.name);
        const origin = binding.ok ? binding.value.origin : null;
        const base = origin === null ? null : (this.binderLines.get(origin) ?? null);
        line = this.emitHas(
          x.id,
          this.text(x),
          boolType,
          'boolean-context',
          [base, ...this.linesSince(actual, base)],
          `the ${side} operand of ${op} must be a bool`,
        );
      }
      from.push(...this.cite({ type: actual, line }).filter((n): n is number => n !== null));
    }
    return [...new Set(from)].sort((a, b) => a - b);
  }

  private checkRaised(x: Exp, node: NodeId, s: Scope): void {
    this.checkExp(
      x,
      {
        type: exnType,
        reason: 'raise',
        node,
        span: x.span,
        related: [],
        from: [],
        rule: 'known-types',
        role: 'what raise raises',
        announce: false,
        unifyNote: 'raise needs an exception',
      },
      s,
      (show, _E, A) => `raise needs an exception, but ${this.text(x)} is ${describeType(A, show)}`,
    );
  }

  /** How a match's later rules are compared with its first one. */
  private static readonly CASE_RULES: AgreeHow = {
    patReason: 'match-pattern',
    resultReason: 'match-result',
    patNote: 'all patterns of a case have the same type',
    resultNote: 'all arms of a case have the same type',
  };

  /** case e of rules, typed as SML/NJ does: the rules on their own, then the case object. */
  private synthCase(e: Extract<Exp, { kind: 'CaseExp' }>, s: Scope): Typed {
    const scrut = this.synthContext(e.scrutinee, s, 'the value being matched');
    const firstRule = e.rules[0];
    if (!firstRule) return { type: this.solver.fresh(s.level), line: null };
    const subject = displayText(this.text(e.scrutinee), 30);
    const first = {
      ...this.synthRule(firstRule, subject, s, true),
      rule: firstRule,
    };
    const arms = [first.body];
    for (const rule of e.rules.slice(1)) {
      const later = this.synthRule(rule, subject, s);
      arms.push(later.body);
      this.agreeWithFirst(rule, first, later, {
        ...Elaborator.CASE_RULES,
        resultNode: e.id,
      });
    }
    // SML/NJ: "case object and rules don't agree"; the case then has no type.
    const res = this.relate({
      expected: scrut.type,
      actual: first.pat.type,
      reason: 'match-pattern',
      node: firstRule.pat.id,
      span: firstRule.pat.span,
      related: [e.scrutinee.id],
      fromE: [scrut.line],
      fromA: [first.pat.line],
      explicit: true,
      rule: 'case-arms',
      note: `${subject} is matched against the patterns`,
      clashNote: (show) =>
        `${subject} is ${describeType(this.resolve(scrut.type), show)}, but the patterns match ${describeType(this.resolve(first.pat.type), show)}`,
      site: { hit: false },
    });
    if (res.ok) {
      const line = this.emitHas(
        e.id,
        this.text(e),
        first.body.type,
        'case-arms',
        byLine([...res.lines, ...arms.flatMap((a) => this.cite(a))]),
        'a case has the type of its arms',
      );
      return { type: first.body.type, line };
    }
    // SML/NJ's error is about the whole case ("in expression: (case ...)").
    this.decErrorSpans.push(e.span);
    return { type: this.errorType(s.level), line: null };
  }

  /** One rule of a match on its own: its pattern starts general, its body is worked out. */
  private synthRule(
    rule: MatchRule,
    subject: string,
    s: Scope,
    first = false,
  ): { pat: Typed; body: Typed } {
    const p = this.solver.fresh(s.level);
    const binds: PatBinds = new Map();
    // A first pattern `_` says nothing about its type, but the later rules
    // are compared with it: its type gets a line.
    if (first && rule.pat.kind === 'WildPat') {
      const line = this.emitHas(rule.pat.id, '_', p, 'start-general', [], '_ matches any value');
      return { pat: { type: p, line }, body: this.synthExp(rule.exp, this.withPatBinds(s, binds)) };
    }
    const before = this.trace.count;
    const clashesBefore = this.clashes.length;
    const diagnosticsBefore = this.diagnostics.length;
    this.checkPat(
      rule.pat,
      p,
      {
        reason: 'match-pattern',
        node: rule.pat.id,
        span: rule.pat.span,
        related: [],
        rule: 'start-general',
        from: [],
        role: subject,
        silentFor: p,
      },
      s,
      binds,
    );
    const patFailed =
      this.clashes.length > clashesBefore ||
      this.diagnostics.slice(diagnosticsBefore).some((d) => d.severity === 'error');
    const pat: Typed = {
      type: patFailed ? this.errorType(s.level) : p,
      line: this.firstLineSince(before),
    };
    const body = this.synthExp(rule.exp, this.withPatBinds(s, binds));
    return { pat, body };
  }

  /** The first trace line written after `count` lines, if any. */
  private firstLineSince(count: number): number | null {
    return this.trace.count > count ? count + 1 : null;
  }

  /**
   * A later rule of a match must have the first rule's type: at most one
   * error per rule, as SML/NJ reports "types of rules don't agree".
   */
  private agreeWithFirst(
    rule: MatchRule,
    first: { readonly pat: Typed; readonly body: Typed; readonly rule: MatchRule },
    later: { readonly pat: Typed; readonly body: Typed },
    how: AgreeHow & { readonly resultNode: NodeId | null },
  ): void {
    const site: ErrorSite = { hit: false };
    const pats = this.relate({
      expected: first.pat.type,
      actual: later.pat.type,
      reason: how.patReason,
      node: rule.pat.id,
      span: rule.pat.span,
      related: [first.rule.pat.id],
      fromE: [first.pat.line],
      fromA: [later.pat.line],
      // A wildcard's type was never written down: binding it says nothing.
      silent: later.pat.line === null,
      rule: how.patReason === 'match-pattern' ? 'case-arms' : 'clauses-agree',
      note: how.patNote,
      clashNote: (show) =>
        `${displayText(this.text(rule.pat), 30)} matches ${describeType(this.resolve(later.pat.type), show)}, but the first pattern matches ${describeType(this.resolve(first.pat.type), show)}`,
      site,
    });
    if (!pats.ok) {
      // SML/NJ's error is about the whole rule ("in rule: ...").
      this.decErrorSpans.push(rule.span);
      return;
    }
    this.relate({
      expected: first.body.type,
      actual: later.body.type,
      reason: how.resultReason,
      node: how.resultNode ?? rule.exp.id,
      span: rule.exp.span,
      related: [first.rule.exp.id],
      fromE: [first.body.line],
      fromA: [later.body.line],
      rule: how.patReason === 'match-pattern' ? 'case-arms' : 'clauses-agree',
      note: how.resultNote,
      clashNote: (show) =>
        `this arm returns ${describeType(this.resolve(later.body.type), show)}, but the first arm returns ${describeType(this.resolve(first.body.type), show)}`,
      site,
    });
    if (site.hit) this.decErrorSpans.push(rule.span);
  }

  /**
   * `e handle rules`, as SML/NJ types it: the handlers on their own, then
   * the first handler's type against exn -> (e's type), one error at most
   * ("expression and handler don't agree").
   */
  private checkHandlers(e: Extract<Exp, { kind: 'HandleExp' }>, body: Typed, s: Scope): void {
    const firstRule = e.rules[0];
    if (!firstRule) return;
    const subject = 'the exception being handled';
    // The first handler's pattern is always compared, with exn at least, so
    // even a lone `_` gets its line (`handle _ => 0`).
    const first = {
      ...this.synthRule(firstRule, subject, s, true),
      rule: firstRule,
    };
    for (const rule of e.rules.slice(1))
      this.agreeWithFirst(rule, first, this.synthRule(rule, subject, s), {
        patReason: 'handle',
        resultReason: 'match-result',
        resultNode: e.id,
        patNote: 'handlers match exceptions',
        resultNote: 'all handlers return the same type',
      });
    const site: ErrorSite = { hit: false };
    const exn = this.relate({
      expected: exnType,
      actual: first.pat.type,
      reason: 'handle',
      node: firstRule.pat.id,
      span: firstRule.pat.span,
      related: [],
      fromE: [],
      fromA: [first.pat.line],
      rule: 'patterns',
      note: 'handlers match exceptions',
      clashNote: (show) =>
        `a handler matches exceptions, but ${displayText(this.text(firstRule.pat), 30)} matches ${describeType(this.resolve(first.pat.type), show)}`,
      site,
    });
    if (!exn.ok) return;
    this.relate({
      expected: body.type,
      actual: first.body.type,
      reason: 'handle',
      node: firstRule.id,
      span: firstRule.exp.span,
      related: [e.exp.id],
      fromE: [body.line],
      fromA: [first.body.line],
      rule: 'clauses-agree',
      note: 'a handler returns the same type as the expression it handles',
      clashNote: (show) =>
        `the handler returns ${describeType(this.resolve(first.body.type), show)}, but the handled expression is ${describeType(this.resolve(body.type), show)}`,
      site,
    });
  }

  private checkFnRules(
    rules: readonly MatchRule[],
    d: Type,
    r: Type,
    from: readonly (number | null)[],
    s: Scope,
  ): void {
    const firstRule = rules[0];
    if (!firstRule) return;
    const binds: PatBinds = new Map();
    const patStart = this.trace.count;
    const clashesBefore = this.clashes.length;
    const diagnosticsBefore = this.diagnostics.length;
    this.checkPat(
      firstRule.pat,
      d,
      {
        reason: 'fun-param',
        node: firstRule.pat.id,
        span: firstRule.pat.span,
        related: [],
        rule: 'inputs-outputs',
        from,
        role: 'the input of fn',
      },
      s,
      binds,
    );
    const patFailed =
      this.clashes.length > clashesBefore ||
      this.diagnostics.slice(diagnosticsBefore).some((d) => d.severity === 'error');
    const bodyStart = this.trace.count;
    this.checkExp(
      firstRule.exp,
      {
        type: r,
        reason: 'fun-result',
        node: firstRule.exp.id,
        span: firstRule.exp.span,
        related: [],
        from,
        rule: 'inputs-outputs',
        role: 'the result of fn',
        note: 'the body of fn is its result',
        label: 'the body of fn',
        announce: true,
      },
      this.withPatBinds(s, binds),
      (show, E, A) =>
        `the body is ${describeType(A, show)}, but the result must be ${describeType(E, show)}`,
    );
    // Later rules are typed on their own and then made equal to the first (SML/NJ).
    const first = {
      pat: { type: patFailed ? this.errorType(s.level) : d, line: this.firstLineSince(patStart) },
      body: { type: r, line: this.firstLineSince(bodyStart) },
      rule: firstRule,
    };
    for (const rule of rules.slice(1))
      this.agreeWithFirst(rule, first, this.synthRule(rule, 'the input of fn', s), {
        patReason: 'clause-params',
        resultReason: 'clause-result',
        resultNode: null,
        patNote: 'every arm of fn takes the same type',
        resultNote: 'every arm of fn returns the same type',
      });
  }

  // -------------------------------------------------------------------------
  // Patterns
  // -------------------------------------------------------------------------

  /** The scope of a match rule's body, with the names its pattern binds. */
  private withPatBinds(s0: Scope, binds: PatBinds): Scope {
    const s = s0.inMatch ? s0 : { ...s0, inMatch: true };
    if (binds.size === 0) return s;
    const values: [string, ValueBinding][] = [];
    for (const v of binds.values()) {
      values.push([
        v.name,
        { scheme: monoScheme(v.type), status: 'var', origin: v.node, siblings: null },
      ]);
      this.monoLocals.add(v.node);
      if (v.line !== null) this.binderLines.set(v.node, v.line);
    }
    return { ...s, env: extendEnv(s.env, { values, types: [], structures: [] }) };
  }

  private bindPatVar(
    binds: PatBinds,
    name: string,
    node: { id: NodeId; span: Span },
    type: Type,
    line: number | null,
  ): void {
    if (binds.has(name)) {
      this.error(
        'DUPLICATE_BINDING',
        node.span,
        `${name} appears twice in the same pattern`,
        'Each variable can appear only once in a pattern. Use a different name, or compare the two values with = in the body.',
        `duplicate variable in pattern(s): ${name}`,
      );
      return;
    }
    binds.set(name, { name, node: node.id, span: node.span, type, line });
  }

  /** Check a pattern against the type it must match; collects its variables in `binds`. */
  checkPat(p: Pat, expected: Type, why: PatWhy, s: Scope, binds: PatBinds): Type {
    this.rememberSpan(p);
    const text = this.text(p);
    const relateTo = (actual: Type, fromA: (number | null)[], note: Note, clashNote?: Note) =>
      this.relate({
        expected,
        actual,
        silent: why.silentFor !== undefined && expected === why.silentFor,
        reason: why.reason,
        node: why.node,
        span: why.span,
        // In `val p = e` the pattern is checked against e's type: name the piece of p. An
        // element of a list pattern is checked against the earlier ones: name the earlier
        // element and the piece of this one.
        related:
          why.reason === 'val-binding'
            ? [p.id]
            : why.reason === 'list-elems'
              ? [...why.related, p.id]
              : why.related,
        ...(why.slot ? { slot: why.slot } : {}),
        fromE: why.from,
        fromA,
        rule: why.rule === 'clauses-agree' ? 'clauses-agree' : 'unify',
        note: why.matchNote ?? note,
        clashNote:
          clashNote ??
          ((show) =>
            `${text} matches ${describeType(this.resolve(actual), show)}, but ${why.role} is ${describeType(this.resolve(expected), show)}`),
      });
    switch (p.kind) {
      case 'WildPat':
        this.setNodeType(p.id, expected);
        return expected;
      case 'ConstPat': {
        const t = this.literalTypeAt(p.value, s.level);
        this.checkLiteral(p.value, p, t);
        this.setNodeType(p.id, t);
        if (p.value.type === 'real') {
          this.error(
            'NOT_EQUALITY_TYPE',
            p.span,
            'a real number cannot be used as a pattern',
            'A constant in a pattern is compared with the value being matched, and reals cannot be compared with =, ' +
              'so Standard ML allows no real constants in patterns (SML/NJ reports a syntax error). ' +
              'A variable or _ can still match a real: match it with a variable and compare in the body, ' +
              'for example with Real.== (x, 1.0) or with Real.abs (x - 1.0) < 1E~9.',
            // The explainer replaces this with SML/NJ's syntax error for the place (explain/smlnj.ts).
            'real constant in pattern',
          );
          // SML/NJ's parser repairs it to _ (and stops): it causes no type error of its own.
          this.setNodeType(p.id, expected);
          return expected;
        }
        // (0 : int): the written type already says it.
        if (why.rule === 'annotation' && typeEquals(this.resolve(expected), t)) return t;
        const line = this.emitHas(p.id, text, t, 'literals', [], this.literalNote(text, t));
        relateTo(t, [line], `${why.role} matches ${text}`);
        return t;
      }
      case 'VarPat': {
        const r = lookupValue(s.env, p.name);
        const isCon = r.ok && r.value.status !== 'var';
        if (!isCon && p.name.qualifiers.length > 0) {
          if (!r.ok && r.failedAt !== null) this.unboundStructure(r.failedAt, p.name, s.env);
          else
            this.error(
              'UNBOUND_CONSTRUCTOR',
              p.span,
              r.ok
                ? `${longName(p.name)} is not a constructor`
                : `${longName(p.name)} is not a defined constructor`,
              'A qualified name in a pattern must be a datatype or exception constructor.',
              `unbound constructor: ${longName(p.name)}`,
            );
          this.setNodeType(p.id, expected);
          return expected;
        }
        if (!isCon) {
          const line = this.emitHas(
            p.id,
            p.name.name,
            expected,
            why.rule,
            this.patFrom(why, expected),
            `${p.name.name} is ${why.role}`,
          );
          this.bindPatVar(binds, p.name.name, p, expected, line);
          this.setNodeType(p.id, expected);
          return expected;
        }
        const b = (r as { value: ValueBinding }).value;
        const name = longName(p.name);
        const { type } = this.instantiate(b.scheme, s.level);
        if (this.solver.prune(type).tag === 'arrow') {
          this.error(
            'CONSTRUCTOR_ARITY',
            p.span,
            `${name} needs an argument in this pattern`,
            `${name} is a constructor that carries a value, so the pattern must give it one, as in ${name} x.`,
            `data constructor ${name} used without argument in pattern`,
          );
          this.setNodeType(p.id, expected);
          return expected;
        }
        this.setNodeType(p.id, type);
        // (iEmpty : iTree): the written type already says it.
        if (why.rule === 'annotation' && typeEquals(this.resolve(expected), this.resolve(type)))
          return type;
        const line = this.emitHas(p.id, name, type, 'patterns', [], `definition of ${name}`);
        relateTo(type, [line], `${why.role} matches ${name}`);
        return type;
      }
      case 'ConAppPat':
        return this.checkConPat(p, p.con, [p.arg], expected, why, s, binds, relateTo);
      case 'InfixConPat':
        return this.checkConPat(p, p.op, [p.left, p.right], expected, why, s, binds, relateTo);
      case 'TuplePat': {
        if (p.elems.length === 0) {
          this.setNodeType(p.id, unitType);
          const line = this.emitHas(p.id, '()', unitType, 'patterns', [], '() matches only unit');
          relateTo(unitType, [line], `${why.role} is unit`);
          return unitType;
        }
        const E = this.solver.prune(expected);
        if (
          E.tag === 'record' &&
          E.rest === null &&
          isTupleRecord(E) &&
          E.fields.length === p.elems.length
        ) {
          // What made the expected type a tuple ('a = 'c * int) is part of why.
          const from = this.patFrom(why, expected);
          const actuals = p.elems.map((el, i) =>
            this.checkPat(
              el,
              (E.fields[i] as RecordField).type,
              {
                ...why,
                from,
                role: `the ${ordinal(i)} component of ${why.role}`,
                slot: undefined,
                matchNote: undefined,
              },
              s,
              binds,
            ),
          );
          const t = tuple(actuals);
          this.setNodeType(p.id, t);
          return t;
        }
        const startLine = this.trace.count;
        // Each component starts general; its own lines say what it is, and
        // the variable standing for it is never shown. A _ has no line of its
        // own: when no equation shows the tuple either (a rule typed on its
        // own), it gets one.
        const quiet = why.silentFor !== undefined && expected === why.silentFor;
        const actuals = p.elems.map((el, i) => {
          const q = this.solver.fresh(s.level);
          if (quiet && el.kind === 'WildPat')
            this.emitHas(el.id, '_', q, 'start-general', [], '_ matches any value');
          return this.checkPat(
            el,
            q,
            {
              ...why,
              rule: 'patterns',
              role: `the ${ordinal(i)} component of ${why.role}`,
              slot: undefined,
              silentFor: q,
              matchNote: undefined,
            },
            s,
            binds,
          );
        });
        const t = tuple(actuals);
        this.setNodeType(p.id, t);
        const compLines = range(startLine + 1, this.trace.count);
        // A _ has no line of its own: its new type variable comes in here.
        const wild = p.elems.some((el) => el.kind === 'WildPat');
        relateTo(
          t,
          compLines,
          `${why.role} is the tuple ${text}${wild ? ', with a new type variable for each _' : ''}`,
        );
        return t;
      }
      case 'RecordPat': {
        this.checkDuplicateLabels(p.fields.map((f) => f.label));
        const fields = p.fields;
        const E = this.solver.prune(expected);
        const known = E.tag === 'record' ? new Map(E.fields.map((f) => [f.label, f.type])) : null;
        const knownFrom = this.patFrom(why, expected);
        const startLine = this.trace.count;
        const actuals: RecordField[] = fields.map((f) => {
          const k = known?.get(f.label.name);
          const q = k ?? this.solver.fresh(s.level);
          return {
            label: f.label.name,
            type: this.checkPat(
              f.pat,
              q,
              {
                ...why,
                rule: k ? why.rule : 'patterns',
                from: k ? knownFrom : why.from,
                role: `the ${f.label.name} field of ${why.role}`,
                slot: undefined,
                matchNote: undefined,
                ...(k ? {} : { silentFor: q }),
              },
              s,
              binds,
            ),
          };
        });
        const t = record(actuals, p.flexible ? this.solver.freshRow(s.level) : null);
        this.setNodeType(p.id, t);
        const wild = fields.some((f) => f.pat.kind === 'WildPat' && !known?.has(f.label.name));
        relateTo(
          t,
          range(startLine + 1, this.trace.count),
          `${why.role} is a record with these fields${wild ? ', with a new type variable for each _' : ''}`,
        );
        return t;
      }
      case 'ListPat': {
        // A vector pattern #[p1, p2] (SML/NJ extension) is typed like a list
        // pattern, at `t vector`.
        const tc = p.vector ? TYCONS.vector : TYCONS.list;
        const what = p.vector ? 'vector' : 'list';
        const E = this.solver.prune(expected);
        let elemT: Type;
        // Where the elements' type comes from: the expected list type, or the
        // line saying the pattern is a list.
        let elemFrom: (number | null)[];
        if (E.tag === 'con' && E.con.stamp === tc.stamp) {
          elemT = E.args[0] as Type;
          elemFrom = this.patFrom(why, expected);
          if (p.elems.length === 0)
            this.emitHas(p.id, text, E, 'patterns', elemFrom, `${text} matches ${why.role}`);
        } else {
          elemT = this.solver.fresh(s.level);
          const t = con(tc, [elemT]);
          const line = this.emitHas(
            p.id,
            text,
            t,
            'patterns',
            [],
            p.elems.length === 0 ? `${text} is a ${what}` : `${text} is a ${what}`,
          );
          relateTo(t, [line], `${why.role} is a ${what}`);
          elemFrom = [line, ...this.linesSince(elemT, line)];
        }
        // SML/NJ types a list pattern as conses: one error at most.
        this.sites.push({ hit: false });
        try {
          p.elems.forEach((el, i) =>
            this.checkPat(
              el,
              elemT,
              // After the first, an element has the type of the ones before it (the explainer names them).
              i === 0
                ? {
                    reason: 'constructor',
                    node: p.id,
                    span: el.span,
                    related: [],
                    rule: 'patterns',
                    from: elemFrom,
                    role: `the ${ordinal(i)} element of the ${what}`,
                  }
                : {
                    reason: 'list-elems',
                    node: p.id,
                    span: el.span,
                    related: [p.elems[i - 1]!.id],
                    rule: 'patterns',
                    from: elemFrom,
                    role: `the ${ordinal(i)} element of the ${what}`,
                  },
              s,
              binds,
            ),
          );
        } finally {
          this.sites.pop();
        }
        const t = con(tc, [elemT]);
        this.setNodeType(p.id, t);
        return t;
      }
      case 'AnnotPat': {
        const t = this.elabTy(p.ty, s);
        this.setNodeType(p.id, t);
        const inner = p.pat;
        const text = this.text(inner);
        const variable =
          inner.kind === 'VarPat' &&
          inner.name.qualifiers.length === 0 &&
          !this.isConstructor(inner.name, s.env);
        let ownReason: Note | null = variable
          ? 'the pattern binds this name with the written type'
          : null;
        if (inner.kind === 'VarPat' && !variable) {
          const found = lookupValue(s.env, inner.name);
          if (
            found.ok &&
            found.value.status !== 'var' &&
            found.value.scheme.body.tag !== 'arrow' &&
            this.writtenInstance(found.value.scheme, t)
          )
            ownReason = `definition of ${text}, with the written type`;
        } else if (
          inner.kind === 'ConstPat' &&
          inner.value.type !== 'real' &&
          this.literalCanBe(inner.value, this.resolve(t), s.level)
        ) {
          ownReason = (show) => `${text} is ${describeType(t, show)}, matching the written type`;
          this.checkLiteral(inner.value, inner, t);
        } else if (inner.kind === 'ListPat' && inner.elems.length === 0) {
          const T = this.resolve(t);
          if (T.tag === 'con' && T.con.stamp === (inner.vector ? TYCONS.vector : TYCONS.list).stamp)
            ownReason = `${text} is a ${inner.vector ? 'vector' : 'list'}, with the written type`;
        }
        let line: number | null;
        if (ownReason !== null) {
          line = this.emitHas(inner.id, text, t, 'annotation', [], ownReason, { focus: [p.id] });
          this.setNodeType(inner.id, t);
          if (variable && inner.kind === 'VarPat')
            this.bindPatVar(binds, inner.name.name, inner, t, line);
        } else {
          const own = this.solver.fresh(s.level);
          const before = this.trace.count;
          if (inner.kind === 'WildPat')
            this.emitHas(inner.id, '_', own, 'patterns', [], '_ matches any value');
          this.checkPat(
            inner,
            own,
            {
              ...why,
              rule: 'patterns',
              from: [],
              slot: undefined,
              silentFor: own,
              matchNote: undefined,
            },
            s,
            binds,
          );
          const ownLines = range(before + 1, this.trace.count);
          line = this.emitHas(inner.id, text, t, 'annotation', [], 'written type', {
            focus: [p.id],
          });
          const checked = this.relate({
            expected: t,
            actual: own,
            reason: 'annotation',
            node: p.id,
            span: p.span,
            fromE: [line],
            fromA: ownLines,
            note: `${text} matches the written type`,
            preferNote: true,
            clashNote: (show) => this.writtenTypeClash(text)(show, t, this.resolve(own)),
          });
          if (!checked.ok) return t;
        }
        relateTo(t, [line], `${text} is ${why.role}`);
        return t;
      }
      case 'AsPat': {
        const name: LongId = { ...p.name, kind: 'LongId', qualifiers: [] };
        if (this.isConstructor(name, s.env)) {
          const swap =
            p.pat.kind === 'VarPat' && !this.isConstructor(p.pat.name, s.env)
              ? ` Possible fix: swap the two sides, \`${p.pat.name.name} as ${p.name.name}\`.`
              : '';
          this.error(
            'OTHER',
            p.span,
            `only a variable can stand to the left of as, but ${p.name.name} is a constructor`,
            `In \`x as pattern\`, x names the whole value the pattern matches, so it must be a variable.${swap}`,
            'pattern to left of "as" must be variable',
          );
        }
        let t = expected;
        let line: number | null;
        if (p.ty) {
          // x : ty as pat: the written type is x's line.
          t = this.elabTy(p.ty, s);
          line = this.emitHas(p.name.id, p.name.name, t, 'annotation', [], 'written type', {
            focus: [p.id],
          });
          relateTo(t, [line], `${p.name.name} names ${why.role}`);
        } else {
          line = this.emitHas(
            p.name.id,
            p.name.name,
            t,
            why.rule,
            this.patFrom(why, t),
            `${p.name.name} names ${why.role}`,
          );
        }
        this.bindPatVar(binds, p.name.name, p.name, t, line);
        this.setNodeType(p.name.id, t);
        const inner = this.checkPat(p.pat, t, { ...why, slot: undefined }, s, binds);
        this.setNodeType(p.id, t);
        return inner;
      }
    }
  }

  private checkConPat(
    p: Pat,
    conId: LongId,
    args: readonly Pat[],
    expected: Type,
    why: PatWhy,
    s: Scope,
    binds: PatBinds,
    relateTo: (actual: Type, fromA: (number | null)[], note: Note) => unknown,
  ): Type {
    const name = longName(conId);
    this.rememberSpan(conId);
    const r = lookupValue(s.env, conId);
    const bail = () => {
      // SML/NJ binds nothing in the argument of a constructor application
      // that is wrong: each use of its variables is an unbound name (and the
      // derivation says nothing about them).
      const lost: PatBinds = new Map();
      this.trace.quietly(() => {
        for (const a of args)
          this.checkPat(a, this.solver.fresh(s.level), { ...why, slot: undefined }, s, lost);
      });
      for (const v of lost.keys()) this.lostPatVars.set(v, displayText(this.text(p), 30));
      this.setNodeType(p.id, expected);
      return expected;
    };
    if (!r.ok || r.value.status === 'var') {
      if (!r.ok && r.failedAt !== null) this.unboundStructure(r.failedAt, conId, s.env);
      else
        this.error(
          'UNBOUND_CONSTRUCTOR',
          conId.span,
          r.ok
            ? `${name} is not a constructor, so it cannot be applied in a pattern`
            : `${name} is not a defined constructor`,
          r.ok
            ? `Only datatype and exception constructors can take an argument in a pattern. ${name} is a variable.`
            : `There is no constructor named ${name} at this point. Check the spelling, or declare it in a datatype first.`,
          // An unbound name in a pattern is a variable to SML/NJ.
          `non-constructor applied to argument in pattern: ${name}`,
        );
      return bail();
    }
    const { type } = this.instantiate(r.value.scheme, s.level);
    const t = this.solver.prune(type);
    if (t.tag !== 'arrow') {
      this.error(
        'CONSTRUCTOR_ARITY',
        p.span,
        `${name} does not take an argument`,
        `${name} is a constant constructor; write it alone, without an argument.`,
        // No space after the colon: SML/NJ 110.99.3 prints `in pattern:NONE`.
        `constant constructor applied to argument in pattern:${name}`,
      );
      return bail();
    }
    this.setNodeType(conId.id, type);
    const conLine = this.emitHas(conId.id, name, type, 'patterns', [], `definition of ${name}`);
    relateTo(t.to, [conLine], `${why.role} matches ${this.text(p)}`);
    const isCons = name === '::';
    if (args.length === 1) {
      const arg = args[0] as Pat;
      // SOME (SOME x): "the outer SOME's argument matches SOME x".
      const nested = arg.kind === 'ConAppPat' && longName(arg.con) === name;
      this.checkPat(
        arg,
        t.from,
        {
          reason: 'constructor',
          node: p.id,
          span: arg.span,
          related: [],
          rule: 'patterns',
          from: [conLine],
          role: `${nested ? 'the outer ' : ''}${name}'s argument`,
        },
        s,
        binds,
      );
    } else {
      const dom = this.solver.prune(t.from);
      const parts =
        dom.tag === 'record' && isTupleRecord(dom) && dom.fields.length === args.length
          ? dom.fields.map((f) => f.type)
          : null;
      args.forEach((a, i) =>
        this.checkPat(
          a,
          parts ? (parts[i] as Type) : this.solver.fresh(s.level),
          {
            reason: 'constructor',
            node: p.id,
            span: a.span,
            related: [],
            rule: 'patterns',
            from: [conLine],
            role: isCons
              ? i === 0
                ? 'the head of the list'
                : 'the tail of the list'
              : `${name}'s ${ordinal(i)} argument`,
          },
          s,
          binds,
        ),
      );
    }
    this.setNodeType(p.id, t.to);
    return t.to;
  }

  private checkDuplicateLabels(labels: readonly { name: string; span: Span }[]): void {
    const seen = new Set<string>();
    for (const l of labels) {
      if (seen.has(l.name))
        this.error(
          'DUPLICATE_BINDING',
          l.span,
          `the label ${l.name} appears twice in this record`,
          'Each field of a record can be given only once.',
          `duplicate label in record: ${l.name}`,
        );
      seen.add(l.name);
    }
  }

  // -------------------------------------------------------------------------
  // Declarations
  // -------------------------------------------------------------------------

  /** Elaborate the declarations of a `let` and return the scope for its body. */
  elabLocalDecs(decs: readonly Dec[], s: Scope): Scope {
    let env = s.env;
    for (const d of decs) {
      const r = this.elabDec(d, { ...s, env }, false);
      env = extendEnv(env, r.delta);
    }
    return { ...s, env };
  }

  /** Elaborate a sequence of declarations (e.g. a structure body); returns what they bind together. */
  elabDecs(decs: readonly AnyNode[], s: Scope, top: boolean): DecResult {
    let env = s.env;
    const results: DecResult[] = [];
    for (const d of decs) {
      const r = this.elabAnyDec(d, { ...s, env }, top);
      env = extendEnv(env, r.delta);
      results.push(r);
    }
    return {
      delta: concatDeltas(...results.map((r) => r.delta)),
      values: results.flatMap((r) => r.values),
      things: results.flatMap((r) => r.things),
    };
  }

  /**
   * Any declaration. Module-level ones (structures, signatures, functors) are
   * elaborated by modules/ and never reach the core; check() routes them.
   */
  elabAnyDec(d: AnyNode, s: Scope, top: boolean): DecResult {
    if (isCoreDec(d)) return this.elabDec(d, s, top);
    this.error(
      'OTHER',
      (d as { span: Span }).span,
      'a structure, signature or functor cannot be declared here',
      'Structures, signatures and functors can only be declared at top level or inside other structures.',
      null,
    );
    return emptyResult;
  }

  /**
   * One core declaration inside a structure (the core API for modules/):
   * elaborate it in `env`, settle overloading and the value restriction as
   * SML/NJ does at the end of each declaration, and return what it binds with
   * types fully resolved. Type constructors it declares get `path`.
   */
  elabCoreDecIn(dec: Dec, env: Env, path: readonly string[]): StructureEnv {
    const r = this.elabDec(dec, { env, level: 0, tyvars: new Map(), path }, true);
    const finals = new Map(this.finalizeValues(r.values).map((f) => [f.v.binding, f]));
    for (const { v, scheme } of finals.values()) {
      this.nodeSchemes.set(v.node, scheme);
      if (!this.decFailed)
        this.emitScheme(
          v.node,
          [...path, v.name].join('.'),
          scheme,
          v.startLine,
          v.startType,
          'top',
          v.generalized,
        );
    }
    const values: [string, ValueBinding][] = r.delta.values.map(([name, b]) => {
      const sc = finals.get(b)?.scheme ?? b.scheme;
      return [name, { ...b, scheme: { quantified: sc.quantified, body: this.resolve(sc.body) } }];
    });
    return deltaToStructure({ ...r.delta, values });
  }

  /** A diagnostic from module elaboration; an error fails the declaration. */
  addDiagnostic(d: Diagnostic): void {
    this.diagnosticClashCounts.push(this.clashes.length);
    this.diagnostics.push(d);
    if (d.severity === 'error') this.failAt(d.span);
  }

  /**
   * Finish a top-level structure, signature or functor declaration: record the
   * REPL lines modules/ printed and the values a top-level `local` binds.
   */
  endModuleDec(
    td: TopDec,
    modules: readonly Omit<TopBinding, 'dec' | 'scheme'>[],
    core: StructureEnv,
    printEnv?: Env,
  ): void {
    if (!this.decFailed) {
      for (const [name, b] of core.values)
        if (b.status === 'var')
          this.topBindings.push({
            name,
            kind: 'val',
            scheme: b.scheme,
            printed: printEnv ? printTypeIn(printEnv, b.scheme.body) : printType(b.scheme.body),
            dec: td.id,
            span: this.spanOf(b.origin ?? td.id),
          });
      for (const m of modules) this.topBindings.push({ ...m, scheme: null, dec: td.id });
    }
    this.trace.finish();
  }

  elabDec(d: Dec, s: Scope, top: boolean): DecResult {
    switch (d.kind) {
      case 'ValDec':
        return this.elabValDec(d, s, top);
      case 'FunDec':
        return this.elabFunDec(d, s, top);
      case 'TypeDec':
        return this.elabTypeDec(d, s);
      case 'DatatypeDec':
        return this.elabDatatypeDec(d, s);
      case 'DatatypeReplDec':
        return this.elabDatatypeRepl(d, s);
      case 'AbstypeDec': {
        // Inside its body an abstype is an ordinary datatype; outside it the
        // type is abstract: no constructors, and no equality (SML/NJ).
        const dt = this.elabDatatypeDec(
          {
            kind: 'DatatypeDec',
            id: d.id,
            span: d.span,
            bindings: d.bindings,
            withtype: d.withtype,
          },
          s,
        );
        const inner = { ...s, env: extendEnv(s.env, dt.delta) };
        const body = this.elabDecs(d.body, inner, top);
        const types = dt.delta.types.map(([name, b]): [string, TypeBinding] => {
          if (b.tycon === null) return [name, b];
          (b.tycon as { equality: TyCon['equality'] }).equality = 'never';
          return [name, { ...b, constructors: [] }];
        });
        // Datatypes exported by the body may contain the now abstract type,
        // possibly through another datatype. Recompute the lost equality to
        // a fixed point, preserving equality of references and phantom types.
        for (let changed = true; changed;) {
          changed = false;
          for (const constructors of this.datatypeConstructors.values()) {
            for (const [, binding] of constructors) {
              const t = binding.scheme.body;
              if (t.tag !== 'arrow' || t.to.tag !== 'con') continue;
              const tc = t.to.con;
              if (tc.equality !== 'never' && !admitsEqualityAssuming(t.from, new Map())) {
                (tc as { equality: TyCon['equality'] }).equality = 'never';
                changed = true;
              }
            }
          }
        }
        const abstract = d.bindings.map((db): DeclaredThing => ({
          name: db.name.name,
          kind: 'type',
          printed: `type ${paramsHeader(db.tyvars.length)}${db.name.name}`,
          node: db.id,
          span: db.name.span,
        }));
        return {
          delta: concatDeltas({ values: [], types, structures: [] }, body.delta),
          values: body.values,
          things: [...abstract, ...dt.things.filter((t) => t.kind === 'type'), ...body.things],
        };
      }
      case 'ExceptionDec':
        return this.elabExceptionDec(d, s);
      case 'LocalDec': {
        const locals = this.elabDecs(d.locals, s, false);
        const inner = { ...s, env: extendEnv(s.env, locals.delta) };
        return this.elabDecs(d.body, inner, top);
      }
      case 'OpenDec': {
        const deltas: EnvDelta[] = [];
        let env = s.env;
        for (const id of d.structures) {
          const r = lookupStructure(env, id);
          if (!r.ok) {
            this.unboundStructure(r.failedAt ?? longName(id), id);
            continue;
          }
          const delta = structureToDelta(r.value);
          deltas.push(delta);
          env = extendEnv(env, delta);
        }
        return { delta: concatDeltas(...deltas), values: [], things: [] };
      }
      case 'FixityDec':
        return emptyResult;
    }
  }

  /** Explicit type variables scoped at this value declaration (Definition 4.6). */
  private scopeTyvars(
    explicit: readonly { name: string }[],
    bindings: unknown,
    s: Scope,
  ): { scope: Scope; rigids: RigidType[] } {
    // A binder (`fun 'a g`) starts a new 'a even where one is in scope; an
    // implicit one is scoped here only if no enclosing declaration has it.
    const names = [
      ...explicit.map((t) => t.name),
      ...unguardedTyvars(bindings).filter((n) => !s.tyvars.has(n)),
    ].filter((n, i, all) => all.indexOf(n) === i);
    if (names.length === 0) return { scope: s, rigids: [] };
    const rigids = names.map((n) => this.solver.freshRigid(s.level + 1, n));
    const tyvars = new Map(s.tyvars);
    rigids.forEach((r) => tyvars.set(r.name, r));
    const explicitTyvars = new Set(s.explicitTyvars);
    for (const r of rigids) if (explicit.some((v) => v.name === r.name)) explicitTyvars.add(r.id);
    return { scope: { ...s, tyvars, explicitTyvars }, rigids };
  }

  /** SML/NJ does not generalize a val whose pattern can raise Bind. */
  private irrefutable(p: Pat, env: Env): boolean {
    const soleConstructor = (id: LongId): boolean => {
      const r = lookupValue(env, id);
      return r.ok && r.value.status === 'con' && r.value.siblings?.length === 1;
    };
    switch (p.kind) {
      case 'WildPat':
        return true;
      case 'VarPat': {
        const r = lookupValue(env, p.name);
        return !r.ok || r.value.status === 'var' || soleConstructor(p.name);
      }
      case 'TuplePat':
        return p.elems.every((q) => this.irrefutable(q, env));
      case 'RecordPat':
        return p.fields.every((f) => this.irrefutable(f.pat, env));
      case 'AnnotPat':
      case 'AsPat':
        return this.irrefutable(p.pat, env);
      case 'ConAppPat':
        return soleConstructor(p.con) && this.irrefutable(p.arg, env);
      case 'InfixConPat':
        return (
          soleConstructor(p.op) && this.irrefutable(p.left, env) && this.irrefutable(p.right, env)
        );
      case 'ConstPat':
      case 'ListPat':
        return false;
    }
  }

  private elabValDec(d: ValDec, s0: Scope, top: boolean): DecResult {
    this.checkDuplicateTyvars(d.tyvars);
    const { scope: s, rigids } = this.scopeTyvars(d.tyvars, d.bindings, s0);
    if (d.bindings.some((b) => b.rec)) return this.elabValRec(d, s, s0, rigids, top);
    const inner: Scope = { ...s, level: s0.level + 1 };
    const all: {
      pv: PatVar;
      generalized: boolean;
      scheme: Scheme;
      start: number | null;
      startType: Type;
    }[] = [];
    for (const vb of d.bindings) {
      this.rememberSpan(vb);
      const simple = simpleVarPat(vb.pat);
      const binds: PatBinds = new Map();
      const expText = this.text(vb.exp);
      if (simple && simple.pat.kind === 'VarPat' && !this.isConstructor(simple.pat.name, s.env)) {
        const name = simple.pat.name.name;
        let t: Type;
        let start: number | null;
        if (simple.ty) {
          t = this.elabTy(simple.ty, inner);
          // "x : int list", not "x : int list : int list".
          start = this.emitHas(simple.pat.id, name, t, 'annotation', [], 'written type', {
            focus: [vb.pat.id],
          });
        } else {
          t = this.solver.fresh(inner.level);
          start = this.emitHas(
            simple.pat.id,
            name,
            t,
            'start-general',
            [],
            'start with the most general type',
          );
        }
        this.setNodeType(simple.pat.id, t);
        if (simple.ty) this.setNodeType(vb.pat.id, t);
        this.checkExp(
          vb.exp,
          {
            type: t,
            reason: 'val-binding',
            node: vb.id,
            span: vb.span,
            related: [],
            from: [start],
            rule: 'val-binding',
            role: `the value of ${name}`,
            note: `${name} is bound to ${expText}`,
            announce: !simple.ty,
            unifyNote: `${name} is bound to ${expText}`,
          },
          inner,
          (show, E, A) =>
            `${name} must be ${describeType(E, show)}, but ${expText} is ${describeType(A, show)}`,
        );
        // Even when both types are already equal, the answer depends on the
        // expression that supplies the value, not only on its written type.
        if (simple.ty) this.trace.concludeFrom(simple.pat.id, this.trace.lastTypeLine(vb.exp.id));
        this.bindPatVar(binds, name, simple.pat, t, start);
      } else {
        const patternType = this.solver.fresh(inner.level);
        const before = this.trace.count;
        this.sites.push({ hit: false });
        try {
          this.checkPat(
            vb.pat,
            patternType,
            {
              reason: 'val-binding',
              node: vb.id,
              span: vb.span,
              related: [],
              rule: 'patterns',
              from: [],
              role: expText,
              silentFor: patternType,
            },
            inner,
            binds,
          );
        } finally {
          this.sites.pop();
        }
        const patternLines = range(before + 1, this.trace.count);
        const r = this.synthExp(vb.exp, inner);
        this.relate({
          expected: r.type,
          actual: this.resolve(patternType),
          reason: 'val-binding',
          node: vb.id,
          span: vb.span,
          related: [vb.pat.id],
          fromE: [r.line],
          fromA: patternLines,
          note: 'the pattern matches the value of the expression',
          silent: patternLines.length === 0,
          clashNote: (show) =>
            `the pattern matches ${describeType(this.resolve(patternType), show)}, but ${expText} is ${describeType(this.resolve(r.type), show)}`,
          site: { hit: false },
        });
        for (const pv of binds.values()) {
          const fact = this.trace.line(pv.line)?.fact;
          if (fact?.kind === 'has-type' && !typeEquals(fact.type, this.resolve(pv.type)))
            this.emitHas(
              pv.node,
              pv.name,
              pv.type,
              'val-binding',
              [pv.line, ...this.linesSince(pv.type, pv.line), r.line],
              this.trace.line(pv.line)?.note ?? `${pv.name} is bound by the pattern`,
            );
        }
      }
      // A failed binding exports no value. Keep its unknowns for the error
      // explanation instead of replacing them with top-level dummy types.
      const nonExp =
        this.isNonExpansive(vb.exp, s.env) && (this.decFailed || this.irrefutable(vb.pat, s.env));
      for (const pv of binds.values()) {
        const g = this.generalize(pv.type, s0.level, nonExp, rigids, {
          node: pv.node,
          span: vb.span,
        });
        all.push({
          pv,
          generalized: g.generalized,
          scheme: g.scheme,
          start: pv.line,
          startType: pv.type,
        });
      }
    }
    this.checkDuplicateNames(
      all.map((a) => a.pv),
      (x) => `duplicate variable in pattern(s): ${x}`,
    );
    return this.finishValues(all, s0, top, d);
  }

  private elabValRec(d: ValDec, s: Scope, s0: Scope, rigids: RigidType[], top: boolean): DecResult {
    const inner: Scope = { ...s, level: s0.level + 1 };
    const fns: { pv: PatVar; exp: Exp; start: number | null; vb: (typeof d.bindings)[number] }[] =
      [];
    for (const vb of d.bindings) {
      this.rememberSpan(vb);
      const simple = simpleVarPat(vb.pat);
      if (!simple || simple.pat.kind !== 'VarPat') {
        this.error(
          'OTHER',
          vb.pat.span,
          'val rec can only bind a name',
          'In val rec, the left side must be a single name, as in val rec f = fn x => ...',
          'pattern to left of = in val rec must be a variable',
        );
        continue;
      }
      let e = vb.exp;
      while (e.kind === 'AnnotExp') e = e.exp;
      if (e.kind !== 'FnExp') {
        this.error(
          'OTHER',
          vb.exp.span,
          'val rec needs a fn on the right side',
          'A recursive value must be a function: val rec f = fn x => ...',
          'fn expression required on rhs of val rec',
        );
      }
      const name = simple.pat.name.name;
      let t: Type;
      let start: number | null;
      if (simple.ty) {
        t = this.elabTy(simple.ty, inner);
        start = this.emitHas(simple.pat.id, name, t, 'annotation', [], 'written type', {
          focus: [vb.pat.id],
        });
      } else {
        t = this.solver.fresh(inner.level);
        start = this.emitHas(
          simple.pat.id,
          name,
          t,
          'start-general',
          [],
          'start with the most general type',
        );
      }
      this.setNodeType(simple.pat.id, t);
      fns.push({
        pv: { name, node: simple.pat.id, span: simple.pat.span, type: t, line: start },
        exp: vb.exp,
        start,
        vb,
      });
    }
    this.checkDuplicateNames(
      fns.map((f) => f.pv),
      (x) => `duplicate function name in val rec dec: ${x}`,
    );
    const values: [string, ValueBinding][] = fns.map((f) => [
      f.pv.name,
      { scheme: monoScheme(f.pv.type), status: 'var', origin: f.pv.node, siblings: null },
    ]);
    for (const f of fns) {
      if (f.start !== null) this.binderLines.set(f.pv.node, f.start);
      this.recursive.add(f.pv.node);
    }
    const recScope: Scope = {
      ...inner,
      env: extendEnv(inner.env, { values, types: [], structures: [] }),
    };
    for (const f of fns) {
      this.checkExp(
        f.exp,
        {
          type: f.pv.type,
          reason: 'val-binding',
          node: f.vb.id,
          span: f.vb.span,
          related: [],
          from: [f.start],
          rule: 'val-binding',
          role: `the value of ${f.pv.name}`,
          note: `${f.pv.name} is bound to ${this.text(f.exp)}`,
          announce: true,
        },
        recScope,
      );
    }
    for (const f of fns) this.recursive.delete(f.pv.node);
    const all = fns.map((f) => {
      const g = this.generalize(f.pv.type, s0.level, true, rigids, {
        node: f.pv.node,
        span: f.vb.span,
      });
      return {
        pv: f.pv,
        generalized: g.generalized,
        scheme: g.scheme,
        start: f.start,
        startType: f.pv.type,
      };
    });
    // SML/NJ reports `val rec a = ... and b = ...` as b, then a.
    return this.finishValues([...all].reverse(), s0, top, d);
  }

  private elabFunDec(d: FunDec, s0: Scope, top: boolean): DecResult {
    this.checkDuplicateTyvars(d.tyvars);
    const { scope: s, rigids } = this.scopeTyvars(d.tyvars, d.bindings, s0);
    const inner: Scope = { ...s, level: s0.level + 1 };
    const fns = d.bindings.map((fb) => {
      this.rememberSpan(fb.name);
      const counts = fb.clauses.map((c) => c.params.length);
      const k = counts[0] ?? 1;
      // The parser reports clauses with different numbers of arguments; SML/NJ
      // binds nothing from such a declaration.
      if (counts.some((n) => n !== k)) this.markFailed();
      // SML/NJ knows only `'a -> 'b` for a curried function inside its own body.
      const asFn = k > 1 && this.curriedAsFn.has(fb.id);
      const args = Array.from({ length: asFn ? 1 : k }, () => this.solver.fresh(inner.level));
      const res = this.solver.fresh(inner.level);
      const type = arrows(args[0] ?? unitType, ...args.slice(1), res);
      const line = this.emitHas(
        fb.name.id,
        fb.name.name,
        type,
        'start-general',
        [],
        'start with the most general type',
      );
      this.setNodeType(fb.name.id, type);
      return { fb, k, asFn, args, res, type, line };
    });
    this.checkDuplicateNames(
      fns.map((f) => ({
        name: f.fb.name.name,
        node: f.fb.name.id,
        span: f.fb.name.span,
        type: f.type,
        line: f.line,
      })),
      (x) => `duplicate function names in fun dec: ${x}`,
    );
    const values: [string, ValueBinding][] = fns.map((f) => [
      f.fb.name.name,
      { scheme: monoScheme(f.type), status: 'var', origin: f.fb.name.id, siblings: null },
    ]);
    for (const f of fns) {
      if (f.line !== null) this.binderLines.set(f.fb.name.id, f.line);
      this.recursive.add(f.fb.name.id);
    }
    const recScope: Scope = {
      ...inner,
      env: extendEnv(inner.env, { values, types: [], structures: [] }),
    };
    const prepare = (f: (typeof fns)[number], c: FunBind['clauses'][number], ci: number) => {
      const first = f.fb.clauses[0];
      const binds: PatBinds = new Map();
      c.params.forEach((p, i) => {
        if (i >= f.k) return;
        this.checkPat(
          p,
          f.args[i] as Type,
          {
            reason: ci === 0 ? 'fun-param' : 'clause-params',
            node: p.id,
            span: p.span,
            related: ci > 0 && first ? [(first.params[i] as Pat | undefined)?.id ?? first.id] : [],
            rule: ci === 0 ? 'inputs-outputs' : 'clauses-agree',
            from: [f.line],
            role: f.k === 1 ? 'the input' : `the ${ordinal(i)} input`,
          },
          recScope,
          binds,
        );
      });
      return {
        binds,
        resultType: c.resultTy ? this.elabTy(c.resultTy, recScope) : null,
        resultLine: null as number | null,
      };
    };
    const prepared = new Map<NodeId, ReturnType<typeof prepare>>();
    // SML/NJ checks every unary clause's header before checking any body,
    // including the headers of functions joined by and.
    for (const f of fns) {
      if (f.k !== 1) continue;
      f.fb.clauses.forEach((c, ci) => prepared.set(c.id, prepare(f, c, ci)));
      f.fb.clauses.forEach((c, ci) => {
        const header = prepared.get(c.id)!;
        if (!header.resultType || !c.resultTy) return;
        header.resultLine = this.emitHas(
          c.resultTy.id,
          `result of ${f.fb.name.name}`,
          header.resultType,
          'annotation',
          [],
          'written result type',
        );
        this.relate({
          expected: f.res,
          actual: header.resultType,
          reason: ci === 0 ? 'annotation' : 'clause-params',
          node: c.id,
          span: c.resultTy.span,
          related: ci > 0 && f.fb.clauses[0] ? [f.fb.clauses[0].id] : [],
          fromE: [f.line],
          fromA: [header.resultLine],
          rule: ci === 0 ? 'unify' : 'clauses-agree',
          note:
            ci === 0 ? 'the written result type is the result' : 'all written result types agree',
          clashNote: 'the written result type disagrees with the other clauses',
        });
      });
    }
    for (const f of fns) {
      if (f.asFn) {
        this.elabCurriedClauses(f, recScope);
        continue;
      }
      const first = f.fb.clauses[0];
      f.fb.clauses.forEach((c, ci) => {
        const header = prepared.get(c.id) ?? prepare(f, c, ci);
        const cs = this.withPatBinds(recScope, header.binds);
        const resultType = header.resultType;
        // A constructor or polymorphic name can choose the written instance
        // directly. There is no intermediate type variable to explain.
        if (c.resultTy && c.body.kind === 'VarExp') {
          const found = lookupValue(cs.env, c.body.name);
          const written = resultType!;
          if (
            !this.decFailed &&
            (ci === 0 || typeEquals(this.resolve(f.res), this.resolve(written))) &&
            found.ok &&
            (found.value.scheme.quantified.length > 0 || found.value.status !== 'var') &&
            this.writtenInstance(found.value.scheme, written)
          ) {
            const body = this.synthAnnot(
              { kind: 'AnnotExp', id: c.id, span: c.span, exp: c.body, ty: c.resultTy },
              cs,
            );
            this.relate({
              expected: f.res,
              actual: body.type,
              reason: 'fun-result',
              node: c.body.id,
              span: c.body.span,
              fromE: [f.line],
              fromA: [body.line],
              note: 'the body is the result and matches the written result type',
              preferNote: true,
            });
            if (ci > 0 || (f.k === 1 && c.resultTy))
              this.emitHas(
                c.id,
                `result of ${f.fb.name.name}`,
                f.res,
                'inputs-outputs',
                [...this.cite({ type: f.res, line: f.line }), body.line],
                'the body matches the written result type',
              );
            return;
          }
        }

        const from: (number | null)[] = [f.line];
        const announce = true;
        // SML/NJ gives a curried function's written result type to the body
        // only (`fn x => fn y => (e : ty)`): a recursive call inside does not
        // see it, and a body that disagrees "doesn't match the constraint".
        // Preserve contextual checking through control flow and written aliases:
        // it determines SML/NJ's error site and spelling of the final type.
        const constraint = f.k > 1 ? c.resultTy : null;
        this.checkExp(
          c.body,
          {
            type: f.res,
            reason: ci === 0 ? 'fun-result' : 'clause-result',
            node: c.body.id,
            span: c.body.span,
            related: ci > 0 && first ? [first.body.id] : [],
            from,
            rule: ci === 0 ? 'inputs-outputs' : 'clauses-agree',
            role: 'the result',
            note: ci === 0 ? 'the body is the result' : 'all clauses return the same type',
            label: 'the body',
            announce,
            unifyNote: ci === 0 ? 'the body is the result' : 'all clauses return the same type',
            // The written result type already states the body's type.
            ...(announce ? {} : { stated: c.body.id }),
          },
          cs,
          (show, E, A) =>
            ci === 0
              ? `the body is ${describeType(A, show)}, but the result must be ${describeType(E, show)}`
              : `this clause returns ${describeType(A, show)}, but the earlier clauses return ${describeType(E, show)}`,
        );
        if (ci > 0 || (f.k === 1 && c.resultTy)) {
          const own = this.trace.lastTypeLine(c.body.id);
          const bodyLine = own ?? this.binderLines.get(this.valueOfExp(c.body, cs)) ?? null;
          const stated = this.trace.line(own);
          if (
            ci === 0 &&
            stated?.fact.kind === 'has-type' &&
            f.line !== null &&
            stated.from.includes(f.line) &&
            typeEquals(this.resolve(stated.fact.type), this.resolve(f.res))
          ) {
            // "0 : int, the body is the result" already links the body to the
            // written result type: say so there instead of restating it.
            this.trace.appendNote(own, 'it matches the written result type');
          } else if (bodyLine !== null && this.trace.active)
            this.emitHas(
              // A body with no line of its own (`= x`) is named, not "result of f".
              own === null ? c.body.id : c.id,
              own === null ? this.text(c.body) : `result of ${f.fb.name.name}`,
              f.res,
              'inputs-outputs',
              [...this.cite({ type: f.res, line: f.line }), bodyLine].sort(
                (a, b) => (a ?? 0) - (b ?? 0),
              ),
              c.resultTy
                ? 'the body matches the written result type'
                : "this clause's body has the function's result type",
            );
        }
        if (constraint) {
          const t = this.elabTy(constraint, cs);
          // Hover and explanations need the declared result, including on a
          // failed declaration whose body inferred a different type.
          if (f.k === 1) this.setNodeType(f.fb.name.id, arrows(f.args[0] ?? unitType, t));
          // Checked after the body (as SML/NJ does): when the body already has
          // the written type, it adds nothing to state.
          const al = typeEquals(this.resolve(t), this.resolve(f.res))
            ? null
            : this.emitHas(
                c.body.id,
                this.text(c.body),
                t,
                'annotation',
                [],
                'written result type',
                { label: 'the body' },
              );
          if (al === null)
            this.trace.appendNote(this.trace.count, 'matches the written result type');
          this.relate({
            expected: t,
            actual: f.res,
            reason: f.k === 1 ? (ci === 0 ? 'fun-result' : 'clause-result') : 'annotation',
            node: c.body.id,
            span: c.body.span,
            fromE: [al],
            fromA: [f.line],
            note: 'the body matches the written result type',
            preferNote: true,
            clashNote: (show) =>
              `the body is ${describeType(this.resolve(f.res), show)}, but the written result type is ${describeType(t, show)}`,
          });
        }
      });
    }
    for (const f of fns) this.recursive.delete(f.fb.name.id);
    const all = fns.map((f) => {
      const g = this.generalize(f.type, s0.level, true, rigids, {
        node: f.fb.name.id,
        span: f.fb.span,
      });
      return {
        pv: {
          name: f.fb.name.name,
          node: f.fb.name.id,
          span: f.fb.name.span,
          type: f.type,
          line: f.line,
        },
        generalized: g.generalized,
        scheme: g.scheme,
        start: f.line,
        startType: f.type,
      };
    });
    return this.finishValues(all, s0, top, d);
  }

  /**
   * A curried function's clauses as SML/NJ types them, from
   * `fun f p1 p2 = e | ...` read as
   * `f = fn x1 => fn x2 => case (x1, x2) of (p1, p2) => e | ...`: each clause
   * on its own, later clauses against the first (one error per clause), then
   * f's first input against the first clause's first pattern ("case object
   * and rules") and f's result against the rest of the clause ("right-hand
   * side of clause"). f's type here is `'a -> 'b` (args[0] -> res).
   */
  private elabCurriedClauses(
    f: {
      readonly fb: FunBind;
      readonly k: number;
      readonly args: readonly Type[];
      readonly res: Type;
      readonly line: number | null;
    },
    s: Scope,
  ): void {
    const name = f.fb.name.name;
    const clauses = f.fb.clauses.map((c, ci) => {
      const binds: PatBinds = new Map();
      const params = c.params.slice(0, f.k).map((p, i): Typed => {
        const q = this.solver.fresh(s.level);
        const before = this.trace.count;
        this.checkPat(
          p,
          q,
          {
            reason: ci === 0 ? 'fun-param' : 'clause-params',
            node: p.id,
            span: p.span,
            related: [],
            rule: 'patterns',
            from: [],
            role: `the ${ordinal(i)} input`,
            silentFor: q,
          },
          s,
          binds,
        );
        return { type: q, line: this.firstLineSince(before) };
      });
      const cs = this.withPatBinds(s, binds);
      let body = this.synthExp(c.body, cs);
      if (c.resultTy) {
        const t = this.elabTy(c.resultTy, cs);
        // When the body already has the written type, it adds nothing to state.
        const al = typeEquals(this.resolve(t), this.resolve(body.type))
          ? body.line
          : this.emitHas(c.body.id, this.text(c.body), t, 'annotation', [], 'written result type', {
              label: 'the body',
            });
        const bodyType = body.type;
        const r = this.relate({
          expected: t,
          actual: bodyType,
          reason: 'annotation',
          node: c.body.id,
          span: c.body.span,
          fromE: [al],
          fromA: [body.line],
          note: 'the body matches the written result type',
          preferNote: true,
          clashNote: (show) =>
            `the body is ${describeType(this.resolve(bodyType), show)}, but the written result type is ${describeType(t, show)}`,
          site: { hit: false },
        });
        body = r.ok ? { type: t, line: al } : { type: this.errorType(s.level), line: null };
      }
      return { clause: c, params, body };
    });
    const first = clauses[0];
    if (!first) return;
    for (const later of clauses.slice(1)) {
      const site: ErrorSite = { hit: false };
      let ok = true;
      later.params.forEach((p, i) => {
        const fp = first.params[i];
        const pat = later.clause.params[i];
        const firstPat = first.clause.params[i];
        if (!ok || !fp || !pat || !firstPat) return;
        ok = this.relate({
          expected: fp.type,
          actual: p.type,
          reason: 'clause-params',
          node: pat.id,
          span: pat.span,
          related: [firstPat.id],
          fromE: [fp.line],
          fromA: [p.line],
          silent: p.line === null,
          rule: 'clauses-agree',
          note: 'all clauses take the same inputs',
          clashNote: (show) =>
            `${displayText(this.text(pat), 30)} matches ${describeType(this.resolve(p.type), show)}, but the first clause's pattern matches ${describeType(this.resolve(fp.type), show)}`,
          site,
        }).ok;
      });
      if (ok)
        this.relate({
          expected: first.body.type,
          actual: later.body.type,
          reason: 'clause-result',
          node: later.clause.body.id,
          span: later.clause.body.span,
          related: [first.clause.body.id],
          fromE: [first.body.line],
          fromA: [later.body.line],
          rule: 'clauses-agree',
          note: 'all clauses return the same type',
          clashNote: (show) =>
            `this clause returns ${describeType(this.resolve(later.body.type), show)}, but the first clause returns ${describeType(this.resolve(first.body.type), show)}`,
          site,
        });
      if (site.hit) this.decErrorSpans.push(later.clause.span);
    }
    const p0 = first.clause.params[0];
    const q0 = first.params[0];
    if (!p0 || !q0) return;
    const input = f.args[0] as Type;
    const object = this.relate({
      expected: input,
      actual: q0.type,
      reason: 'fun-param',
      node: p0.id,
      span: p0.span,
      fromE: [f.line],
      fromA: [q0.line],
      rule: 'inputs-outputs',
      note: `${name}'s first input is matched against ${displayText(this.text(p0), 30)}`,
      clashNote: (show) =>
        `${name}'s first input is ${describeType(this.resolve(input), show)} where it is used, but the pattern ${displayText(this.text(p0), 30)} matches ${describeType(this.resolve(q0.type), show)}`,
      site: { hit: false },
    });
    if (!object.ok) this.decErrorSpans.push(f.fb.span);
    const rest = first.params
      .slice(1)
      .map((p) => (object.ok ? p.type : this.solver.fresh(s.level)));
    const result = object.ok ? first.body.type : this.errorType(s.level);
    const rhs = arrows(rest[0] ?? result, ...rest.slice(1), ...(rest.length > 0 ? [result] : []));
    const rhsOk = this.relate({
      expected: f.res,
      actual: rhs,
      reason: 'fun-result',
      node: first.clause.id,
      span: first.clause.body.span,
      fromE: [f.line],
      fromA: [...first.params.slice(1).map((p) => p.line), first.body.line],
      rule: 'inputs-outputs',
      note: `${name} applied to its first input returns a function of the others`,
      clashNote: (show) =>
        `${name} applied to one input is used as ${describeType(this.resolve(f.res), show)}, but its clauses make it ${describeType(this.resolve(rhs), show)}`,
      site: { hit: false },
    });
    if (!rhsOk.ok) this.decErrorSpans.push(f.fb.span);
  }

  /**
   * Names joined by `and` must all differ. SML/NJ's message depends on the
   * declaration: "duplicate variable in pattern(s): x" (val), "duplicate
   * function names in fun dec: f", "duplicate function name in val rec dec: f".
   */
  private checkDuplicateNames(vs: readonly PatVar[], smlnj: (name: string) => string): void {
    forEachRepeat(vs, (v) =>
      this.error(
        'DUPLICATE_BINDING',
        v.span,
        `${v.name} is defined twice in the same declaration`,
        'Names joined by `and` must all be different.',
        smlnj(v.name),
      ),
    );
  }

  /** `val ('a, 'a) x = ...`: SML/NJ's "duplicate type variable name: a". */
  private checkDuplicateTyvars(tyvars: readonly { name: string; span: Span }[]): void {
    forEachRepeat(tyvars, (tv) =>
      this.error(
        'DUPLICATE_BINDING',
        tv.span,
        `the type variable ${tv.name} is listed twice`,
        'Each type variable in the list must have a different name.',
        `duplicate type variable name: ${tv.name.replace(/^'+/, '')}`,
      ),
    );
  }

  /** Common end of val/fun: record schemes, write generalize lines for local declarations. */
  private finishValues(
    all: readonly {
      pv: PatVar;
      generalized: boolean;
      scheme: Scheme;
      start: number | null;
      startType: Type;
    }[],
    s0: Scope,
    top: boolean,
    d: Dec,
  ): DecResult {
    const values: [string, ValueBinding][] = [];
    const bound: BoundValue[] = [];
    for (const a of all) {
      const binding: ValueBinding = {
        scheme: a.scheme,
        status: 'var',
        origin: a.pv.node,
        siblings: null,
      };
      values.push([a.pv.name, binding]);
      this.monoLocals.delete(a.pv.node);
      this.nodeSchemes.set(a.pv.node, a.scheme);
      if (!top) {
        const line = this.emitScheme(
          a.pv.node,
          a.pv.name,
          a.scheme,
          a.start,
          a.startType,
          'local',
          a.generalized,
        );
        const known = line ?? a.start;
        if (known !== null) this.binderLines.set(a.pv.node, known);
      }
      if (top)
        this.originInfo.set(
          a.pv.node,
          `${d.kind === 'FunDec' ? 'fun' : 'val'} ${a.pv.name}, line ${this.lineOf(a.pv)}`,
        );
      bound.push({
        name: a.pv.name,
        binding,
        node: a.pv.node,
        span: a.pv.span,
        generalized: a.generalized,
        startLine: a.start,
        startType: a.startType,
      });
    }
    return { delta: { values, types: [], structures: [] }, values: bound, things: [] };
  }

  /** The closing line of a binding's derivation: its resolved (and generalized) type. */
  emitScheme(
    node: NodeId,
    name: string,
    scheme: Scheme,
    start: number | null,
    startType: Type,
    where: 'local' | 'top',
    generalized: boolean,
  ): number | null {
    if (!this.trace.active) return null;
    // The start and the equations that changed it since (each one cited once:
    // an equation already shown in a later one is part of that one).
    const since = this.linesSince(startType, start);
    const from = [start, ...since, ...this.trace.conclusionFrom(node)];
    const poly = scheme.quantified.length > 0;
    // Type variables the value restriction kept from being polymorphic.
    const kept = !generalized && this.solver.freeVars(scheme.body).vars.length > 0;
    let rule: DerivationRule;
    let note: Note;
    if (where === 'local') {
      // Nothing learned since the start and nothing to generalize: the start
      // line already says it.
      if (!poly && !kept && since.length === 0 && start !== null) return null;
      rule = poly ? 'generalize' : kept ? 'value-restriction' : 'substitute';
      note = poly
        ? this.generalizeNote(name, scheme)
        : kept
          ? `${name} is not a value (it is computed), so its type is not generalized`
          : 'substitute into the start';
    } else {
      rule = poly ? 'stays-polymorphic' : 'substitute';
      // Nothing learned since the start: it is the answer as it stands.
      const what = since.length === 0 ? 'nothing to substitute' : 'substitute into the start';
      note = poly ? `${what}; what stays unknown is polymorphic` : what;
    }
    if (
      where === 'top' &&
      !poly &&
      since.length === 0 &&
      this.trace.conclusionFrom(node).some((line) => this.trace.line(line)?.rule === 'known-types')
    )
      note = 'the value matches the written type';
    return this.trace.emit({
      fact: { kind: 'has-scheme', subject: { node, text: name }, scheme },
      rule,
      from,
      focus: [node],
      note,
    });
  }

  /**
   * "g is polymorphic in 'c: each use gets a fresh copy. 'a stays: the code
   * around g uses it": which variables a local declaration's type is
   * polymorphic in, and which stay shared with the code around it.
   */
  private generalizeNote(name: string, scheme: Scheme): Note {
    const free = this.solver.freeVars(scheme.body).vars;
    const poly = free.filter((v) => scheme.quantified.includes(v.id));
    const stays = free.filter((v) => !scheme.quantified.includes(v.id));
    // A written type variable of the code around it ('a of `fun f (x : 'a)`) stays too.
    const shared: Type[] = [
      ...stays.filter((v) => v.overload === null),
      ...this.solver.rigidVars(scheme.body),
    ];
    const overloaded = stays.filter((v) => v.overload !== null);
    return (show) => {
      const list = (vs: readonly Type[]) => andList(vs.map((v) => show(v)));
      const one = (vs: readonly unknown[], a: string, b: string) => (vs.length === 1 ? a : b);
      let note = `${name} is polymorphic in ${list(poly)}: each use can give ${one(poly, 'it a different type', 'them different types')}`;
      if (shared.length > 0)
        note += `. ${list(shared)} ${one(shared, 'stays', 'stay')}: the code around ${name} uses ${one(shared, 'it', 'them')}`;
      if (overloaded.length > 0)
        note += `. ${list(overloaded)} ${one(overloaded, 'stays', 'stay')}: an overloaded operator's type is fixed at the end of the declaration`;
      return note;
    };
  }

  // -------------------------------------------------------------------------
  // Type declarations
  // -------------------------------------------------------------------------

  /** Type parameters of a datatype or abbreviation as generic variables. */
  private typeParams(tyvars: readonly { name: string; span: Span }[]): {
    ids: TyVarId[];
    scope: Map<string, Type>;
  } {
    const ids: TyVarId[] = [];
    const scope = new Map<string, Type>();
    this.checkDuplicateTyvars(tyvars);
    for (const tv of tyvars) {
      // A parameter spelled ''a is an ordinary parameter (SML/NJ: `datatype ''a t
      // = T of ''a` is `datatype 'a t = T of 'a`, and `T 1.0 : real t`).
      const v = this.solver.fresh(Number.MAX_SAFE_INTEGER);
      ids.push(v.id);
      scope.set(tv.name, v);
      // The derivation shows the parameter as written ('elem, not 'a).
      this.trace.nameAs(v.id, tv.name.replace(/^''/, "'"));
    }
    return { ids, scope };
  }

  /** An abbreviation's binding, and its body as written (`t` in `type u = t`), for printing. */
  private abbreviation(tb: TypBind, s: Scope): { binding: TypeBinding; written: Type } {
    const { ids, scope } = this.typeParams(tb.tyvars);
    const body = this.elabTy(tb.ty, { ...s, tyvars: scope });
    // The alias makes SML/NJ-style printing possible (`int pair` rather than `int * int`).
    const aliased = {
      ...body,
      alias: { name: tb.name.name, path: s.path, args: ids.map((id) => this.solver.varType(id)) },
    } as Type;
    return {
      binding: {
        params: ids,
        body: body.tag === 'var' || body.tag === 'rigid' ? body : aliased,
        tycon: null,
        constructors: [],
        origin: tb.id,
      },
      written: body,
    };
  }

  private elabTypeDec(d: TypeDec, s: Scope): DecResult {
    const types: [string, TypeBinding][] = [];
    const things: DeclaredThing[] = [];
    forEachRepeat(
      d.bindings.map((tb) => tb.name),
      (n) =>
        this.error(
          'DUPLICATE_BINDING',
          n.span,
          `the type ${n.name} is declared twice in this declaration`,
          'Types declared together with `and` must all have different names.',
          `duplicate type definition: ${n.name}`,
        ),
    );
    for (const tb of d.bindings) {
      const { binding: b, written } = this.abbreviation(tb, s);
      types.push([tb.name.name, b]);
      const printed = `type ${paramsHeader(b.params.length)}${tb.name.name} = ${this.printWithParams(written, b.params)}`;
      things.push({ name: tb.name.name, kind: 'type', printed, node: tb.id, span: tb.name.span });
      const pseudo: TyCon = {
        name: tb.name.name,
        stamp: -1,
        arity: b.params.length,
        path: s.path,
        equality: 'never',
      };
      this.trace.emit({
        fact: {
          kind: 'equal',
          left: con(
            pseudo,
            b.params.map((id) => this.solver.varType(id)),
          ),
          right: written,
        },
        rule: 'type-abbreviation',
        focus: [tb.id],
        note: `${tb.name.name} is another name for this type`,
        // The name being declared, as written (no later name for it applies).
        declares: true,
      });
    }
    return { delta: { values: [], types, structures: [] }, values: [], things };
  }

  private printWithParams(t: Type, params: readonly TyVarId[]): string {
    const namer = new TypeNamer();
    params.forEach((id) => namer.name(id, this.solver.varType(id).eq));
    return printType(t, { namer });
  }

  private elabDatatypeDec(d: DatatypeDec, s: Scope): DecResult {
    this.checkDatatypeNames(d);
    // 1. A type constructor for each datatype (equality is settled below).
    const tycons = d.bindings.map((db) => {
      const tc = {
        name: db.name.name,
        stamp: this.freshStamp(),
        arity: db.tyvars.length,
        path: s.path,
        equality: 'ifArgs' as TyCon['equality'],
      };
      return { db, tc, params: this.typeParams(db.tyvars) };
    });
    const types: [string, TypeBinding][] = tycons.map(({ db, tc, params }) => [
      db.name.name,
      {
        params: params.ids,
        body: con(
          tc,
          params.ids.map((id) => this.solver.varType(id)),
        ),
        tycon: tc,
        constructors: [...db.constructors.map((c) => c.name.name)].sort(),
        origin: db.id,
      },
    ]);
    let env = extendEnv(s.env, { values: [], types, structures: [] });
    // 2. withtype abbreviations may mention the new datatypes and, as in
    //    SML/NJ, the abbreviations before them.
    const withTypes: [string, TypeBinding][] = [];
    const written = new Map<string, Type>();
    for (const tb of d.withtype) {
      const a = this.abbreviation(tb, { ...s, env });
      withTypes.push([tb.name.name, a.binding]);
      written.set(tb.name.name, a.written);
      env = extendEnv(env, { values: [], types: [[tb.name.name, a.binding]], structures: [] });
    }
    // 3. Constructors.
    const values: [string, ValueBinding][] = [];
    const conTypes: { tc: TyCon; args: Type[] }[] = [];
    const lines: { cb: ConBind; scheme: Scheme }[] = [];
    for (const { db, tc, params } of tycons) {
      const result = con(
        tc,
        params.ids.map((id) => this.solver.varType(id)),
      );
      const siblings = [...db.constructors.map((c) => c.name.name)].sort();
      const argTypes: Type[] = [];
      const own: [string, ValueBinding][] = [];
      this.datatypeConstructors.set(tc.stamp, own);
      for (const cb of db.constructors) {
        const arg = cb.arg ? this.elabTy(cb.arg, { ...s, env, tyvars: params.scope }) : null;
        if (arg) argTypes.push(arg);
        const scheme: Scheme = { quantified: params.ids, body: arg ? arrow(arg, result) : result };
        const binding: ValueBinding = { scheme, status: 'con', origin: cb.id, siblings };
        values.push([cb.name.name, binding]);
        own.push([cb.name.name, binding]);
        lines.push({ cb, scheme });
        this.nodeSchemes.set(cb.id, scheme);
        this.originInfo.set(cb.id, `datatype ${db.name.name}, line ${this.lineOf(db)}`);
      }
      conTypes.push({ tc: tc as TyCon, args: argTypes });
    }
    // 4. Equality: a datatype admits equality if all its constructor arguments do
    //    (assuming the parameters do), computed as a fixpoint over the group.
    const admits = new Map<number, boolean>(conTypes.map((c) => [c.tc.stamp, true]));
    for (let changed = true; changed;) {
      changed = false;
      for (const c of conTypes) {
        if (!admits.get(c.tc.stamp)) continue;
        if (!c.args.every((a) => admitsEqualityAssuming(a, admits))) {
          admits.set(c.tc.stamp, false);
          changed = true;
        }
      }
    }
    for (const { tc } of tycons) {
      (tc as { equality: TyCon['equality'] }).equality = admits.get(tc.stamp)
        ? tc.arity === 0
          ? 'always'
          : 'ifArgs'
        : 'never';
    }
    // 5. Trace: one line per constructor.
    for (const { cb, scheme } of lines) {
      this.trace.emit({
        fact: { kind: 'has-scheme', subject: { node: cb.id, text: cb.name.name }, scheme },
        rule: 'datatype',
        focus: [cb.id],
        note: cb.arg
          ? `constructor ${cb.name.name} takes an argument`
          : `constant constructor ${cb.name.name}`,
      });
    }
    const things: DeclaredThing[] = tycons.map(({ db, params }) => ({
      name: db.name.name,
      kind: 'datatype' as const,
      printed: this.printDatatype(db, params.ids, values),
      node: db.id,
      span: db.name.span,
    }));
    for (const [name, b] of withTypes) {
      const tb = d.withtype.find((t) => t.name.name === name) as TypBind;
      things.push({
        name,
        kind: 'type',
        printed: `type ${paramsHeader(b.params.length)}${name} = ${this.printWithParams(written.get(name) ?? b.body, b.params)}`,
        node: tb.id,
        span: tb.name.span,
      });
    }
    return {
      delta: { values, types: [...types, ...withTypes], structures: [] },
      values: [],
      things,
    };
  }

  /**
   * The names a datatype declaration (or abstype) introduces, checked as
   * SML/NJ checks them, in its order: type names (with the withtype
   * abbreviations), constructors repeated within one datatype, constructors
   * shared by two datatypes, and constructor names SML reserves.
   */
  private checkDatatypeNames(d: Pick<DatatypeDec, 'bindings' | 'withtype'>): void {
    forEachRepeat([...d.bindings.map((db) => db.name), ...d.withtype.map((tb) => tb.name)], (n) =>
      this.error(
        'DUPLICATE_BINDING',
        n.span,
        `the type ${n.name} is declared twice in this declaration`,
        'Types declared together with `and` or `withtype` must all have different names.',
        `duplicate type names in type declaration: ${n.name}`,
      ),
    );
    for (const db of d.bindings) {
      const repeats: ConBind[] = [];
      forEachRepeat(
        db.constructors.map((cb) => ({ name: cb.name.name, cb })),
        (r) => repeats.push(r.cb),
      );
      const first = repeats[0];
      if (first === undefined) continue;
      // SML/NJ lists each repeated name once: sorted, then reversed ("B,A").
      const names = [...new Set(repeats.map((cb) => cb.name.name))].sort().reverse();
      this.error(
        'DUPLICATE_BINDING',
        first.name.span,
        `the constructor ${first.name.name} is declared twice in datatype ${db.name.name}`,
        'Each constructor of a datatype needs a different name.',
        `datatype ${db.name.name} has duplicate constructor name(s): ${names.join(',')}`,
      );
    }
    // Each datatype's constructors, once each.
    const own = d.bindings.flatMap((db) =>
      db.constructors.filter(
        (cb, i) => db.constructors.findIndex((x) => x.name.name === cb.name.name) === i,
      ),
    );
    forEachRepeat(
      own.map((cb) => cb.name),
      (n) =>
        this.error(
          'DUPLICATE_BINDING',
          n.span,
          `the constructor ${n.name} belongs to two datatypes of this declaration`,
          'Datatypes declared together with `and` must all have different constructor names.',
          `duplicate datacon names in datatype declaration: ${n.name}`,
        ),
    );
    for (const db of d.bindings)
      for (const cb of db.constructors)
        if (FORBIDDEN_CONSTRUCTORS.has(cb.name.name))
          this.error(
            'OTHER',
            cb.name.span,
            `${cb.name.name} cannot be the name of a new constructor`,
            forbiddenDetail(cb.name.name, `datatype ${db.name.name}`),
            `datatype "${db.name.name}" has forbidden constructor name: "${cb.name.name}"`,
          );
  }

  /**
   * "datatype 'a tree = Empty | Node of 'a tree * 'a * 'a tree", constructors
   * sorted and abbreviations expanded, as SML/NJ prints them.
   */
  private printDatatype(
    db: DatBind,
    params: readonly TyVarId[],
    values: readonly [string, ValueBinding][],
  ): string {
    const names = new Set(db.constructors.map((c) => c.name.name));
    const cons = values
      .filter(([n, b]) => names.has(n) && db.constructors.some((c) => c.id === b.origin))
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([n, b]) => {
        const body = b.scheme.body;
        return body.tag === 'arrow'
          ? `${n} of ${this.printWithParams(expandAliases(body.from), params)}`
          : n;
      });
    return `datatype ${paramsHeader(params.length)}${db.name.name} = ${cons.join(' | ')}`;
  }

  private elabDatatypeRepl(d: DatatypeReplDec, s: Scope): DecResult {
    const name = longName(d.from);
    const r = lookupType(s.env, d.from);
    if (!r.ok) {
      if (r.failedAt !== null) this.unboundStructure(r.failedAt, d.from);
      else
        this.error(
          'UNBOUND_TYPE',
          d.from.span,
          `the type ${name} is not defined`,
          'datatype t = datatype T needs T to be a datatype declared earlier.',
          `unbound type constructor: ${name}`,
        );
      return emptyResult;
    }
    const b = r.value;
    const values = this.constructorsOf(b, d.from.qualifiers, s.env);
    if (values === null) {
      this.error(
        'OTHER',
        d.span,
        `${name} is not a datatype, so datatype ... = datatype ${name} cannot copy it`,
        `datatype t = datatype T gives the datatype T a second name, with the same constructors. ${name} has no constructors: it is a built-in type or an abbreviation. Possible fix: \`type ${d.name.name} = ${name}\`.`,
        'rhs of datatype replication not a datatype',
      );
      return emptyResult;
    }
    const names = values.map(([c]) => c).sort();
    const cons = [...values]
      .sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))
      .map(([c, v]) => {
        const body = v.scheme.body;
        if (body.tag !== 'arrow') return c;
        const params = body.to.tag === 'con' ? body.to.args : [];
        const ids = params.flatMap((p) => (p.tag === 'var' ? [p.id] : []));
        return `${c} of ${this.printWithParams(expandAliases(body.from), ids)}`;
      });
    return {
      delta: { values, types: [[d.name.name, { ...b, constructors: names }]], structures: [] },
      values: [],
      things: [
        {
          name: d.name.name,
          kind: 'datatype',
          printed: `datatype ${paramsHeader(b.params.length)}${d.name.name} = ${cons.join(' | ')}`,
          node: d.id,
          span: d.name.span,
        },
      ],
    };
  }

  /**
   * The constructors of a datatype as it was declared: their names may have
   * been taken by a later datatype since. Null if it is not a datatype.
   */
  private constructorsOf(
    b: TypeBinding,
    qualifiers: readonly string[],
    env: Env,
  ): [string, ValueBinding][] | null {
    const tc = b.tycon;
    if (tc === null) return null;
    const declared = this.datatypeConstructors.get(tc.stamp);
    if (declared) return declared;
    if (b.constructors.length === 0) return null;
    // A Basis datatype, or one a structure made: find each constructor where
    // the type was found, or failing that in the Basis.
    const ofType = (v: ValueBinding | undefined): v is ValueBinding => {
      if (v?.status !== 'con') return false;
      const body = v.scheme.body;
      const result = body.tag === 'arrow' ? body.to : body;
      return result.tag === 'con' && result.con.stamp === tc.stamp;
    };
    const out: [string, ValueBinding][] = [];
    for (const c of b.constructors)
      for (const e of [env, initialEnv()]) {
        const where = lookupStructurePath(e, qualifiers);
        const v = where.ok ? where.value.values.get(c) : undefined;
        if (ofType(v)) {
          out.push([c, v]);
          break;
        }
      }
    return out;
  }

  private elabExceptionDec(d: ExceptionDec, s: Scope): DecResult {
    const values: [string, ValueBinding][] = [];
    const things: DeclaredThing[] = [];
    forEachRepeat(
      d.bindings.map((eb) => eb.name),
      (n) =>
        this.error(
          'DUPLICATE_BINDING',
          n.span,
          `the exception ${n.name} is declared twice in this declaration`,
          'Exceptions declared together with `and` must all have different names.',
          `duplicate exception declaration: ${n.name}`,
        ),
    );
    for (const eb of d.bindings)
      if (FORBIDDEN_CONSTRUCTORS.has(eb.name.name))
        this.error(
          'OTHER',
          eb.name.span,
          `${eb.name.name} cannot be the name of an exception`,
          forbiddenDetail(eb.name.name, 'an exception'),
          `exception name "${eb.name.name}" is forbidden`,
        );
    for (const eb of d.bindings) {
      if (eb.kind === 'ExNew') {
        const arg = eb.arg ? this.exceptionArg(eb.name.name, eb.arg, d, s) : null;
        const scheme = monoScheme(arg ? arrow(arg, exnType) : exnType);
        values.push([eb.name.name, { scheme, status: 'exn', origin: eb.id, siblings: null }]);
        this.nodeSchemes.set(eb.id, scheme);
        this.originInfo.set(eb.id, `exception ${eb.name.name}, line ${this.lineOf(eb)}`);
        things.push({
          name: eb.name.name,
          kind: 'exn',
          printed: arg
            ? `exception ${eb.name.name} of ${printType(arg)}`
            : `exception ${eb.name.name}`,
          node: eb.id,
          span: eb.name.span,
        });
        this.trace.emit({
          fact: { kind: 'has-scheme', subject: { node: eb.id, text: eb.name.name }, scheme },
          rule: 'exception',
          focus: [eb.id],
          note: arg ? `exception ${eb.name.name} carries a value` : `exception ${eb.name.name}`,
        });
      } else {
        const r = lookupValue(s.env, eb.target);
        if (!r.ok || r.value.status !== 'exn') {
          // SML/NJ reports an unknown name, then (taking it for a variable)
          // that it is not an exception.
          if (!r.ok && r.failedAt !== null) this.unboundStructure(r.failedAt, eb.target);
          else if (!r.ok) this.unboundValue(eb.target);
          const con = r.ok && r.value.status === 'con';
          const name = longName(eb.target);
          this.error(
            'UNBOUND_CONSTRUCTOR',
            eb.target.span,
            `${name} is not an exception`,
            `exception ${eb.name.name} = ${name} gives an existing exception a second name, but ${name} is ${con ? 'a datatype constructor' : r.ok ? 'a value' : 'not defined'}.`,
            `found ${con ? 'data constructor' : 'variable'} instead of exception`,
          );
          continue;
        }
        values.push([eb.name.name, r.value]);
        things.push({
          name: eb.name.name,
          kind: 'exn',
          printed: `exception ${eb.name.name} = ${longName(eb.target)}`,
          node: eb.id,
          span: eb.name.span,
        });
        this.nodeSchemes.set(eb.id, r.value.scheme);
        this.trace.emit({
          fact: {
            kind: 'has-scheme',
            subject: { node: eb.id, text: eb.name.name },
            scheme: r.value.scheme,
          },
          rule: 'exception',
          focus: [eb.id],
          note: `${eb.name.name} is another name for ${longName(eb.target)}`,
        });
      }
    }
    return { delta: { values, types: [], structures: [] }, values: [], things };
  }

  /**
   * Outside a match, an exception payload must be fixed or use explicitly
   * scoped variables. Otherwise SML/NJ reports one top-level exception type
   * error and the exception carries the error type.
   */
  private exceptionArg(name: string, ty: TyExp, d: ExceptionDec, s: Scope): Type {
    const free = tyvarsOfTy(ty);
    const explicitlyScoped = free.every((name) => {
      const t = s.tyvars.get(name);
      return t?.tag === 'rigid' && s.explicitTyvars?.has(t.id);
    });
    if (s.inMatch || explicitlyScoped) return this.elabTy(ty, s);
    this.error(
      'UNBOUND_TYPE',
      d.span,
      `the exception ${name} cannot carry a value of type ${free.join(', ')} here`,
      `An exception declared outside every function must have a fixed type, such as int or string list. ` +
        `Write a specific type, or declare the exception inside the function that raises it, where ${free[0]} can stand for a type of that function.`,
      'type variable in top level exception type',
    );
    return this.errorType(s.level);
  }

  // -------------------------------------------------------------------------
  // Top level
  // -------------------------------------------------------------------------

  /** Start the derivation of a top-level declaration. */
  beginTopDec(td: TopDec, title: string): void {
    this.trace.start(td.id, title);
    this.decFailed = false;
    this.unknownWrittenType = false;
    this.decErrorSpans = [];
    this.pending = [];
    this.pendingLiterals = [];
    this.dummies.clear();
    this.binderLines = new Map();
    this.varLines = new Map();
    this.lineValue = new Map();
    this.lostPatVars = new Map();
  }

  /**
   * Finish a top-level declaration: resolve overloading (SML/NJ defaults
   * unresolved +, <, ... to int), apply the value restriction (dummy types),
   * write the closing lines and record what the REPL would print.
   */
  endTopDec(
    td: TopDec,
    r: DecResult,
    opts: {
      /** Checks that need the final types (match checking); they may still fail the declaration. */
      readonly afterFinalize?: () => void;
      /** The environment after the declaration, for SML/NJ's names of types (`color` after `open Color`). */
      readonly printEnv?: Env;
    } = {},
  ): void {
    const finals = this.finalizeValues(r.values);
    opts.afterFinalize?.();
    // A value whose type has the error type in it comes from a name whose
    // declaration failed earlier in the phrase: SML/NJ binds nothing of a
    // phrase with an error, so it is not bound either (silently: the error
    // was reported where it was made).
    const dependent =
      !this.decFailed &&
      finals.some(({ scheme }) =>
        this.solver.freeVars(scheme.body).vars.some((x) => this.solver.isError(x.id)),
      );
    if (dependent) this.decFailed = true;
    if (!this.decFailed) {
      const values: TopBinding[] = [];
      for (const { v, scheme: resolved } of finals) {
        this.nodeSchemes.set(v.node, resolved);
        this.emitScheme(v.node, v.name, resolved, v.startLine, v.startType, 'top', v.generalized);
        if (v.binding.status === 'var')
          values.push({
            name: v.name,
            kind: 'val',
            scheme: resolved,
            printed: opts.printEnv
              ? printTypeIn(opts.printEnv, resolved.body)
              : printType(resolved.body),
            dec: td.id,
            span: v.span,
          });
      }
      const things = r.things.map((t): TopBinding => ({
        name: t.name,
        kind: t.kind,
        scheme: null,
        printed: t.printed,
        dec: td.id,
        span: t.span,
      }));
      this.topBindings.push(...inSourceOrder(values, things));
    } else {
      for (const v of r.values) this.failedNames.set(v.name, { line: this.lineOf(td), dependent });
    }
    const env = opts.printEnv;
    this.trace.finish(env ? (t) => displayType(env, t) : undefined);
  }

  /**
   * The end of a declaration: default unresolved overloading (+, <, ... to
   * int), give values the value restriction kept monomorphic SML/NJ's dummy
   * types, and report flexible records whose fields never became known.
   * Returns each value's final, resolved scheme.
   */
  private finalizeValues(values: readonly BoundValue[]): { v: BoundValue; scheme: Scheme }[] {
    this.defaultOverloads();
    return values.map((v) => {
      let scheme: Scheme = {
        quantified: v.binding.scheme.quantified,
        body: this.resolve(v.binding.scheme.body),
      };
      scheme = this.applyValueRestriction(v, scheme);
      const { rows } = this.solver.freeVars(scheme.body);
      if (rows.some((row) => !this.solver.isBound(row))) this.unresolvedFlex(v.node);
      return { v, scheme: { quantified: scheme.quantified, body: this.resolve(scheme.body) } };
    });
  }

  private defaultOverloads(): void {
    for (const p of this.pending) {
      const v = this.solver.prune(p.v);
      if (this.isErrorType(v)) continue;
      if (isTypeConstant(v)) this.checkOverloadAt(p, v);
      if (v.tag !== 'var' || v.overload === null || this.solver.isError(v.id)) continue;
      const t = con(this.solver.defaultOf(v));
      const cid = this.addConstraint((id) =>
        this.equalConstraint(id, t, v, 'overload-default', p.node, this.spanOf(p.node)),
      );
      const res = this.solver.bindDirect(v, t, cid);
      if (!res.ok) continue;
      this.noteTraceLine(cid, null);
      for (const b of res.bindings) {
        const line = this.trace.emit({
          fact: { kind: 'equal', left: this.solver.varType(b.var), right: t },
          rule: 'overload-default',
          from: [p.line, ...this.linesSince(p.v, p.line)],
          focus: [p.node],
          note: (show) =>
            `${show(v)} defaults to ${printType(t)}, since nothing requires another type`,
          bindings: [b],
          constraint: cid,
        });
        if (line !== null) {
          this.varLines.set(b.var, line);
          this.noteTraceLine(cid, line);
        }
      }
    }
    this.pending = [];
    const literals = this.pendingLiterals;
    this.pendingLiterals = [];
    for (const l of literals) {
      const v = this.solver.prune(l.type);
      if (
        v.tag === 'var' &&
        this.solver.literalKind(v.id) !== undefined &&
        !this.solver.isError(v.id)
      )
        this.defaultLiteral(v, l);
      this.checkLiteral(l.value, { id: l.node, span: l.span }, l.type);
    }
  }

  /** An int or word literal whose type nothing fixed gets SML/NJ's default, int (word). */
  private defaultLiteral(v: VarType, l: { value: SCon; node: NodeId; span: Span }): void {
    let from: (number | null)[] = [this.varLines.get(v.id) ?? null];
    for (let i = this.trace.count; i > 0; i--) {
      const fact = this.trace.line(i)?.fact;
      if (fact?.kind === 'has-type' && fact.subject.node === l.node) {
        from = [i, ...this.linesSince(fact.type, i)];
        break;
      }
    }
    const t = con(this.solver.defaultOf(v));
    const cid = this.addConstraint((id) =>
      this.equalConstraint(id, t, v, 'overload-default', l.node, l.span),
    );
    const res = this.solver.bindDirect(v, t, cid);
    if (!res.ok) return;
    for (const b of res.bindings) {
      const line = this.trace.emit({
        fact: { kind: 'equal', left: this.solver.varType(b.var), right: t },
        rule: 'overload-default',
        from,
        focus: [l.node],
        note: (show) =>
          `${show(v)} defaults to ${printType(t)}, since nothing requires another ${l.value.type === 'word' ? 'word' : 'integer'} type`,
        bindings: [b],
        constraint: cid,
      });
      if (line !== null) {
        this.varLines.set(b.var, line);
        this.noteTraceLine(cid, line);
      }
    }
  }

  /**
   * Is a literal within the range of its type? A real is checked at once; an
   * int or word literal against its type when that is known (SML/NJ checks
   * it after resolving overloading, at the end of the declaration).
   */
  private checkLiteral(value: SCon, at: { id: NodeId; span: Span }, type: Type): void {
    const span = at.span;
    const real = realProblem(value);
    if (real) return this.literalProblem(real, span);
    const t = this.solver.prune(type);
    if (t.tag === 'var') this.pendingLiterals.push({ value, node: at.id, span, type });
    else if (t.tag === 'con') {
      const p = integerProblem(value, t.con);
      if (p) this.literalProblem(p, span);
    }
  }

  private literalProblem(p: LiteralProblem, span: Span): void {
    this.error('LEX_BAD_NUMBER', span, p.message, p.detail, p.smlnj, p.severity);
  }

  /**
   * An overloaded operator used at a type constant: SML/NJ checks at the end
   * of the declaration that the operator is defined there (`div` at string is
   * not). A use inside the region of an error already reported is that
   * error's consequence, and is not reported again.
   */
  private checkOverloadAt(p: PendingOverload, t: Type): void {
    const cls = p.v.overload;
    if (cls === null) return;
    const members = overloadMembers(cls, p.v.eq);
    if (t.tag === 'con' && members.some((c) => c.stamp === t.con.stamp)) return;
    const span = this.spanOf(p.node);
    this.decFailed = true;
    if (this.decErrorSpans.some((e) => e.start <= span.start && span.start < e.end)) return;
    this.decErrorSpans.push(span);
    const clashIndex =
      this.clashes.push({
        kind: 'not-in-overload-class',
        constraint: p.constraint,
        type: t,
        cls,
      }) - 1;
    const line = this.trace.emitClash(
      {
        fact: { kind: 'clash', left: p.v, right: t, diagnostic: -1 },
        rule: 'unify',
        from: [p.line, this.bindingLine(p.v)],
        focus: [p.node],
        note: (show) =>
          overloadNotDefinedNote(
            p.op,
            // The types a student meets: int, word, real, char, string.
            members.filter((c) => c.path.length === 0).map((c) => c.name),
            t,
            show,
          ),
        constraint: p.constraint,
      },
      clashIndex,
    );
    this.noteTraceLine(p.constraint, line);
  }

  /** The line that gave this variable its type, following variables bound to variables. */
  private bindingLine(v: VarType): number | null {
    let line: number | null = null;
    let id = v.id;
    for (;;) {
      line = this.varLines.get(id) ?? line;
      const next = this.solver.boundTo(id);
      if (next?.tag !== 'var') return line;
      id = next.id;
    }
  }

  /**
   * The type variables a top-level value is left with become SML/NJ's dummy
   * types (?.X1, ?.X2, ... numbered for each value): those of a value the
   * value restriction kept monomorphic, and those of a value whose type comes
   * from one (`local val r = ref [] in val x = r end`).
   */
  private applyValueRestriction(v: BoundValue, scheme: Scheme): Scheme {
    const { vars } = this.solver.freeVars(scheme.body);
    let n = 0;
    for (const x of vars) {
      if (scheme.quantified.includes(x.id) || this.solver.isError(x.id)) continue;
      const t = con(this.dummyTycon(++n));
      this.dummies.add(t.con.stamp);
      const cid = this.addConstraint((id) =>
        this.equalConstraint(id, t, x, 'val-binding', v.node, v.span),
      );
      const res = this.solver.bindDummy(x, t, cid);
      for (const b of res.ok ? res.bindings : []) {
        const line = this.trace.emit({
          fact: { kind: 'equal', left: x, right: t },
          rule: 'value-restriction',
          from: [v.startLine, ...this.linesSince(v.startType, v.startLine)],
          focus: [v.node],
          note: v.generalized
            ? `part of ${v.name}'s type comes from code that is computed, so it cannot be polymorphic; SML/NJ uses a placeholder type`
            : `${v.name} is computed, not written as a value, so its type cannot be polymorphic; SML/NJ uses a placeholder type`,
          bindings: [b],
          constraint: cid,
        });
        if (line !== null) {
          this.varLines.set(b.var, line);
          this.noteTraceLine(cid, line);
        }
      }
    }
    return { quantified: scheme.quantified, body: this.resolve(scheme.body) };
  }

  /**
   * A dummy type named ?.Xn. Like SML/NJ's, it never admits equality, and
   * every ?.Xn is the same type as every other ?.Xn of the program
   * (Solver.registerDummy); the stamp is new, so the declaration that made
   * it can be told apart.
   */
  private dummyTycon(n: number): TyCon {
    const stamp = this.freshStamp();
    this.solver.registerDummy(stamp, n);
    return { name: `X${n}`, stamp, arity: 0, path: ['?'], equality: 'never' };
  }

  /** Title of a top-level declaration's derivation: "fun halved", "val n", "datatype 'a tree". */
  titleOf(td: TopDec): string {
    const d = td.dec;
    if (td.topExp) return 'val it';
    const short = (x: string) => displayText(x, BASE_TITLE_MAX);
    switch (d.kind) {
      case 'FunDec':
        return `fun ${d.bindings.map((b) => b.name.name).join(' and ')}`;
      case 'ValDec':
        return `val ${d.bindings.map((b) => short(this.file.slice(b.pat.span))).join(' and ')}`;
      case 'DatatypeDec':
        return `datatype ${d.bindings.map((b) => `${paramsText(b.tyvars.map((t) => t.name))}${b.name.name}`).join(' and ')}`;
      case 'TypeDec':
        return `type ${d.bindings.map((b) => `${paramsText(b.tyvars.map((t) => t.name))}${b.name.name}`).join(' and ')}`;
      case 'ExceptionDec':
        return `exception ${d.bindings.map((b) => b.name.name).join(' and ')}`;
      case 'StructureDec':
        return `structure ${d.bindings.map((b) => b.name.name).join(' and ')}`;
      case 'SignatureDec':
        return `signature ${d.bindings.map((b) => b.name.name).join(' and ')}`;
      case 'FunctorDec':
        return `functor ${d.bindings.map((b) => b.name.name).join(' and ')}`;
      default:
        return short(this.file.slice(d.span));
    }
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Trace lines in order ("from (2), (4) and (5)"). */
function byLine(lines: readonly (number | null)[]): (number | null)[] {
  return [...lines].sort((x, y) => (x ?? 0) - (y ?? 0));
}

/** The latest of some trace lines (null if none). */
function latest(lines: readonly (number | null)[]): number | null {
  let out: number | null = null;
  for (const l of lines) if (l !== null && (out === null || l > out)) out = l;
  return out;
}

const CORE_DECS = new Set([
  'ValDec',
  'FunDec',
  'TypeDec',
  'DatatypeDec',
  'DatatypeReplDec',
  'AbstypeDec',
  'ExceptionDec',
  'LocalDec',
  'OpenDec',
  'FixityDec',
]);

/** A read-only view of node types that resolves each one when it is read. */
class ResolvedTypes implements ReadonlyMap<NodeId, Type> {
  constructor(
    private readonly raw: ReadonlyMap<NodeId, Type>,
    private readonly resolve: (t: Type) => Type,
  ) {}
  get size(): number {
    return this.raw.size;
  }
  get(id: NodeId): Type | undefined {
    const t = this.raw.get(id);
    return t === undefined ? undefined : this.resolve(t);
  }
  has(id: NodeId): boolean {
    return this.raw.has(id);
  }
  *entries(): MapIterator<[NodeId, Type]> {
    for (const [id, t] of this.raw) yield [id, this.resolve(t)];
  }
  keys(): MapIterator<NodeId> {
    return this.raw.keys();
  }
  *values(): MapIterator<Type> {
    for (const t of this.raw.values()) yield this.resolve(t);
  }
  forEach(fn: (value: Type, key: NodeId, map: ReadonlyMap<NodeId, Type>) => void): void {
    for (const [id, t] of this.entries()) fn(t, id, this);
  }
  [Symbol.iterator](): MapIterator<[NodeId, Type]> {
    return this.entries();
  }
}

/**
 * Expressions where SML/NJ reports a type error as one message about the
 * whole construct ("operator and operand do not agree", "types of if
 * branches do not agree", ...).
 */
const ERROR_SITES: ReadonlySet<string> = new Set([
  'AppExp',
  // A list literal is nested :: applications to SML/NJ: one error for the list.
  'ListExp',
  'InfixAppExp',
  'AnnotExp',
  'IfExp',
  'CaseExp',
  'FnExp',
  'HandleExp',
  'RaiseExp',
  'AndalsoExp',
  'OrelseExp',
  'WhileExp',
]);

/**
 * Whether position `p` in a type comes before position `q` in SML/NJ's order
 * of unification (left to right; a function's domain before its range), with
 * neither inside the other. Positions are paths like ['tuple.2', 'arrow.from'].
 */
function precedes(p: readonly string[], q: readonly string[]): boolean {
  for (let i = 0; i < Math.min(p.length, q.length); i++) {
    if (p[i] === q[i]) continue;
    const a = (p[i] as string).slice((p[i] as string).indexOf('.') + 1);
    const b = (q[i] as string).slice((q[i] as string).indexOf('.') + 1);
    if (/^[0-9]+$/.test(a) && /^[0-9]+$/.test(b)) return Number(a) < Number(b);
    if (a === 'from' || b === 'from') return a === 'from';
    return a < b;
  }
  return false;
}

/** A variable or a constant: typing it fixes nothing else. */
function isLeafExp(x: Exp): boolean {
  return x.kind === 'VarExp' || x.kind === 'ConstExp';
}

/**
 * Whether the parts of a tuple must all be typed before any is compared with
 * what is expected, as SML/NJ does: when typing a later part could fix the
 * type of an earlier one (`x ^ f x`, `(id x, x ^ "s")`). Otherwise each part
 * is checked in turn, which gives the same types.
 */
function typeFirst(parts: readonly Exp[]): boolean {
  return parts.some(
    (x, i) => x.kind !== 'ConstExp' && parts.slice(i + 1).some((y) => !isLeafExp(y)),
  );
}

export function isCoreDec(d: AnyNode): d is Dec {
  if (!CORE_DECS.has(d.kind)) return false;
  // `local` with structure declarations inside is a module-level declaration.
  if (d.kind === 'LocalDec') return [...d.locals, ...d.body].every((x) => isCoreDec(x));
  return true;
}

/** "mod's first argument", but "the left operand of ^" for a symbolic operator. */
function operandRole(op: string, side: 'left' | 'right'): string {
  if (/^[A-Za-z]/.test(op)) return `${op}'s ${side === 'left' ? 'first' : 'second'} argument`;
  return `the ${side} operand of ${op}`;
}

export function longName(id: Pick<LongId, 'qualifiers' | 'name'>): string {
  return [...id.qualifiers, id.name].join('.');
}

/** A declaration's parameters as SML/NJ prints them: 'a, 'b, ... by position, whatever was written. */
function paramsHeader(n: number): string {
  return paramsText(Array.from({ length: n }, (_, i) => tyvarName(i, false)));
}

function paramsText(names: readonly string[]): string {
  if (names.length === 0) return '';
  if (names.length === 1) return `${names[0]} `;
  return `(${names.join(',')}) `;
}

/** "'a", "'a and 'b", "'a, 'b and 'c". */
function andList(xs: readonly string[]): string {
  if (xs.length <= 1) return xs.join('');
  return `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;
}

/**
 * Call `report` for each repeated occurrence of a name (every one after the
 * first), in order: SML/NJ reports each occurrence that has a later one.
 */
function forEachRepeat<T extends { readonly name: string }>(
  items: readonly T[],
  report: (item: T) => void,
): void {
  const seen = new Set<string>();
  for (const x of items) {
    if (seen.has(x.name)) report(x);
    seen.add(x.name);
  }
}

/**
 * Names a datatype or exception declaration may not take (Definition 2.9;
 * SML/NJ adds `it`).
 */
const FORBIDDEN_CONSTRUCTORS: ReadonlySet<string> = new Set([
  'true',
  'false',
  'nil',
  '::',
  'ref',
  'it',
]);

function forbiddenDetail(name: string, where: string): string {
  const builtIn =
    name === 'it'
      ? 'it is the name SML gives the value of an expression typed at the prompt'
      : `${name} is a constructor built into SML`;
  return (
    `${builtIn}, so ${where} cannot declare a constructor with that name ` +
    '(SML reserves true, false, nil, ::, ref and it). Choose another name.'
  );
}

function range(from: number, to: number): number[] {
  const out: number[] = [];
  for (let i = from; i <= to; i++) out.push(i);
  return out;
}

function findVar(t: Type, id: TyVarId): VarType | null {
  switch (t.tag) {
    case 'var':
      return t.id === id ? t : null;
    case 'rigid':
      return null;
    case 'con':
      for (const a of t.args) {
        const r = findVar(a, id);
        if (r) return r;
      }
      return null;
    case 'arrow':
      return findVar(t.from, id) ?? findVar(t.to, id);
    case 'record':
      for (const f of t.fields) {
        const r = findVar(f.type, id);
        if (r) return r;
      }
      return null;
  }
}

/** Apply a type binding (datatype or abbreviation) to arguments. */
export function applyTypeBinding(b: TypeBinding, args: readonly Type[]): Type {
  if (b.params.length === 0) return b.body;
  const sub = new Map(b.params.map((p, i) => [p, args[i] as Type]));
  return substVars(b.body, sub);
}

export function substVars(t: Type, sub: ReadonlyMap<TyVarId, Type>): Type {
  const go = (u: Type): Type => {
    switch (u.tag) {
      case 'var':
        return sub.get(u.id) ?? u;
      case 'rigid':
        return u;
      case 'con': {
        const out = u.args.length === 0 ? u : con(u.con, u.args.map(go));
        return u.alias
          ? ({ ...out, alias: { ...u.alias, args: u.alias.args.map(go) } } as Type)
          : out;
      }
      case 'arrow': {
        const out = arrow(go(u.from), go(u.to));
        return u.alias
          ? ({ ...out, alias: { ...u.alias, args: u.alias.args.map(go) } } as Type)
          : out;
      }
      case 'record': {
        const out = record(
          u.fields.map((f) => ({ label: f.label, type: go(f.type) })),
          u.rest,
        );
        return u.alias
          ? ({ ...out, alias: { ...u.alias, args: u.alias.args.map(go) } } as Type)
          : out;
      }
    }
  };
  return go(t);
}

function replaceRigids(t: Type, swap: ReadonlyMap<TyVarId, VarType>): Type {
  const go = (u: Type): Type => {
    switch (u.tag) {
      case 'var':
        return u;
      case 'rigid':
        return swap.get(u.id) ?? u;
      case 'con': {
        const out = u.args.length === 0 ? u : con(u.con, u.args.map(go));
        return u.alias
          ? ({ ...out, alias: { ...u.alias, args: u.alias.args.map(go) } } as Type)
          : out;
      }
      case 'arrow': {
        const out = arrow(go(u.from), go(u.to));
        return u.alias
          ? ({ ...out, alias: { ...u.alias, args: u.alias.args.map(go) } } as Type)
          : out;
      }
      case 'record': {
        const out = record(
          u.fields.map((f) => ({ label: f.label, type: go(f.type) })),
          u.rest,
        );
        return u.alias
          ? ({ ...out, alias: { ...u.alias, args: u.alias.args.map(go) } } as Type)
          : out;
      }
    }
  };
  return go(t);
}

/**
 * Values and other bindings (types, exceptions) of one declaration in the
 * order SML/NJ prints them, the order they are declared (`abstype t ... with
 * val y` prints t first). Each list keeps its own order (`val rec a = ... and
 * b = ...` prints b first).
 */
function inSourceOrder(values: readonly TopBinding[], things: readonly TopBinding[]): TopBinding[] {
  const out: TopBinding[] = [];
  let i = 0;
  let j = 0;
  while (i < values.length || j < things.length) {
    const v = values[i];
    const t = things[j];
    if (v && (!t || v.span.start < t.span.start)) {
      out.push(v);
      i++;
    } else if (t) {
      out.push(t);
      j++;
    }
  }
  return out;
}

/** A type with no abbreviations anywhere in it (display aliases removed at every level). */
function expandAliases(t: Type): Type {
  switch (t.tag) {
    case 'var':
    case 'rigid':
      return t;
    case 'con':
      return con(t.con, t.args.map(expandAliases));
    case 'arrow':
      return arrow(expandAliases(t.from), expandAliases(t.to));
    case 'record':
      return record(
        t.fields.map((f) => ({ label: f.label, type: expandAliases(f.type) })),
        t.rest,
      );
  }
}

/** Equality of a constructor argument type, given which datatypes of the group admit equality. */
function admitsEqualityAssuming(t: Type, group: ReadonlyMap<number, boolean>): boolean {
  switch (t.tag) {
    case 'var':
    case 'rigid':
      return true; // parameters are assumed to admit equality
    case 'arrow':
      return false;
    case 'record':
      return t.fields.every((f) => admitsEqualityAssuming(f.type, group));
    case 'con': {
      const g = group.get(t.con.stamp);
      if (g !== undefined) return g && t.args.every((a) => admitsEqualityAssuming(a, group));
      switch (t.con.equality) {
        case 'always':
        case 'ref':
          return true;
        case 'never':
          return false;
        case 'ifArgs':
          return t.args.every((a) => admitsEqualityAssuming(a, group));
      }
    }
  }
  return false;
}

/** The two sides a clash line shows. */
function clashSides(c: RawClash, expected: Type, actual: Type): [Type, Type] {
  switch (c.kind) {
    case 'mismatch':
      return [c.left, c.right];
    case 'circular':
      return [tvar(c.var), c.type];
    case 'rigid':
      return [expected, actual];
    case 'not-in-overload-class':
    case 'not-equality':
      return [expected, actual];
    default:
      return [expected, actual];
  }
}
