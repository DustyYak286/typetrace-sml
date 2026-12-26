/**
 * Recursive-descent parser for Standard ML '97 (core and modules), following
 * the grammar SML/NJ accepts.
 *
 * Nodes are built with placeholder ids; `index.ts` numbers them in pre-order
 * (fields in the order `contracts/ast.ts` declares them) once the tree is done,
 * so ids are dense even when the parser rewrites or drops nodes.
 *
 * Precedence of expressions, loosest first: `handle`, `orelse`, `andalso`,
 * `: ty`, infix operators (by fixity), application. `fn`, `case`, `if`,
 * `while` and `raise` extend as far right as possible and may appear only
 * where a whole expression may (SML/NJ rejects `1 + if ...` and `f fn x => x`).
 */
import type {
  AnyNode,
  ConBind,
  DatBind,
  Dec,
  ExBind,
  Exp,
  FunBind,
  FunClause,
  FunctorBind,
  FunctorDec,
  Ident,
  LongId,
  MatchRule,
  Pat,
  Program,
  SCon,
  SigExp,
  SignatureDec,
  Spec,
  StrBind,
  StrDec,
  StrExp,
  TopDec,
  TyExp,
  TypBind,
  TyVarExp,
  ValBind,
  VarPat,
} from '../contracts/ast.js';
import type { Diagnostic } from '../contracts/diagnostics.js';
import { SourceFile, type Span } from '../contracts/span.js';
import { chunkStarts } from './chunks.js';
import { FixityEnv, resolveInfix, type Fixity } from './fixity.js';
import type { Token, TokenKind } from './lexer.js';
import * as msg from './messages.js';

/** Placeholder id; replaced when the finished tree is numbered. */
const NO_ID = -1;

/** Deepest nesting of expressions, patterns or types before we give up (protects the stack). */
const MAX_DEPTH = 400;

/** A syntax error that aborts the current top-level declaration. */
export class SyntaxError extends Error {
  constructor(
    readonly diagnostic: Diagnostic,
    /** Resume after the offending token (a keyword used as a name is not a new declaration). */
    readonly skipToken = false,
  ) {
    super(diagnostic.message);
  }
}

/** Keywords that start a core declaration. */
const CORE_DEC_START = new Set<TokenKind>([
  'val',
  'fun',
  'type',
  'datatype',
  'abstype',
  'exception',
  'local',
  'open',
  'infix',
  'infixr',
  'nonfix',
]);

/** Keywords that start a top-level declaration (used for error recovery). */
const TOP_DEC_START = new Set<TokenKind>([...CORE_DEC_START, 'structure', 'signature', 'functor']);

/** Tokens after which a name is expected. */
const NAME_AFTER = new Set<TokenKind>([...TOP_DEC_START, 'and', 'rec', 'op', '|', 'of', 'as']);

/** Keyword expressions that extend as far right as possible. */
const OPEN_EXP_START = new Set<TokenKind>(['fn', 'case', 'if', 'while', 'raise']);

const SCON_KINDS = new Set<TokenKind>(['int', 'word', 'real', 'string', 'char']);

/** Tokens that cannot end a declaration: something must follow them. */
const NEEDS_MORE = new Set<TokenKind>([
  '=',
  '(',
  '[',
  '{',
  ',',
  '=>',
  '->',
  '|',
  ':',
  ':>',
  'of',
  'then',
  'else',
  'do',
  'if',
  'case',
  'raise',
  'fn',
  'while',
  'andalso',
  'orelse',
  'handle',
  'op',
  'as',
  'rec',
  'and',
]);

const OPENERS = new Set<TokenKind>(['(', '[', '{', 'let', 'local', 'struct', 'sig', 'abstype']);
const CLOSERS = new Set<TokenKind>([')', ']', '}', 'end']);

interface InfixOp {
  readonly tok: Token;
  readonly fixity: Fixity;
}

/** One item of a fun clause head: a pattern, or an identifier with infix status. */
type HeadItem = { readonly pat: Pat } | { readonly op: InfixOp };

export interface ParseOutput {
  readonly program: Program;
  readonly diagnostics: Diagnostic[];
}

export class Parser {
  private pos = 0;
  private depth = 0;
  private readonly diagnostics: Diagnostic[] = [];
  private readonly fixity = new FixityEnv();
  /** Spans of nodes written inside parentheses, including the parentheses. */
  private readonly outer = new WeakMap<object, Span>();
  private readonly file: SourceFile;
  /** Names of the functions whose clause bodies are being parsed (innermost last). */
  private readonly funNames: string[] = [];

  constructor(
    private readonly src: string,
    private readonly toks: readonly Token[],
    fileName: string,
    /** Start offsets of lexical errors. */
    private readonly lexErrorAt: readonly number[] = [],
  ) {
    this.file = new SourceFile(src, fileName);
    // A declaration keyword where SML/NJ starts a new chunk begins the next
    // declaration, unless it directly follows a keyword that wants a name
    // (`val fun = 3` on one line is a reserved word used as a name). So does
    // one that starts a line after `=`, where SML/NJ does not cut the chunk.
    const chunks = new Set(chunkStarts(src));
    toks.forEach((t, k) => {
      const prev = toks[k - 1];
      if (!prev || prev.kind === ';' || !TOP_DEC_START.has(t.kind)) return;
      if (
        (chunks.has(t.start) && (t.firstOnLine || !NAME_AFTER.has(prev.kind))) ||
        (t.firstOnLine && prev.kind === '=')
      )
        msg.noteNextDeclaration(t, prev);
    });
  }

  // =========================================================================
  // Programs and error recovery
  // =========================================================================

  parseProgram(): ParseOutput {
    const decs: TopDec[] = [];
    // SML/NJ takes an expression at top level only as a phrase of its own:
    // at the start, or after a `;` (not right after a declaration).
    let phraseStart = true;
    while (!this.at('EOF')) {
      if (this.eat(';')) {
        phraseStart = true;
        continue;
      }
      const startIdx = this.pos;
      try {
        const t = this.peek();
        const last = decs[decs.length - 1];
        if (!phraseStart && last && !TOP_DEC_START.has(t.kind) && this.startsExp(t))
          throw this.error(msg.expressionAfterDeclaration(t, last));
        decs.push(this.parseTopDec());
        phraseStart = false;
      } catch (e) {
        phraseStart = true;
        if (!(e instanceof SyntaxError)) throw e;
        this.depth = 0;
        const errIdx = this.pos;
        let diagnostic = e.diagnostic;
        const unclosed = this.unclosedBeforeNextDec(startIdx, errIdx);
        if (unclosed) {
          // A construct left open ran into the next declaration: say so, and resume there.
          diagnostic = unclosed.diagnostic;
          this.pos = unclosed.resume;
        } else {
          this.pos = this.recoveryPoint(startIdx, e.skipToken ? this.pos + 1 : this.pos);
        }
        // A lexical error in the same declaration usually caused this one; report only that.
        const from = (this.toks[startIdx] as Token).start;
        const to = (this.toks[Math.max(this.pos, errIdx)] as Token).start;
        if (!this.lexErrorAt.some((o) => o >= from && o <= to)) this.diagnostics.push(diagnostic);
      }
    }
    // From the first token to the end of the last one (comments and spaces around are outside).
    const first = this.toks[0] as Token;
    const last = this.toks[this.toks.length - 2];
    const span = last ? { start: first.start, end: last.end } : { start: 0, end: 0 };
    const program: Program = { kind: 'Program', id: NO_ID, span, decs };
    return { program, diagnostics: this.diagnostics };
  }

  /**
   * Where to resume after a syntax error in the top-level declaration that
   * started at `startIdx`. Prefers a `;` or declaration keyword outside any
   * brackets; a declaration keyword (or anything after a `;`) at the start of a
   * line, no more indented than the broken declaration, also counts. If the
   * error is at the end of the file, a construct was left open and swallowed
   * what followed, so look for that keyword from the start.
   */
  private recoveryPoint(startIdx: number, errIdx: number): number {
    const start = this.toks[startIdx] as Token;
    const errTok = this.toks[Math.min(errIdx, this.toks.length - 1)] as Token;
    const fromIdx = errTok.kind === 'EOF' ? startIdx + 1 : Math.max(errIdx, startIdx + 1);
    let depth = 0;
    for (let k = startIdx; k < this.toks.length; k++) {
      const t = this.toks[k] as Token;
      if (t.kind === 'EOF') return k;
      if (k >= fromIdx) {
        const prev = this.toks[k - 1];
        const decKeyword =
          TOP_DEC_START.has(t.kind) &&
          !(prev && (prev.kind === 'and' || prev.kind === 'where' || prev.kind === 'sharing'));
        if (depth <= 0 && t.kind === ';' && k >= errIdx) return k + 1;
        if (depth <= 0 && decKeyword && k >= errIdx && !(prev && this.needsMore(prev))) return k;
        const afterSemicolon = prev?.kind === ';';
        if ((decKeyword || afterSemicolon) && t.firstOnLine && t.column <= start.column) return k;
      }
      if (OPENERS.has(t.kind)) depth++;
      else if (CLOSERS.has(t.kind)) depth--;
    }
    return this.toks.length - 1;
  }

  /**
   * After a syntax error: did a bracket, let, local, struct or sig opened in
   * this declaration stay open across a line that starts a new declaration
   * (a declaration keyword, or anything right after a `;`, no more indented
   * than this declaration)? Student code rarely indents inner code that way, so
   * that line is almost certainly the next declaration, and the open construct
   * is the real mistake.
   */
  private unclosedBeforeNextDec(
    startIdx: number,
    errIdx: number,
  ): { diagnostic: Diagnostic; resume: number } | null {
    const start = this.toks[startIdx] as Token;
    const open: { tok: Token; sawIn: boolean }[] = [];
    const last = Math.min(errIdx, this.toks.length - 1);
    for (let k = startIdx; k <= last; k++) {
      const t = this.toks[k] as Token;
      const prev = this.toks[k - 1];
      const startsLine = t.firstOnLine && t.column <= start.column;
      const newDec =
        (TOP_DEC_START.has(t.kind) &&
          !(prev && (prev.kind === 'and' || prev.kind === 'where' || prev.kind === 'sharing'))) ||
        prev?.kind === ';';
      if (k > startIdx && k < errIdx && open.length > 0 && startsLine && newDec) {
        const inner = open[open.length - 1] as { tok: Token; sawIn: boolean };
        const o = inner.tok;
        const closer =
          o.kind === '('
            ? ')'
            : o.kind === '['
              ? ']'
              : o.kind === '{'
                ? '}'
                : o.kind === 'let' || o.kind === 'local'
                  ? inner.sawIn
                    ? 'end'
                    : 'in'
                  : 'end';
        return { diagnostic: msg.missingClose(closer, o, o.text, t, this.file), resume: k };
      }
      if (OPENERS.has(t.kind)) open.push({ tok: t, sawIn: false });
      else if (CLOSERS.has(t.kind)) open.pop();
      else if (t.kind === 'in') {
        const top = open[open.length - 1];
        if (top && (top.tok.kind === 'let' || top.tok.kind === 'local')) top.sawIn = true;
      }
    }
    return null;
  }

  /** Must something follow `t` in the same declaration? (`val x =` then `val` is not a new declaration.) */
  private needsMore(t: Token): boolean {
    return NEEDS_MORE.has(t.kind) || this.infixOf(t) !== null;
  }

  private parseTopDec(): TopDec {
    const t = this.peek();
    let dec: StrDec | SignatureDec | FunctorDec;
    if (t.kind === 'signature') dec = this.parseSignatureDec();
    else if (t.kind === 'functor') dec = this.parseFunctorDec();
    else if (t.kind === 'structure' || t.kind === 'local') dec = this.parseStrDec();
    else if (CORE_DEC_START.has(t.kind)) dec = this.parseDec();
    else return this.parseTopExp();
    return { kind: 'TopDec', id: NO_ID, span: dec.span, dec, topExp: false };
  }

  /** A bare expression `e;` at top level means `val it = e`. */
  private parseTopExp(): TopDec {
    const first = this.peek();
    if (first.kind === '|') throw this.error(msg.strayBar(this.toks, this.pos));
    if (CLOSERS.has(first.kind) || first.kind === 'in' || first.kind === 'and') {
      throw this.error(msg.unexpectedAtTop(first));
    }
    const exp = this.parseExp();
    const after = this.peek();
    if (after.kind !== ';' && after.kind !== 'EOF') {
      throw this.error(msg.afterTopExp(after, this.toks, this.pos));
    }
    const span = this.ext(exp);
    const at = { start: span.start, end: span.start };
    const it: Pat = {
      kind: 'VarPat',
      id: NO_ID,
      span: at,
      name: { kind: 'LongId', id: NO_ID, span: at, qualifiers: [], name: 'it' },
      opPrefixed: false,
    };
    const bind: ValBind = { kind: 'ValBind', id: NO_ID, span, rec: false, pat: it, exp };
    return {
      kind: 'TopDec',
      id: NO_ID,
      span,
      dec: { kind: 'ValDec', id: NO_ID, span, tyvars: [], bindings: [bind] },
      topExp: true,
    };
  }

  // =========================================================================
  // Core declarations
  // =========================================================================

  /** A sequence of core declarations, with optional `;` between them. */
  private parseDecs(): Dec[] {
    const decs: Dec[] = [];
    for (;;) {
      if (this.eat(';')) continue;
      const t = this.peek();
      if (!CORE_DEC_START.has(t.kind)) break;
      decs.push(this.parseDec());
    }
    return decs;
  }

  private parseDec(): Dec {
    const t = this.peek();
    switch (t.kind) {
      case 'val':
        return this.parseValDec();
      case 'fun':
        return this.parseFunDec();
      case 'type':
        return this.parseTypeDec();
      case 'datatype':
        return this.parseDatatypeDec();
      case 'abstype':
        return this.parseAbstypeDec();
      case 'exception':
        return this.parseExceptionDec();
      case 'local': {
        const start = this.next();
        const [locals, body] = this.fixity.local(
          () => {
            const d = this.parseDecs();
            this.expectClosing('in', start, 'local');
            return d;
          },
          () => this.parseDecs(),
        );
        const end = this.expectClosing('end', start, 'local');
        return { kind: 'LocalDec', id: NO_ID, span: this.span(start, end), locals, body };
      }
      case 'open': {
        const start = this.next();
        const structures: LongId[] = [];
        while (this.at('ID') && !this.peek().symbolic) structures.push(this.longId(this.next()));
        if (structures.length === 0)
          throw this.error(msg.expected('a structure name after open', this.peek()));
        const last = structures[structures.length - 1] as LongId;
        return {
          kind: 'OpenDec',
          id: NO_ID,
          span: { start: start.start, end: last.span.end },
          structures,
        };
      }
      case 'infix':
      case 'infixr':
      case 'nonfix':
        return this.parseFixityDec();
      default:
        throw this.error(msg.expected('a declaration', t));
    }
  }

  private parseTyVarSeq(): TyVarExp[] {
    if (this.at('TYVAR')) return [this.tyVar(this.next())];
    if (this.at('(') && this.peek(1).kind === 'TYVAR') {
      const open = this.next();
      const out: TyVarExp[] = [];
      do {
        const t = this.expect('TYVAR', 'a type variable');
        out.push(this.tyVar(t));
      } while (this.eat(','));
      this.expectClosing(')', open, '(');
      return out;
    }
    return [];
  }

  private parseValDec(): Dec {
    const start = this.next();
    const tyvars = this.parseTyVarSeq();
    if (this.at('TYVAR')) throw this.error(msg.tyvarsNeedParens(this.peek()));
    const rec = this.eat('rec') !== null;
    const bindings: ValBind[] = [];
    do {
      if (this.at('rec')) throw this.error(msg.andRec(this.peek()));
      const pat = this.parsePat();
      this.expectEquals('val');
      const exp = this.parseExp();
      bindings.push({
        kind: 'ValBind',
        id: NO_ID,
        span: this.join(pat, exp),
        rec,
        pat,
        exp,
      });
    } while (this.eat('and'));
    const last = bindings[bindings.length - 1] as ValBind;
    return {
      kind: 'ValDec',
      id: NO_ID,
      span: { start: start.start, end: last.span.end },
      tyvars,
      bindings,
    };
  }

  private parseFunDec(): Dec {
    const start = this.next();
    const tyvars = this.parseTyVarSeq();
    if (this.at('TYVAR')) throw this.error(msg.tyvarsNeedParens(this.peek()));
    const bindings: FunBind[] = [];
    do {
      if (this.at('|')) throw this.error(msg.barBeforeFirst(this.peek(), 'clause'));
      const clauses: FunClause[] = [this.parseFunClause()];
      while (this.eat('|')) {
        if (
          this.at(';') ||
          this.at('EOF') ||
          this.at('end') ||
          this.at(')') ||
          msg.startsNextDeclaration(this.peek())
        ) {
          throw this.error(
            msg.trailingBar(this.toks[this.pos - 1] as Token, 'clause', this.peek()),
          );
        }
        clauses.push(this.parseFunClause());
      }
      const first = clauses[0] as FunClause;
      for (const c of clauses.slice(1)) {
        if (c.name.name !== first.name.name) {
          this.diagnostics.push(msg.clauseNameMismatch(c.name, first.name, this.file));
        }
      }
      const counts = new Set(clauses.map((c) => c.params.length));
      if (counts.size > 1) this.diagnostics.push(msg.clauseArity(clauses, this.file));
      const lastClause = clauses[clauses.length - 1] as FunClause;
      bindings.push({
        kind: 'FunBind',
        id: NO_ID,
        span: { start: first.span.start, end: lastClause.span.end },
        name: { kind: 'Ident', id: NO_ID, span: first.name.span, name: first.name.name },
        clauses,
      });
    } while (this.eat('and'));
    const last = bindings[bindings.length - 1] as FunBind;
    return {
      kind: 'FunDec',
      id: NO_ID,
      span: { start: start.start, end: last.span.end },
      tyvars,
      bindings,
    };
  }

  /**
   * `f p1 ... pn [: ty] = e`, `p1 ++ p2 [: ty] = e`, `(p1 ++ p2) p3 ... = e`
   * or `op ++ p = e`. The head is read as a flat list of atomic patterns and
   * infix identifiers, then classified.
   */
  private parseFunClause(): FunClause {
    const items: HeadItem[] = [];
    for (;;) {
      const t = this.peek();
      const fix = this.infixOf(t);
      if (fix && t.kind !== '=') {
        this.next();
        items.push({ op: { tok: t, fixity: fix } });
      } else if (this.startsAtPat(t)) {
        items.push({ pat: this.parseAtPat() });
      } else break;
    }
    const headEnd = this.peek();
    if (items.length === 0) {
      throw this.error(msg.funNameExpected(headEnd, this.toks[this.pos - 1]));
    }

    let name: Ident;
    let params: Pat[];
    let infix = false;
    const ops = items.filter((it): it is { op: InfixOp } => 'op' in it);
    const firstItem = items[0] as HeadItem;
    if (ops.length === 0) {
      const head = (firstItem as { pat: Pat }).pat;
      const rest = items.slice(1).map((it) => (it as { pat: Pat }).pat);
      if (head.kind === 'VarPat' && head.name.qualifiers.length === 0 && !this.outer.has(head)) {
        name = { kind: 'Ident', id: NO_ID, span: head.name.span, name: head.name.name };
        params = rest;
      } else if (
        head.kind === 'InfixConPat' &&
        this.outer.has(head) &&
        head.op.qualifiers.length === 0
      ) {
        // fun (x ++ y) z = ...
        name = { kind: 'Ident', id: NO_ID, span: head.op.span, name: head.op.name };
        params = [this.pairPat(head.left, head.right), ...rest];
        infix = true;
      } else {
        throw this.error(msg.funNameNotPattern(head, this.src, (p) => this.ext(p)));
      }
      if (params.length === 0) {
        throw this.error(msg.funNoParams(name, headEnd));
      }
    } else if (ops.length === 1 && items.length === 3 && 'op' in (items[1] as HeadItem)) {
      // fun x ++ y = ...
      const op = (items[1] as { op: InfixOp }).op.tok;
      const left = (items[0] as { pat: Pat }).pat;
      const right = (items[2] as { pat: Pat }).pat;
      name = { kind: 'Ident', id: NO_ID, span: this.tokSpan(op), name: op.name };
      params = [this.pairPat(left, right)];
      infix = true;
    } else {
      throw this.error(msg.funHeadInfix(items, this.src, (p) => this.ext(p)));
    }

    const resultTy = this.eat(':') ? this.parseTy() : null;
    this.expectEquals('fun');
    this.funNames.push(name.name);
    let body: Exp;
    try {
      body = this.parseExp();
    } finally {
      this.funNames.pop();
    }
    const headStart = 'pat' in firstItem ? this.ext(firstItem.pat).start : firstItem.op.tok.start;
    return {
      kind: 'FunClause',
      id: NO_ID,
      span: { start: headStart, end: this.ext(body).end },
      name,
      params,
      resultTy,
      body,
      infix,
    };
  }

  /** The tuple pattern `(left, right)` that an infix function definition stands for. */
  private pairPat(left: Pat, right: Pat): Pat {
    return {
      kind: 'TuplePat',
      id: NO_ID,
      span: { start: this.ext(left).start, end: this.ext(right).end },
      elems: [left, right],
    };
  }

  private parseTypBind(): TypBind {
    const first = this.peek();
    const tyvars = this.parseTyVarSeq();
    const name = this.expectTyConName();
    this.expectEquals('type');
    const ty = this.parseTy();
    if (this.at('|')) throw this.error(msg.typeWithConstructors(this.peek()));
    return {
      kind: 'TypBind',
      id: NO_ID,
      span: { start: first.start, end: this.ext(ty).end },
      tyvars,
      name,
      ty,
    };
  }

  private parseTypeDec(): Dec {
    const start = this.next();
    const bindings: TypBind[] = [];
    do bindings.push(this.parseTypBind());
    while (this.eat('and'));
    const last = bindings[bindings.length - 1] as TypBind;
    return {
      kind: 'TypeDec',
      id: NO_ID,
      span: { start: start.start, end: last.span.end },
      bindings,
    };
  }

  private parseDatBind(): DatBind {
    const first = this.peek();
    const tyvars = this.parseTyVarSeq();
    const name = this.expectTyConName();
    this.expectEquals('datatype');
    if (this.at('|')) throw this.error(msg.barBeforeFirst(this.peek(), 'constructor'));
    const constructors: ConBind[] = [];
    for (;;) {
      constructors.push(this.parseConBind());
      if (!this.eat('|')) break;
      const k = this.peek().kind;
      if (['EOF', ';', 'end', ')', 'and', 'withtype'].includes(k) || TOP_DEC_START.has(k)) {
        throw this.error(
          msg.trailingBar(this.toks[this.pos - 1] as Token, 'constructor', this.peek()),
        );
      }
    }
    const last = constructors[constructors.length - 1] as ConBind;
    return {
      kind: 'DatBind',
      id: NO_ID,
      span: { start: first.start, end: last.span.end },
      tyvars,
      name,
      constructors,
    };
  }

  private parseConBind(): ConBind {
    const opTok = this.eat('op');
    const name = this.expectName('a constructor name');
    const arg = this.eat('of') ? this.parseTy() : null;
    return {
      kind: 'ConBind',
      id: NO_ID,
      span: { start: (opTok ?? name.span).start, end: arg ? this.ext(arg).end : name.span.end },
      name,
      opPrefixed: opTok !== null,
      arg,
    };
  }

  private parseWithtype(): TypBind[] {
    if (!this.eat('withtype')) return [];
    const out: TypBind[] = [];
    do out.push(this.parseTypBind());
    while (this.eat('and'));
    return out;
  }

  private parseDatatypeDec(): Dec {
    const start = this.next();
    // datatype t = datatype M.t
    if (this.at('ID') && this.peek(1).kind === '=' && this.peek(2).kind === 'datatype') {
      const name = this.expectTyConName();
      this.next();
      this.next();
      const from = this.longId(this.expect('ID', 'a type name'));
      return {
        kind: 'DatatypeReplDec',
        id: NO_ID,
        span: { start: start.start, end: from.span.end },
        name,
        from,
      };
    }
    const bindings: DatBind[] = [];
    do bindings.push(this.parseDatBind());
    while (this.eat('and'));
    const withtype = this.parseWithtype();
    const last = withtype[withtype.length - 1] ?? bindings[bindings.length - 1];
    return {
      kind: 'DatatypeDec',
      id: NO_ID,
      span: { start: start.start, end: (last as AnyNode).span.end },
      bindings,
      withtype,
    };
  }

  private parseAbstypeDec(): Dec {
    const start = this.next();
    const bindings: DatBind[] = [];
    do bindings.push(this.parseDatBind());
    while (this.eat('and'));
    const withtype = this.parseWithtype();
    this.expect('with', 'with');
    // Like its other bindings, fixity declared in an abstype body stays in force after it.
    const body = this.parseDecs();
    const end = this.expectClosing('end', start, 'abstype');
    return {
      kind: 'AbstypeDec',
      id: NO_ID,
      span: this.span(start, end),
      bindings,
      withtype,
      body,
    };
  }

  private parseExceptionDec(): Dec {
    const start = this.next();
    const bindings: ExBind[] = [];
    do {
      const opTok = this.eat('op');
      const name = this.expectName('an exception name');
      const from = (opTok ?? name.span).start;
      if (this.eat('=')) {
        this.eat('op');
        const target = this.longId(this.expect('ID', 'an exception name'));
        bindings.push({
          kind: 'ExAlias',
          id: NO_ID,
          span: { start: from, end: target.span.end },
          name,
          target,
        });
      } else {
        const arg = this.eat('of') ? this.parseTy() : null;
        bindings.push({
          kind: 'ExNew',
          id: NO_ID,
          span: { start: from, end: arg ? this.ext(arg).end : name.span.end },
          name,
          arg,
        });
      }
    } while (this.eat('and'));
    const last = bindings[bindings.length - 1] as ExBind;
    return {
      kind: 'ExceptionDec',
      id: NO_ID,
      span: { start: start.start, end: last.span.end },
      bindings,
    };
  }

  private parseFixityDec(): Dec {
    const start = this.next();
    const fixity = start.kind as 'infix' | 'infixr' | 'nonfix';
    let precedence = 0;
    let end = start.end;
    if (fixity !== 'nonfix' && this.at('int')) {
      // Any integer constant with a value from 0 to 9 will do, like SML/NJ: 01, 0x5, ~0.
      const d = this.next();
      end = d.end;
      const digits = d.text.replace(/^~/, '');
      const value = digits.startsWith('0x') ? parseInt(digits.slice(2), 16) : Number(digits);
      if (value > 9 || (value > 0 && d.text.startsWith('~'))) {
        this.diagnostics.push(msg.badPrecedence(d));
      } else precedence = value;
    }
    const names: Ident[] = [];
    while (this.at('ID') || this.at('=')) {
      const t = this.next();
      if (t.kind === 'ID' && t.qualifiers.length > 0) throw this.error(msg.qualifiedFixity(t));
      names.push({ kind: 'Ident', id: NO_ID, span: this.tokSpan(t), name: t.name });
      end = t.end;
    }
    if (names.length === 0) throw this.error(msg.expected(`a name after ${fixity}`, this.peek()));
    for (const n of names) {
      this.fixity.set(
        n.name,
        fixity === 'nonfix'
          ? null
          : { assoc: fixity === 'infixr' ? 'right' : 'left', prec: precedence },
      );
    }
    return {
      kind: 'FixityDec',
      id: NO_ID,
      span: { start: start.start, end },
      fixity,
      precedence,
      names,
    };
  }

  // =========================================================================
  // Expressions
  // =========================================================================

  parseExp(): Exp {
    this.enter();
    try {
      const t = this.peek();
      switch (t.kind) {
        case 'fn': {
          this.next();
          const rules = this.parseMatch('fn', t);
          return this.withSpan('FnExp', t.start, rules, { rules });
        }
        case 'case': {
          this.next();
          const scrutinee = this.parseExp();
          if (!this.at('of'))
            throw this.error(msg.missingKeyword('of', 'case', t, this.peek(), this.file));
          this.next();
          const rules = this.parseMatch('case', t);
          return this.withSpan('CaseExp', t.start, rules, { scrutinee, rules });
        }
        case 'if': {
          this.next();
          const cond = this.parseExp();
          if (!this.at('then'))
            throw this.error(msg.missingKeyword('then', 'if', t, this.peek(), this.file));
          this.next();
          const then = this.parseExp();
          if (!this.at('else'))
            throw this.error(msg.missingKeyword('else', 'if', t, this.peek(), this.file));
          this.next();
          const els = this.parseExp();
          return {
            kind: 'IfExp',
            id: NO_ID,
            span: { start: t.start, end: this.ext(els).end },
            cond,
            then,
            else: els,
          };
        }
        case 'while': {
          this.next();
          const cond = this.parseExp();
          if (!this.at('do'))
            throw this.error(msg.missingKeyword('do', 'while', t, this.peek(), this.file));
          this.next();
          const body = this.parseExp();
          return {
            kind: 'WhileExp',
            id: NO_ID,
            span: { start: t.start, end: this.ext(body).end },
            cond,
            body,
          };
        }
        case 'raise': {
          this.next();
          const exp = this.parseExp();
          return {
            kind: 'RaiseExp',
            id: NO_ID,
            span: { start: t.start, end: this.ext(exp).end },
            exp,
          };
        }
        default: {
          let e = this.parseOrelse();
          while (this.at('handle')) {
            const handleTok = this.next();
            const rules = this.parseMatch('handle', handleTok);
            const last = rules[rules.length - 1] as MatchRule;
            e = {
              kind: 'HandleExp',
              id: NO_ID,
              span: { start: this.ext(e).start, end: last.span.end },
              exp: e,
              rules,
            };
          }
          return e;
        }
      }
    } finally {
      this.depth--;
    }
  }

  /** The right operand of andalso/orelse may be a keyword expression (it extends right). */
  private parseOperand(level: () => Exp): Exp {
    return OPEN_EXP_START.has(this.peek().kind) ? this.parseExp() : level();
  }

  /** SML/NJ groups orelse (and andalso) to the right: a orelse (b orelse c). */
  private parseOrelse(): Exp {
    const operands = [this.parseAndalso()];
    while (this.eat('orelse')) operands.push(this.parseOperand(() => this.parseAndalso()));
    return operands.reduceRight((right, left) => ({
      kind: 'OrelseExp',
      id: NO_ID,
      span: this.join(left, right),
      left,
      right,
    }));
  }

  private parseAndalso(): Exp {
    const operands = [this.parseTyped()];
    while (this.eat('andalso')) operands.push(this.parseOperand(() => this.parseTyped()));
    return operands.reduceRight((right, left) => ({
      kind: 'AndalsoExp',
      id: NO_ID,
      span: this.join(left, right),
      left,
      right,
    }));
  }

  private parseTyped(): Exp {
    let e = this.parseInfixExp();
    while (this.at(':')) {
      this.next();
      const ty = this.parseTy();
      e = { kind: 'AnnotExp', id: NO_ID, span: this.join(e, ty), exp: e, ty };
    }
    return e;
  }

  /** Application and infix operators: `f x + g y :: rest`. */
  private parseInfixExp(): Exp {
    const operands: Exp[] = [];
    const ops: InfixOp[] = [];
    let expectOperand = true;
    for (;;) {
      const t = this.peek();
      const fix = this.infixOf(t);
      if (fix) {
        if (expectOperand)
          throw this.error(msg.operatorWithoutLeft(t, this.peek(1), operands.length === 0));
        this.next();
        ops.push({ tok: t, fixity: fix });
        expectOperand = true;
      } else if (this.startsAtExp(t)) {
        const arg = this.parseAtExp();
        if (expectOperand) operands.push(arg);
        else {
          const fn = operands.pop() as Exp;
          operands.push({ kind: 'AppExp', id: NO_ID, span: this.join(fn, arg), fn, arg });
        }
        expectOperand = false;
      } else break;
    }
    const t = this.peek();
    if (expectOperand) {
      if (ops.length > 0) {
        throw this.error(msg.operatorWithoutRight((ops[ops.length - 1] as InfixOp).tok, t));
      }
      throw this.error(msg.expectedExpression(t, this.toks, this.pos));
    }
    if (OPEN_EXP_START.has(t.kind)) throw this.error(msg.keywordAsOperand(t, ops.length > 0));
    return resolveInfix(
      operands,
      ops,
      (op, left, right) => ({
        kind: 'InfixAppExp',
        id: NO_ID,
        span: this.join(left, right),
        op: this.longId(op.tok),
        left,
        right,
      }),
      (a, b) => this.diagnostics.push(msg.mixedAssoc(a.tok, b.tok)),
    );
  }

  /** Can `t` start an expression? (Used to explain what is missing after a `;`.) */
  private startsExp(t: Token): boolean {
    return this.startsAtExp(t) || OPEN_EXP_START.has(t.kind) || this.infixOf(t) !== null;
  }

  private startsAtExp(t: Token): boolean {
    switch (t.kind) {
      case 'ID':
      case '=': // after `nonfix =`; infix identifiers are handled before this is asked
        return true;
      case 'op':
      case '(':
      case '[':
      case '{':
      case '#':
      case 'let':
        return true;
      default:
        return SCON_KINDS.has(t.kind);
    }
  }

  private parseAtExp(): Exp {
    this.enter();
    try {
      const t = this.peek();
      if (SCON_KINDS.has(t.kind)) {
        this.next();
        return { kind: 'ConstExp', id: NO_ID, span: this.tokSpan(t), value: this.scon(t) };
      }
      switch (t.kind) {
        case 'ID':
        case '=': {
          this.next();
          return {
            kind: 'VarExp',
            id: NO_ID,
            span: this.tokSpan(t),
            name: this.longId(t),
            opPrefixed: false,
          };
        }
        case 'op': {
          this.next();
          const id = this.peek();
          if (id.kind !== 'ID' && id.kind !== '=') throw this.error(msg.opWithoutName(t, id));
          this.next();
          return {
            kind: 'VarExp',
            id: NO_ID,
            span: { start: t.start, end: id.end },
            name: this.longId(id),
            opPrefixed: true,
          };
        }
        case '#': {
          this.next();
          // SML/NJ's vector expression #[e1, e2]: `#[` is one token there.
          if (this.at('[') && this.peek().start === t.end) {
            const open = this.next();
            const elems: Exp[] = [];
            if (!this.at(']')) {
              do elems.push(this.parseExp());
              while (this.eat(','));
            }
            const close = this.expectClosing(']', open, '[');
            return { kind: 'ListExp', id: NO_ID, span: this.span(t, close), elems, vector: true };
          }
          const label = this.parseLabel();
          return {
            kind: 'SelectorExp',
            id: NO_ID,
            span: { start: t.start, end: label.span.end },
            label,
          };
        }
        case '(':
          return this.parseParenExp();
        case '[': {
          this.next();
          const elems: Exp[] = [];
          if (!this.at(']')) {
            do elems.push(this.parseExp());
            while (this.eat(','));
          }
          const close = this.expectClosing(']', t, '[');
          return { kind: 'ListExp', id: NO_ID, span: this.span(t, close), elems };
        }
        case '{': {
          this.next();
          const fields: { label: Ident; exp: Exp }[] = [];
          if (!this.at('}')) {
            do {
              const label = this.parseLabel();
              this.expectEquals('record');
              fields.push({ label, exp: this.parseExp() });
            } while (this.eat(','));
          }
          const close = this.expectClosing('}', t, '{');
          return { kind: 'RecordExp', id: NO_ID, span: this.span(t, close), fields };
        }
        case 'let': {
          this.next();
          return this.fixity.scoped(() => {
            const decs = this.parseDecs();
            if (!this.at('in'))
              throw this.error(msg.missingKeyword('in', 'let', t, this.peek(), this.file));
            this.next();
            const body: Exp[] = [this.parseExp()];
            while (this.eat(';')) {
              if (this.at('end'))
                throw this.error(msg.semicolonBeforeEnd(this.toks[this.pos - 1] as Token));
              if (!this.startsExp(this.peek())) {
                throw this.error(msg.missingClose('end', t, 'let', this.peek(), this.file));
              }
              body.push(this.parseExp());
            }
            const end = this.expectClosing('end', t, 'let');
            return { kind: 'LetExp', id: NO_ID, span: this.span(t, end), decs, body } as Exp;
          });
        }
        default:
          throw this.error(msg.expectedExpression(t, this.toks, this.pos));
      }
    } finally {
      this.depth--;
    }
  }

  private parseParenExp(): Exp {
    const open = this.next();
    if (this.at(')')) {
      const close = this.next();
      return { kind: 'TupleExp', id: NO_ID, span: this.span(open, close), elems: [] };
    }
    const first = this.parseExp();
    if (this.at(',')) {
      const elems = [first];
      while (this.eat(',')) elems.push(this.parseExp());
      const close = this.expectClosing(')', open, '(');
      return { kind: 'TupleExp', id: NO_ID, span: this.span(open, close), elems };
    }
    if (this.at(';')) {
      const exps = [first];
      while (this.eat(';')) {
        if (this.at(')'))
          throw this.error(msg.semicolonBeforeEnd(this.toks[this.pos - 1] as Token));
        if (!this.startsExp(this.peek())) {
          throw this.error(msg.missingClose(')', open, '(', this.peek(), this.file));
        }
        exps.push(this.parseExp());
      }
      const close = this.expectClosing(')', open, '(');
      return { kind: 'SeqExp', id: NO_ID, span: this.span(open, close), exps };
    }
    const close = this.expectClosing(')', open, '(');
    this.outer.set(first, this.span(open, close));
    return first;
  }

  /** `p1 => e1 | p2 => e2 ...` for fn, case and handle. */
  private parseMatch(context: 'fn' | 'case' | 'handle', construct: Token): MatchRule[] {
    if (this.at('|')) throw this.error(msg.barBeforeFirst(this.peek(), 'rule', context));
    const rules: MatchRule[] = [];
    do {
      if (rules.length > 0) {
        const t = this.peek();
        if (
          t.kind === 'ID' &&
          t.qualifiers.length === 0 &&
          this.funNames.includes(t.name) &&
          this.looksLikeClause()
        ) {
          const bar = this.toks[this.pos - 1] as Token;
          throw this.error(msg.swallowedClause(bar, construct, t.name, this.file));
        }
      }
      const pat = this.parsePat();
      if (!this.at('=>')) throw this.error(msg.expectedArrow(context, this.peek()));
      this.next();
      const exp = this.parseExp();
      rules.push({ kind: 'MatchRule', id: NO_ID, span: this.join(pat, exp), pat, exp });
      if (this.at('|') && !this.startsAtPat(this.peek(1)) && this.peek(1).kind !== '#') {
        throw this.error(msg.trailingBar(this.peek(), 'rule', this.peek(1)));
      }
    } while (this.eat('|'));
    return rules;
  }

  /** Does the code ahead read `... = ...` (a fun clause) rather than `... => ...` (a rule)? */
  private looksLikeClause(): boolean {
    let depth = 0;
    for (let k = this.pos; k < this.toks.length; k++) {
      const t = this.toks[k] as Token;
      switch (t.kind) {
        case '(':
        case '[':
        case '{':
          depth++;
          break;
        case ')':
        case ']':
        case '}':
          if (--depth < 0) return false;
          break;
        case '=>':
          if (depth === 0) return false;
          break;
        case '=':
          if (depth === 0) return true;
          break;
        case ';':
        case 'EOF':
        case 'end':
        case 'in':
          return false;
        default:
          if (depth === 0 && TOP_DEC_START.has(t.kind)) return false;
      }
    }
    return false;
  }

  // =========================================================================
  // Patterns
  // =========================================================================

  parsePat(): Pat {
    this.enter();
    try {
      let p = this.parseInfixPat();
      while (this.at(':')) {
        this.next();
        const ty = this.parseTy();
        p = { kind: 'AnnotPat', id: NO_ID, span: this.join(p, ty), pat: p, ty };
      }
      if (this.at('as')) {
        const asTok = this.next();
        let v: VarPat | null = null;
        let ty: TyExp | null = null;
        if (p.kind === 'VarPat') v = p;
        else if (p.kind === 'AnnotPat' && p.pat.kind === 'VarPat') {
          v = p.pat;
          ty = p.ty;
        }
        if (!v || v.name.qualifiers.length > 0)
          throw this.error(msg.asLeftNotVariable(p, asTok, this.src, (q) => this.ext(q)));
        // `(x) as p` and `(x : t) as p`: SML/NJ rejects them, though they mean x as p.
        if (this.outer.has(p) || this.outer.has(v)) {
          const text = (n: { span: Span }) => this.src.slice(this.ext(n).start, this.ext(n).end);
          const fixed = this.src.slice(v.span.start, v.span.end) + (ty ? ` : ${text(ty)}` : '');
          this.diagnostics.push(
            msg.asParenthesized({ start: this.ext(p).start, end: asTok.end }, fixed),
          );
        }
        const pat = this.parsePat();
        const name = v.name;
        return {
          kind: 'AsPat',
          id: NO_ID,
          span: this.join(p, pat),
          name: { kind: 'Ident', id: NO_ID, span: name.span, name: name.name },
          ty,
          pat,
        };
      }
      return p;
    } finally {
      this.depth--;
    }
  }

  private parseInfixPat(): Pat {
    const operands: Pat[] = [];
    const ops: InfixOp[] = [];
    let group: Pat[] = [];
    const flush = () => {
      operands.push(this.applyConstructor(group));
      group = [];
    };
    for (;;) {
      const t = this.peek();
      const fix = t.kind === '=' ? null : this.infixOf(t);
      if (fix) {
        if (group.length === 0) throw this.error(msg.operatorWithoutLeft(t, this.peek(1), true));
        flush();
        this.next();
        ops.push({ tok: t, fixity: fix });
      } else if (this.startsAtPat(t)) {
        group.push(this.parseAtPat());
      } else break;
    }
    if (group.length === 0) {
      const t = this.peek();
      if (ops.length > 0)
        throw this.error(msg.operatorWithoutRight((ops[ops.length - 1] as InfixOp).tok, t));
      throw this.error(msg.expectedPattern(t));
    }
    flush();
    return resolveInfix(
      operands,
      ops,
      (op, left, right) => ({
        kind: 'InfixConPat',
        id: NO_ID,
        span: this.join(left, right),
        op: this.longId(op.tok),
        left,
        right,
      }),
      (a, b) => this.diagnostics.push(msg.mixedAssoc(a.tok, b.tok)),
    );
  }

  /** `C p` (constructor application) from consecutive atomic patterns. */
  private applyConstructor(group: Pat[]): Pat {
    const [head, arg, extra] = group;
    if (!head) throw new Error('empty pattern group');
    if (!arg) return head;
    if (extra) throw this.error(msg.tooManyPatternArgs(group, this.src, (p) => this.ext(p)));
    if (head.kind !== 'VarPat')
      throw this.error(msg.notAConstructor(head, this.src, (p) => this.ext(p)));
    return {
      kind: 'ConAppPat',
      id: NO_ID,
      span: this.join(head, arg),
      con: head.name,
      opPrefixed: head.opPrefixed,
      arg,
    };
  }

  private startsAtPat(t: Token): boolean {
    switch (t.kind) {
      case '#':
        // A vector pattern #[...] (t is always the next token).
        return this.peek(1).kind === '[' && this.peek(1).start === t.end;
      case '_':
      case 'ID':
      case 'op':
      case '(':
      case '[':
      case '{':
        return true;
      default:
        return SCON_KINDS.has(t.kind);
    }
  }

  private parseAtPat(): Pat {
    this.enter();
    try {
      const t = this.peek();
      if (SCON_KINDS.has(t.kind)) {
        this.next();
        return { kind: 'ConstPat', id: NO_ID, span: this.tokSpan(t), value: this.scon(t) };
      }
      switch (t.kind) {
        case '_':
          this.next();
          return { kind: 'WildPat', id: NO_ID, span: this.tokSpan(t) };
        case 'ID':
          this.next();
          return {
            kind: 'VarPat',
            id: NO_ID,
            span: this.tokSpan(t),
            name: this.longId(t),
            opPrefixed: false,
          };
        case 'op': {
          this.next();
          const id = this.peek();
          if (id.kind !== 'ID' && id.kind !== '=') throw this.error(msg.opWithoutName(t, id));
          this.next();
          return {
            kind: 'VarPat',
            id: NO_ID,
            span: { start: t.start, end: id.end },
            name: this.longId(id),
            opPrefixed: true,
          };
        }
        case '(': {
          this.next();
          if (this.at(')')) {
            const close = this.next();
            return { kind: 'TuplePat', id: NO_ID, span: this.span(t, close), elems: [] };
          }
          const first = this.parsePat();
          if (this.at('|')) throw this.error(msg.unsupported('or-pattern', this.peek()));
          if (this.at(',')) {
            const elems = [first];
            while (this.eat(',')) elems.push(this.parsePat());
            const close = this.expectClosing(')', t, '(');
            return { kind: 'TuplePat', id: NO_ID, span: this.span(t, close), elems };
          }
          const close = this.expectClosing(')', t, '(');
          this.outer.set(first, this.span(t, close));
          return first;
        }
        case '[': {
          this.next();
          const elems: Pat[] = [];
          if (!this.at(']')) {
            do elems.push(this.parsePat());
            while (this.eat(','));
          }
          const close = this.expectClosing(']', t, '[');
          return { kind: 'ListPat', id: NO_ID, span: this.span(t, close), elems };
        }
        case '{':
          return this.parseRecordPat();
        default:
          // SML/NJ's vector pattern #[p1, p2]: `#[` is one token there.
          if (t.kind === '#' && this.peek(1).kind === '[' && this.peek(1).start === t.end) {
            this.next();
            const open = this.next();
            const elems: Pat[] = [];
            if (!this.at(']')) {
              do elems.push(this.parsePat());
              while (this.eat(','));
            }
            const close = this.expectClosing(']', open, '[');
            return { kind: 'ListPat', id: NO_ID, span: this.span(t, close), elems, vector: true };
          }
          throw this.error(msg.expectedPattern(t));
      }
    } finally {
      this.depth--;
    }
  }

  private parseRecordPat(): Pat {
    const open = this.next();
    const fields: { label: Ident; pat: Pat }[] = [];
    let flexible = false;
    if (!this.at('}')) {
      do {
        if (this.at('...')) {
          this.next();
          flexible = true;
          if (this.at(',')) throw this.error(msg.flexNotLast(this.toks[this.pos - 1] as Token));
          break;
        }
        const labelTok = this.peek();
        const label = this.parseLabel();
        if (this.eat('=')) {
          fields.push({ label, pat: this.parsePat() });
          continue;
        }
        // Punning: {name}, {name : ty}, {name as p}, {name : ty as p}.
        if (labelTok.kind !== 'ID')
          throw this.error(msg.expected('= after a numeric label', this.peek()));
        const at = this.tokSpan(labelTok);
        let pat: Pat = {
          kind: 'VarPat',
          id: NO_ID,
          span: at,
          name: { kind: 'LongId', id: NO_ID, span: at, qualifiers: [], name: label.name },
          opPrefixed: false,
        };
        let ty: TyExp | null = null;
        if (this.eat(':')) {
          ty = this.parseTy();
          pat = { kind: 'AnnotPat', id: NO_ID, span: this.join(pat, ty), pat, ty };
        }
        if (this.eat('as')) {
          const inner = this.parsePat();
          pat = {
            kind: 'AsPat',
            id: NO_ID,
            span: { start: at.start, end: this.ext(inner).end },
            name: { kind: 'Ident', id: NO_ID, span: at, name: label.name },
            ty,
            pat: inner,
          };
        }
        fields.push({ label, pat });
      } while (this.eat(','));
    }
    const close = this.expectClosing('}', open, '{');
    return { kind: 'RecordPat', id: NO_ID, span: this.span(open, close), fields, flexible };
  }

  /** A record label: a name, symbolic too (`{+ = 1}`), or a positive numeral (`#1`, `{2 = x}`). */
  private parseLabel(): Ident {
    const t = this.peek();
    if (t.kind === 'ID' && t.qualifiers.length === 0) {
      this.next();
      return { kind: 'Ident', id: NO_ID, span: this.tokSpan(t), name: t.name };
    }
    if (t.kind === 'int' && /^[1-9][0-9]*$/.test(t.text)) {
      this.next();
      return { kind: 'Ident', id: NO_ID, span: this.tokSpan(t), name: t.text };
    }
    throw this.error(msg.expectedLabel(t));
  }

  // =========================================================================
  // Types
  // =========================================================================

  parseTy(): TyExp {
    this.enter();
    try {
      const from = this.parseTupleTy();
      if (this.at('->')) {
        this.next();
        const to = this.parseTy();
        return { kind: 'ArrowTyExp', id: NO_ID, span: this.join(from, to), from, to };
      }
      return from;
    } finally {
      this.depth--;
    }
  }

  private isStar(t: Token): boolean {
    return t.kind === 'ID' && t.name === '*' && t.qualifiers.length === 0;
  }

  private parseTupleTy(): TyExp {
    const first = this.parseAppTy();
    if (!this.isStar(this.peek())) return first;
    const elems = [first];
    while (this.isStar(this.peek())) {
      this.next();
      elems.push(this.parseAppTy());
    }
    return {
      kind: 'TupleTyExp',
      id: NO_ID,
      span: this.join(first, elems[elems.length - 1] as TyExp),
      elems,
    };
  }

  /** A type constructor: a name, symbolic too (`int ++`), but not the `*` of a tuple type. */
  private isTyCon(t: Token): boolean {
    return t.kind === 'ID' && !this.isStar(t);
  }

  private parseAppTy(): TyExp {
    const t = this.peek();
    let ty: TyExp;
    if (t.kind === 'TYVAR') {
      this.next();
      ty = this.tyVar(t);
    } else if (t.kind === '(') {
      this.next();
      const args = [this.parseTy()];
      while (this.eat(',')) args.push(this.parseTy());
      const close = this.expectClosing(')', t, '(');
      if (args.length > 1) {
        const conTok = this.peek();
        if (!this.isTyCon(conTok)) throw this.error(msg.expectedTyConAfterArgs(conTok));
        this.next();
        ty = {
          kind: 'TyConExp',
          id: NO_ID,
          span: { start: t.start, end: conTok.end },
          args,
          con: this.longId(conTok),
        };
      } else {
        ty = args[0] as TyExp;
        this.outer.set(ty, this.span(t, close));
      }
    } else if (t.kind === '{') {
      this.next();
      const fields: { label: Ident; ty: TyExp }[] = [];
      if (!this.at('}')) {
        do {
          const label = this.parseLabel();
          this.expect(':', ':');
          fields.push({ label, ty: this.parseTy() });
        } while (this.eat(','));
      }
      const close = this.expectClosing('}', t, '{');
      ty = { kind: 'RecordTyExp', id: NO_ID, span: this.span(t, close), fields };
    } else if (this.isTyCon(t)) {
      this.next();
      ty = { kind: 'TyConExp', id: NO_ID, span: this.tokSpan(t), args: [], con: this.longId(t) };
    } else {
      throw this.error(msg.expectedType(t));
    }
    while (this.isTyCon(this.peek())) {
      const conTok = this.next();
      ty = {
        kind: 'TyConExp',
        id: NO_ID,
        span: { start: this.ext(ty).start, end: conTok.end },
        args: [ty],
        con: this.longId(conTok),
      };
    }
    return ty;
  }

  // =========================================================================
  // Modules
  // =========================================================================

  /** Declarations allowed inside `struct ... end` (and at top level). */
  private parseStrDecs(): StrDec[] {
    const decs: StrDec[] = [];
    for (;;) {
      if (this.eat(';')) continue;
      const t = this.peek();
      if (t.kind === 'structure' || t.kind === 'local') decs.push(this.parseStrDec());
      else if (CORE_DEC_START.has(t.kind)) decs.push(this.parseDec());
      // SML/NJ accepts functors inside structures and local, but not signatures.
      else if (t.kind === 'functor') decs.push(this.parseFunctorDec());
      else if (t.kind === 'signature') {
        throw this.error(msg.nestedModuleDec(t));
      } else break;
    }
    return decs;
  }

  private parseStrDec(): StrDec {
    const t = this.peek();
    if (t.kind === 'local') {
      const start = this.next();
      const [locals, body] = this.fixity.local(
        () => {
          const d = this.parseStrDecs();
          this.expectClosing('in', start, 'local');
          return d;
        },
        () => this.parseStrDecs(),
      );
      const end = this.expectClosing('end', start, 'local');
      const span = this.span(start, end);
      const isCore = (d: StrDec): d is Dec =>
        d.kind !== 'StructureDec' && d.kind !== 'LocalStrDec' && d.kind !== 'FunctorDec';
      if (locals.every(isCore) && body.every(isCore)) {
        return { kind: 'LocalDec', id: NO_ID, span, locals, body };
      }
      return { kind: 'LocalStrDec', id: NO_ID, span, locals, body };
    }
    if (t.kind !== 'structure') return this.parseDec();
    const start = this.next();
    const bindings: StrBind[] = [];
    do {
      const name = this.expectModuleName('a structure name');
      const ascription = this.parseAscription();
      this.expectEquals('structure');
      const str = this.parseStrExp();
      bindings.push({
        kind: 'StrBind',
        id: NO_ID,
        span: { start: name.span.start, end: str.span.end },
        name,
        ascription,
        str,
      });
    } while (this.eat('and'));
    const last = bindings[bindings.length - 1] as StrBind;
    return {
      kind: 'StructureDec',
      id: NO_ID,
      span: { start: start.start, end: last.span.end },
      bindings,
    };
  }

  private parseAscription(): { opaque: boolean; sig: SigExp } | null {
    if (this.at(':') || this.at(':>')) {
      const opaque = this.next().kind === ':>';
      return { opaque, sig: this.parseSigExp() };
    }
    return null;
  }

  private parseStrExp(): StrExp {
    this.enter();
    try {
      let s = this.parseAtStrExp();
      while (this.at(':') || this.at(':>')) {
        const opaque = this.next().kind === ':>';
        const sig = this.parseSigExp();
        s = {
          kind: 'AscribedStrExp',
          id: NO_ID,
          span: { start: s.span.start, end: sig.span.end },
          str: s,
          opaque,
          sig,
        };
      }
      return s;
    } finally {
      this.depth--;
    }
  }

  private parseAtStrExp(): StrExp {
    const t = this.peek();
    switch (t.kind) {
      case 'struct': {
        this.next();
        const decs = this.fixity.scoped(() => this.parseStrDecs());
        const end = this.expectClosing('end', t, 'struct');
        return { kind: 'StructStrExp', id: NO_ID, span: this.span(t, end), decs };
      }
      case 'let': {
        this.next();
        return this.fixity.scoped(() => {
          const decs = this.parseStrDecs();
          if (!this.at('in'))
            throw this.error(msg.missingKeyword('in', 'let', t, this.peek(), this.file));
          this.next();
          const body = this.parseStrExp();
          const end = this.expectClosing('end', t, 'let');
          return { kind: 'LetStrExp', id: NO_ID, span: this.span(t, end), decs, body } as StrExp;
        });
      }
      case 'ID': {
        if (t.symbolic) throw this.error(msg.expectedStrExp(t));
        this.next();
        if (this.at('(')) {
          // Functor application: F (S) or F (decs); A.F (S) for a functor inside A (SML/NJ).
          const open = this.next();
          let arg: StrExp;
          const k = this.peek().kind;
          if (k === ')' || CORE_DEC_START.has(k) || k === 'structure' || k === ';') {
            const decs = this.fixity.scoped(() => this.parseStrDecs());
            const close = this.expectClosing(')', open, '(');
            arg = { kind: 'StructStrExp', id: NO_ID, span: this.span(open, close), decs };
          } else {
            arg = this.parseStrExp();
            this.expectClosing(')', open, '(');
          }
          const close = this.toks[this.pos - 1] as Token;
          return {
            kind: 'FunctorAppStrExp',
            id: NO_ID,
            span: this.span(t, close),
            functor: { kind: 'Ident', id: NO_ID, span: this.tokSpan(t), name: t.name },
            ...(t.qualifiers.length > 0 && { qualifiers: [...t.qualifiers] }),
            arg,
          };
        }
        return { kind: 'VarStrExp', id: NO_ID, span: this.tokSpan(t), name: this.longId(t) };
      }
      default:
        throw this.error(msg.expectedStrExp(t));
    }
  }

  private parseSignatureDec(): SignatureDec {
    const start = this.next();
    const bindings: { name: Ident; sig: SigExp }[] = [];
    do {
      const name = this.expectModuleName('a signature name');
      this.expectEquals('signature');
      bindings.push({ name, sig: this.parseSigExp() });
    } while (this.eat('and'));
    const last = bindings[bindings.length - 1] as { sig: SigExp };
    return {
      kind: 'SignatureDec',
      id: NO_ID,
      span: { start: start.start, end: last.sig.span.end },
      bindings,
    };
  }

  private parseSigExp(): SigExp {
    this.enter();
    try {
      const t = this.peek();
      let sig: SigExp;
      if (t.kind === 'sig') {
        this.next();
        const specs = this.parseSpecs();
        const stop = this.peek();
        if (['fun', 'infix', 'infixr', 'nonfix', 'local', 'open', 'abstype'].includes(stop.kind)) {
          throw this.error(msg.notASpec(stop));
        }
        const end = this.expectClosing('end', t, 'sig');
        sig = { kind: 'SigSigExp', id: NO_ID, span: this.span(t, end), specs };
      } else if (t.kind === 'ID' && t.qualifiers.length === 0 && !t.symbolic) {
        this.next();
        sig = {
          kind: 'VarSigExp',
          id: NO_ID,
          span: this.tokSpan(t),
          name: { kind: 'Ident', id: NO_ID, span: this.tokSpan(t), name: t.name },
        };
      } else throw this.error(msg.expectedSigExp(t));
      while (this.at('where')) {
        this.next();
        const constraints: { tyvars: TyVarExp[]; name: LongId; ty: TyExp }[] = [];
        // SML/NJ's `where S = T`: the signature's structure S is the structure T.
        const structures: { name: LongId; target: LongId }[] = [];
        let end: number = sig.span.end;
        do {
          if (this.eat('type')) {
            const tyvars = this.parseTyVarSeq();
            const name = this.longId(this.expect('ID', 'a type name'));
            this.expectEquals('where');
            const ty = this.parseTy();
            constraints.push({ tyvars, name, ty });
            end = this.ext(ty).end;
          } else {
            const name = this.longId(this.expect('ID', 'type or a structure name'));
            this.expectEquals('where');
            const target = this.longId(this.expect('ID', 'a structure name'));
            structures.push({ name, target });
            end = target.span.end;
          }
        } while (
          this.at('and') &&
          (this.peek(1).kind === 'type' ||
            (this.peek(1).kind === 'ID' &&
              this.peek(2).kind === '=' &&
              this.peek(3).kind === 'ID')) &&
          this.next()
        );
        sig = {
          kind: 'WhereSigExp',
          id: NO_ID,
          span: { start: sig.span.start, end },
          sig,
          constraints,
          ...(structures.length > 0 ? { structures } : {}),
        };
      }
      return sig;
    } finally {
      this.depth--;
    }
  }

  private parseSpecs(): Spec[] {
    const specs: Spec[] = [];
    for (;;) {
      if (this.eat(';')) continue;
      const t = this.peek();
      switch (t.kind) {
        case 'val': {
          this.next();
          const items: { name: Ident; ty: TyExp }[] = [];
          do {
            const name = this.expectValueName();
            if (this.at('=')) throw this.error(msg.valSpecEquals(this.peek()));
            this.expect(':', ':');
            items.push({ name, ty: this.parseTy() });
          } while (this.eat('and'));
          const last = items[items.length - 1] as { ty: TyExp };
          specs.push({ kind: 'ValSpec', id: NO_ID, span: this.spanTo(t, last.ty), items });
          break;
        }
        case 'type':
        case 'eqtype': {
          this.next();
          const items: { tyvars: TyVarExp[]; name: Ident; def: TyExp | null }[] = [];
          let end = t.end;
          do {
            const tyvars = this.parseTyVarSeq();
            const name = this.expectTyConName();
            end = name.span.end;
            let def: TyExp | null = null;
            if (t.kind === 'type' && this.eat('=')) {
              def = this.parseTy();
              end = this.ext(def).end;
            }
            items.push({ tyvars, name, def });
          } while (this.eat('and'));
          const span = { start: t.start, end };
          if (t.kind === 'type') specs.push({ kind: 'TypeSpec', id: NO_ID, span, items });
          else {
            specs.push({
              kind: 'EqTypeSpec',
              id: NO_ID,
              span,
              items: items.map(({ tyvars, name }) => ({ tyvars, name })),
            });
          }
          break;
        }
        case 'datatype': {
          this.next();
          if (this.at('ID') && this.peek(1).kind === '=' && this.peek(2).kind === 'datatype') {
            const name = this.expectTyConName();
            this.next();
            this.next();
            const from = this.longId(this.expect('ID', 'a type name'));
            specs.push({
              kind: 'DatatypeReplSpec',
              id: NO_ID,
              span: { start: t.start, end: from.span.end },
              name,
              from,
            });
            break;
          }
          const bindings: DatBind[] = [];
          do bindings.push(this.parseDatBind());
          while (this.eat('and'));
          // SML/NJ accepts `withtype` in a datatype spec too.
          const withtype = this.parseWithtype();
          const last = withtype[withtype.length - 1] ?? (bindings[bindings.length - 1] as DatBind);
          specs.push({
            kind: 'DatatypeSpec',
            id: NO_ID,
            span: this.spanTo(t, last),
            bindings,
            ...(withtype.length > 0 && { withtype }),
          });
          break;
        }
        case 'exception': {
          this.next();
          const items: { name: Ident; arg: TyExp | null }[] = [];
          let end = t.end;
          do {
            const name = this.expectName('an exception name');
            const arg = this.eat('of') ? this.parseTy() : null;
            end = arg ? this.ext(arg).end : name.span.end;
            items.push({ name, arg });
          } while (this.eat('and'));
          specs.push({ kind: 'ExceptionSpec', id: NO_ID, span: { start: t.start, end }, items });
          break;
        }
        case 'structure': {
          this.next();
          const items: { name: Ident; sig: SigExp }[] = [];
          do {
            const name = this.expectModuleName('a structure name');
            this.expect(':', ':');
            items.push({ name, sig: this.parseSigExp() });
          } while (this.eat('and'));
          const last = items[items.length - 1] as { sig: SigExp };
          specs.push({ kind: 'StructureSpec', id: NO_ID, span: this.spanTo(t, last.sig), items });
          break;
        }
        case 'include': {
          this.next();
          const sigs: SigExp[] = [];
          if (this.at('sig')) sigs.push(this.parseSigExp());
          else {
            while (this.at('ID') && this.peek().qualifiers.length === 0 && !this.peek().symbolic) {
              sigs.push(this.parseSigExp());
            }
            if (sigs.length === 0) throw this.error(msg.expectedSigExp(this.peek()));
          }
          const last = sigs[sigs.length - 1] as SigExp;
          specs.push({ kind: 'IncludeSpec', id: NO_ID, span: this.spanTo(t, last), sigs });
          break;
        }
        case 'sharing': {
          this.next();
          const typeSharing = this.eat('type') !== null;
          const names: LongId[] = [this.longId(this.expect('ID', 'a name'))];
          while (this.eat('=')) names.push(this.longId(this.expect('ID', 'a name')));
          if (names.length < 2)
            throw this.error(msg.expected('= and another name in sharing', this.peek()));
          const last = names[names.length - 1] as LongId;
          specs.push({
            kind: 'SharingSpec',
            id: NO_ID,
            span: this.spanTo(t, last),
            typeSharing,
            names,
          });
          break;
        }
        default:
          return specs;
      }
    }
  }

  private parseFunctorDec(): FunctorDec {
    const start = this.next();
    const bindings: FunctorBind[] = [];
    do {
      const name = this.expectModuleName('a functor name');
      const open = this.expect('(', '(');
      let param: FunctorBind['param'];
      if (this.at('ID') && this.peek(1).kind === ':') {
        const pname = this.expectModuleName('a structure name');
        this.next();
        param = { kind: 'Named', name: pname, sig: this.parseSigExp() };
      } else {
        param = { kind: 'Opened', specs: this.parseSpecs() };
      }
      this.expectClosing(')', open, '(');
      const ascription = this.parseAscription();
      this.expectEquals('functor');
      const body = this.parseStrExp();
      bindings.push({
        kind: 'FunctorBind',
        id: NO_ID,
        span: { start: name.span.start, end: body.span.end },
        name,
        param,
        ascription,
        body,
      });
    } while (this.eat('and'));
    const last = bindings[bindings.length - 1] as FunctorBind;
    return {
      kind: 'FunctorDec',
      id: NO_ID,
      span: { start: start.start, end: last.span.end },
      bindings,
    };
  }

  // =========================================================================
  // Helpers
  // =========================================================================

  private peek(k = 0): Token {
    return (this.toks[this.pos + k] ?? this.toks[this.toks.length - 1]) as Token;
  }

  private at(kind: TokenKind): boolean {
    return this.peek().kind === kind;
  }

  private next(): Token {
    const t = this.peek();
    if (t.kind !== 'EOF') this.pos++;
    return t;
  }

  private eat(kind: TokenKind): Token | null {
    return this.at(kind) ? this.next() : null;
  }

  private expect(kind: TokenKind, what: string): Token {
    const t = this.peek();
    if (t.kind === kind) return this.next();
    throw this.error(msg.expected(what, t));
  }

  /** Expect a closing token, mentioning the opener in the message if it is missing. */
  private expectClosing(kind: TokenKind, opener: Token, construct: string): Token {
    const t = this.peek();
    if (t.kind === kind) return this.next();
    throw this.error(msg.missingClose(kind, opener, construct, t, this.file));
  }

  /** `=` in a binding (val, fun, type, datatype, record field, structure ...). */
  private expectEquals(context: string): Token {
    const t = this.peek();
    if (t.kind === '=') return this.next();
    throw this.error(msg.expectedEquals(context, t));
  }

  /** An unqualified name in a binding position. */
  private expectName(what: string): Ident {
    const t = this.peek();
    if (t.kind === 'ID' && t.qualifiers.length === 0) {
      this.next();
      return { kind: 'Ident', id: NO_ID, span: this.tokSpan(t), name: t.name };
    }
    throw this.error(msg.expectedName(what, t));
  }

  /** A structure, signature or functor name: alphanumeric, never symbolic. */
  private expectModuleName(what: string): Ident {
    const t = this.peek();
    if (t.kind === 'ID' && t.symbolic && t.qualifiers.length === 0)
      throw this.error(msg.symbolicModuleName(what, t));
    return this.expectName(what);
  }

  /** The name of a new type: symbolic names are fine, except `*`. */
  private expectTyConName(): Ident {
    if (this.isStar(this.peek())) throw this.error(msg.expected('a type name', this.peek()));
    return this.expectName('a type name');
  }

  /** A value name in a `val` spec (may be symbolic, or `=`... in theory; `op` is allowed). */
  private expectValueName(): Ident {
    this.eat('op');
    return this.expectName('a value name');
  }

  private infixOf(t: Token): Fixity | null {
    if (t.kind === '=') return this.fixity.get('=') ?? null;
    if (t.kind === 'ID' && t.qualifiers.length === 0) return this.fixity.get(t.name) ?? null;
    return null;
  }

  private enter(): void {
    if (++this.depth > MAX_DEPTH) {
      this.depth = 0;
      throw this.error(msg.tooDeep(this.peek()));
    }
  }

  private error(d: Diagnostic): SyntaxError {
    return new SyntaxError(d, msg.isReservedNameError(d));
  }

  private tokSpan(t: Token): Span {
    return { start: t.start, end: t.end };
  }

  private span(a: Token, b: Token): Span {
    return { start: a.start, end: b.end };
  }

  private spanTo(a: Token, n: { span: Span }): Span {
    return { start: a.start, end: this.ext(n).end };
  }

  /** The node's extent including any parentheses around it. */
  private ext(n: { span: Span }): Span {
    return this.outer.get(n) ?? n.span;
  }

  private join(a: { span: Span }, b: { span: Span }): Span {
    return { start: this.ext(a).start, end: this.ext(b).end };
  }

  private withSpan<K extends 'FnExp' | 'CaseExp'>(
    kind: K,
    start: number,
    rules: MatchRule[],
    fields: K extends 'FnExp' ? { rules: MatchRule[] } : { scrutinee: Exp; rules: MatchRule[] },
  ): Exp {
    const last = rules[rules.length - 1] as MatchRule;
    return { kind, id: NO_ID, span: { start, end: last.span.end }, ...fields } as Exp;
  }

  private longId(t: Token): LongId {
    return {
      kind: 'LongId',
      id: NO_ID,
      span: this.tokSpan(t),
      qualifiers: t.qualifiers,
      name: t.kind === '=' ? '=' : t.name,
    };
  }

  private tyVar(t: Token): TyVarExp {
    return { kind: 'TyVarExp', id: NO_ID, span: this.tokSpan(t), name: t.text };
  }

  private scon(t: Token): SCon {
    return { type: t.kind as SCon['type'], text: t.text };
  }
}
