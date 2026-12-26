/**
 * Compare the engine's CheckResult with what SML/NJ said (an OracleResult
 * snapshot). Used by the differential test and the scoreboard.
 *
 * What must agree:
 *  - every top-level value binding SML/NJ prints, in order, with the same
 *    type up to renaming of type variables. Types are compared as printed:
 *    the engine must use a type abbreviation exactly where SML/NJ does
 *    (`t : itree` for `val t : itree = ...`, but `int tree` elsewhere);
 *  - in every chunk, the declarations SML/NJ prints (`type`, `datatype`,
 *    `exception`, `structure`, `signature`, `functor`), in order, up to
 *    layout and renaming of type variables;
 *  - for every top-level chunk, SML/NJ reports an error iff the engine
 *    reports an error located in that chunk;
 *  - in a chunk with type errors (not syntax errors), the engine reports as
 *    many errors as SML/NJ, and they pair up one to one so that each engine
 *    error overlaps the region SML/NJ gives for its partner. Overlap, not
 *    equality: SML/NJ blames whole declarations (`n = shout 5`) where the
 *    engine points at the expression (`shout 5`), and some messages are a
 *    single point (the `+` of `"a" + 1`). Any pairing will do, not only the
 *    one by position: SML/NJ puts "types of rules don't agree" on a whole
 *    `case` and the engine on the arm that disagrees, so with a second
 *    error inside that `case` the two orders differ;
 *  - for each such pair, the first line of the engine's `smlnjMessage` (the
 *    website's "What SML/NJ says") is SML/NJ's headline for its partner;
 *  - warnings (nonexhaustive matches, value restriction, polyEqual, ...) the
 *    same way: in each chunk, as many as SML/NJ's, each overlapping its
 *    region and with SML/NJ's headline.
 *
 * Syntax errors are compared by presence only: SML/NJ's parser reports its
 * repairs ("inserting IN", "deleting CASE") as several errors, while the
 * engine gives one message that explains the mistake. Likewise, an
 * "overloaded variable not defined at type" inside the region of another
 * error of the same chunk is SML/NJ's follow-up to that error (`Counter.inc
 * Counter.zero + 1`), and the engine reports the mistake once.
 *
 * Known oracle quirks handled here:
 *  - Chunks where SML/NJ crashed internally (110.79 has bugs, and 110.99.3's
 *    code generator fails on some functions that never return) are skipped.
 *  - Chunks that type checked but raised an exception when run (`val x =
 *    3 div 0`) print no bindings; the engine's bindings there are not
 *    compared, but the engine must not report an error.
 *  - The names declared by a chunk that crashed or raised stay unbound in
 *    SML/NJ, so later chunks where SML/NJ says one of them is unbound are
 *    skipped too. If such a declaration shadowed an older one, SML/NJ quietly
 *    uses the older binding, so later chunks that use the name (identifier
 *    tokens, not comments or strings) are skipped. A later declaration of
 *    the name makes it bound again.
 *  - SML/NJ compiles the declarations up to a `;` (a phrase) together; the
 *    oracle compiles each chunk on its own. In a phrase, a name whose
 *    declaration failed keeps the type it got, so its later uses in the same
 *    phrase raise no error (the engine does the same); split into chunks,
 *    SML/NJ says "unbound variable or constructor" there instead. Such
 *    messages are dropped. A chunk that failed only because of them binds
 *    nothing in SML/NJ: it is treated like a chunk that raised (its bindings
 *    are not compared, and the names it declares are lost).
 *  - Chunks listed in oracle-quirks.json show an SML/NJ bug the engine
 *    deliberately does not copy (110.99.3 lets an opaque functor result's
 *    types leak); they are not compared, but the names they declare stay
 *    bound.
 *  - 110.79 never warns "binding not exhaustive" (110.99.3 does), so against
 *    a 110.79 snapshot (a private corpus snapshotted with Ubuntu's package) the
 *    engine's NONEXHAUSTIVE_BINDING warnings are not compared.
 */
import type { TopDec } from '../../packages/engine/src/contracts/ast.js';
import type { Diagnostic } from '../../packages/engine/src/contracts/diagnostics.js';
import type { CheckResult } from '../../packages/engine/src/contracts/result.js';
import { SourceFile, type Span } from '../../packages/engine/src/contracts/span.js';
import { lex } from '../../packages/engine/src/parse/lexer.js';
import {
  canonicalize,
  parseTypeTerm,
  printTypeTerm,
} from '../../packages/engine/src/types/term.js';
import { forEachNode } from '../../packages/engine/src/ast/nodes.js';
import { splitTopLevel } from '../../tools/oracle/chunk.js';
import { chunkStatus, type OracleMessage, type OracleResult } from '../../tools/oracle/smlnj.js';
import oracleQuirks from './oracle-quirks.json';

export interface Mismatch {
  readonly kind:
    | 'binding-type'
    | 'binding-missing'
    | 'binding-extra'
    | 'declaration'
    | 'declaration-missing'
    | 'declaration-extra'
    | 'error-missing'
    | 'error-extra'
    | 'error-count'
    | 'error-location'
    | 'message-headline'
    | 'warning-missing'
    | 'warning-extra'
    | 'warning-count'
    | 'warning-location';
  readonly chunk: number;
  readonly detail: string;
}

export interface Comparison {
  readonly ok: boolean;
  readonly bindingsMatched: number;
  readonly bindingsTotal: number;
  readonly declarationsMatched: number;
  readonly declarationsTotal: number;
  readonly chunksMatched: number;
  readonly chunksTotal: number;
  readonly mismatches: readonly Mismatch[];
}

/** A type with its type variables renamed in order of appearance. */
function norm(type: string): string {
  try {
    return printTypeTerm(canonicalize(parseTypeTerm(type)));
  } catch {
    return type;
  }
}

/** A documented SML/NJ bug (its id names it in docs/ORACLE-QUIRKS.md) and the chunks of a file it affects. */
export interface OracleQuirk {
  readonly quirk: string;
  readonly chunks: readonly number[];
}

/** The oracle quirks oracle-quirks.json lists for each corpus file (path from the repository root). */
export const ORACLE_QUIRKS = oracleQuirks as Readonly<Record<string, readonly OracleQuirk[]>>;

/** The chunks of a corpus file that oracle-quirks.json says are not to be compared. */
export function quirkChunks(relPath: string): number[] {
  return (ORACLE_QUIRKS[relPath] ?? []).flatMap((q) => q.chunks);
}

export interface CompareOptions {
  /**
   * Chunks where SML/NJ shows a documented bug that the engine deliberately
   * does not copy (oracle-quirks.json, docs/ORACLE-QUIRKS.md): not compared.
   */
  readonly quirkChunks?: readonly number[];
}

export function compareWithOracle(
  source: string,
  oracle: OracleResult,
  result: CheckResult,
  options: CompareOptions = {},
): Comparison {
  const quirks = new Set(options.quirkChunks ?? []);
  const chunkOf = (offset: number): number => {
    let k = 0;
    for (let i = 0; i < oracle.chunks.length; i++)
      if ((oracle.chunks[i]?.offset ?? 0) <= offset) k = i;
    return k;
  };
  const artifacts = phraseArtifacts(source, oracle, result, chunkOf);
  const messages = oracle.messages.filter((m) => !artifacts.messages.has(m));
  const status = oracle.chunks.map((_c, i) =>
    artifacts.chunks.has(i) ? 'runtime' : chunkStatus(oracle, i),
  );
  const noBindings = new Set(status.flatMap((s, i) => (s === 'runtime' ? [i] : [])));
  // Names SML/NJ never bound because their chunk crashed or raised, and the
  // chunks skipped because of them: those where SML/NJ says such a name is
  // unbound, and those that use a name whose lost declaration shadowed an
  // older one (SML/NJ still sees the older binding, the engine the newer).
  const skipped = new Set<number>();
  const lost = new Set<string>();
  const shadowed = new Set<string>();
  const bound = new Set<string>();
  status.forEach((s, i) => {
    const declared = result.bindings.flatMap((b) => (chunkOf(b.span.start) === i ? [b.name] : []));
    const code = source.slice(oracle.chunks[i]?.offset ?? 0, oracle.chunks[i + 1]?.offset);
    const skip =
      s === 'crash' ||
      messages.some((m) => m.chunk === i && lost.has(unboundName(m.headline) ?? '')) ||
      (shadowed.size > 0 && usesAny(code, shadowed));
    if (skip || quirks.has(i)) skipped.add(i);
    if (skip || s === 'runtime') {
      for (const name of declared) {
        lost.add(name);
        if (bound.has(name)) shadowed.add(name);
      }
    } else if (s === 'ok') {
      for (const name of declared) {
        lost.delete(name);
        shadowed.delete(name);
        bound.add(name);
      }
    }
  });
  const mismatches: Mismatch[] = [];

  // Bindings, in order.
  const expected = oracle.bindings.filter((b) => !skipped.has(b.chunk));
  const actual = result.bindings
    .filter((b) => b.kind === 'val')
    .map((b) => ({ name: b.name, type: b.printed, chunk: chunkOf(b.span.start) }))
    .filter((b) => !skipped.has(b.chunk) && !noBindings.has(b.chunk));
  let matched = 0;
  const n = Math.max(expected.length, actual.length);
  for (let i = 0; i < n; i++) {
    const e = expected[i];
    const a = actual[i];
    if (e && !a)
      mismatches.push({ kind: 'binding-missing', chunk: e.chunk, detail: `${e.name} : ${e.type}` });
    else if (a && !e)
      mismatches.push({ kind: 'binding-extra', chunk: a.chunk, detail: `${a.name} : ${a.type}` });
    else if (e && a) {
      if (e.name !== a.name) {
        mismatches.push({
          kind: 'binding-missing',
          chunk: e.chunk,
          detail: `expected ${e.name}, engine bound ${a.name}`,
        });
      } else if (norm(e.type) !== norm(a.type)) {
        mismatches.push({
          kind: 'binding-type',
          chunk: e.chunk,
          detail: `${e.name}: SML/NJ ${e.type}, engine ${a.type}`,
        });
      } else matched++;
    }
  }

  // Declarations (types, datatypes, exceptions, structures, signatures,
  // functors), chunk by chunk and in order, as SML/NJ prints them.
  let declarationsMatched = 0;
  let declarationsTotal = 0;
  oracle.chunks.forEach((ch, i) => {
    if (skipped.has(i) || noBindings.has(i)) return;
    const sml = ch.declarations.filter((d) => DECLARATION_LINE.test(d));
    const ours = result.bindings
      .filter((b) => DECLARATION_KINDS.has(b.kind) && chunkOf(b.span.start) === i)
      .map((b) => b.printed);
    declarationsTotal += sml.length;
    for (let k = 0; k < Math.max(sml.length, ours.length); k++) {
      const e = sml[k];
      const a = ours[k];
      if (e !== undefined && a === undefined)
        mismatches.push({ kind: 'declaration-missing', chunk: i, detail: flat(e) });
      else if (a !== undefined && e === undefined)
        mismatches.push({ kind: 'declaration-extra', chunk: i, detail: flat(a) });
      else if (e !== undefined && a !== undefined) {
        if (normDeclaration(e) === normDeclaration(a)) declarationsMatched++;
        else
          mismatches.push({
            kind: 'declaration',
            chunk: i,
            detail: `SML/NJ ${flat(e)}; engine ${flat(a)}`,
          });
      }
    }
  });

  // Errors, per chunk: whether there are any, how many, and where.
  const file = new SourceFile(source);
  const where = (d: Diagnostic) => {
    const p = file.locate(d.span.start);
    return `${p.line}.${p.column}`;
  };
  const smlWhere = (m: OracleMessage) =>
    m.endLine === m.line && m.endColumn === m.column
      ? `${m.line}.${m.column}`
      : `${m.line}.${m.column}-${m.endLine}.${m.endColumn}`;
  const engineErrors = result.diagnostics
    .filter((d) => d.severity === 'error')
    .sort((a, b) => a.span.start - b.span.start);
  const warnsBindings = !oracle.smlnjVersion.startsWith('110.79');
  const engineWarnings = result.diagnostics
    .filter(
      (d) => d.severity === 'warning' && (warnsBindings || d.code !== 'NONEXHAUSTIVE_BINDING'),
    )
    .sort((a, b) => a.span.start - b.span.start);

  /**
   * What the website shows as "What SML/NJ says" must start with SML/NJ's own
   * first line for that error or warning.
   */
  const compareHeadline = (i: number, m: OracleMessage, d: Diagnostic) => {
    const ours = headlineOf(d);
    if (ours !== flat(m.headline))
      mismatches.push({
        kind: 'message-headline',
        chunk: i,
        detail: `SML/NJ ${smlWhere(m)} "${m.headline}"; engine ${ours === null ? '(none)' : `"${ours}"`}`,
      });
  };

  /**
   * Compare one chunk's errors or warnings: presence, then (if `exact`) count
   * and places, and the headline of each pair.
   */
  const compareChunk = (
    i: number,
    what: 'error' | 'warning',
    sml: readonly OracleMessage[],
    ours: readonly Diagnostic[],
    exact: boolean,
  ) => {
    if (sml.length > 0 && ours.length === 0) {
      const m = sml[0] as OracleMessage;
      mismatches.push({
        kind: `${what}-missing`,
        chunk: i,
        detail: `SML/NJ: ${m.line}.${m.column} ${m.headline}`,
      });
    } else if (sml.length === 0 && ours.length > 0) {
      const d = ours[0] as Diagnostic;
      mismatches.push({
        kind: `${what}-extra`,
        chunk: i,
        detail: `engine: ${d.code} ${d.message}`,
      });
    } else if (sml.length > 0 && exact) {
      if (sml.length !== ours.length) {
        mismatches.push({
          kind: `${what}-count`,
          chunk: i,
          detail:
            `SML/NJ ${sml.length} (${sml.map((m) => `${smlWhere(m)} ${m.headline}`).join('; ')}), ` +
            `engine ${ours.length} (${ours.map((d) => `${where(d)} ${d.code}`).join('; ')})`,
        });
      } else {
        const partner = pairByOverlap(
          sml.map((m) => regionOf(file, m)),
          ours.map((d) => d.span),
          (r, s) => headlineOf(ours[s] as Diagnostic) === flat((sml[r] as OracleMessage).headline),
        );
        const unpaired = ours.filter((_d, k) => !partner.includes(k));
        sml.forEach((m, k) => {
          const paired = ours[partner[k] as number];
          if (paired) {
            compareHeadline(i, m, paired);
            return;
          }
          const d = unpaired.shift() as Diagnostic;
          mismatches.push({
            kind: `${what}-location`,
            chunk: i,
            detail: `SML/NJ ${smlWhere(m)} ${m.headline}; engine ${where(d)} ${d.code}`,
          });
        });
      }
    }
  };

  let chunksMatched = 0;
  let chunksTotal = 0;
  const byPosition = (a: OracleMessage, b: OracleMessage) => a.line - b.line || a.column - b.column;
  oracle.chunks.forEach((_c, i) => {
    if (skipped.has(i)) return;
    chunksTotal++;
    const before = mismatches.length;
    const inChunk = (d: Diagnostic) => chunkOf(d.span.start) === i;
    const all = messages
      .filter((m) => m.chunk === i && m.severity === 'error' && m.line > 0)
      .sort(byPosition);
    const errors = all.filter((m) => !isFollowUp(file, m, all));
    compareChunk(
      i,
      'error',
      errors,
      engineErrors.filter(inChunk),
      !errors.some((m) => isSyntaxMessage(m.headline)),
    );
    const warnings = messages
      .filter((m) => m.chunk === i && m.severity === 'warning' && m.line > 0)
      .sort(byPosition);
    compareChunk(i, 'warning', warnings, engineWarnings.filter(inChunk), true);
    if (mismatches.length === before) chunksMatched++;
  });

  void source;
  return {
    ok: mismatches.length === 0,
    bindingsMatched: matched,
    bindingsTotal: expected.length,
    declarationsMatched,
    declarationsTotal,
    chunksMatched,
    chunksTotal,
    mismatches,
  };
}

/**
 * SML/NJ's "unbound variable or constructor: x" messages that only come from
 * compiling the chunks of one phrase separately: x was declared by an earlier
 * chunk of the same phrase (no `;` between them) that failed, so in the
 * phrase SML/NJ knows x (with the type it got) and says nothing. Also the
 * chunks whose errors are all such messages.
 */
function phraseArtifacts(
  source: string,
  oracle: OracleResult,
  result: CheckResult,
  chunkOf: (offset: number) => number,
): { messages: Set<OracleMessage>; chunks: Set<number> } {
  const out = { messages: new Set<OracleMessage>(), chunks: new Set<number>() };
  const program = result.parse?.program;
  if (!program) return out;
  const pieces = splitTopLevel(source);
  if (pieces.length !== oracle.chunks.length) return out;
  const endsPhrase = pieces.map((c) => source[c.offset + c.text.length] === ';');
  const declared = oracle.chunks.map(() => new Set<string>());
  for (const td of program.decs)
    for (const name of valueNames(td)) declared[chunkOf(td.span.start)]?.add(name);
  const failed = (j: number) => chunkStatus(oracle, j) === 'error' && !out.chunks.has(j);
  oracle.chunks.forEach((_c, i) => {
    const errors = oracle.messages.filter((m) => m.chunk === i && m.severity === 'error');
    for (const m of errors) {
      const name = unboundName(m.headline);
      if (name === undefined || name.includes('.')) continue;
      // The nearest earlier declaration of the name in this phrase decides.
      for (let j = i - 1; j >= 0 && !endsPhrase[j]; j--) {
        if (!declared[j]?.has(name)) continue;
        if (failed(j) || out.chunks.has(j)) out.messages.add(m);
        break;
      }
    }
    if (errors.length > 0 && errors.every((m) => out.messages.has(m))) out.chunks.add(i);
  });
  return out;
}

/** The value names a top-level declaration binds (variables of val patterns, fun names). */
function valueNames(td: TopDec): string[] {
  const out: string[] = [];
  const dec = (d: TopDec['dec']): void => {
    if (d.kind === 'ValDec')
      for (const b of d.bindings)
        forEachNode(b.pat, (n) => {
          if (n.kind === 'VarPat' && n.name.qualifiers.length === 0) out.push(n.name.name);
          if (n.kind === 'AsPat') out.push(n.name.name);
        });
    else if (d.kind === 'FunDec') for (const b of d.bindings) out.push(b.name.name);
    else if (d.kind === 'LocalDec' || d.kind === 'LocalStrDec') for (const x of d.body) dec(x);
  };
  dec(td.dec);
  return out;
}

const flat = (s: string) => s.replace(/\s+/g, ' ').trim();

/** The first line of what the engine says SML/NJ would say, or null. */
const headlineOf = (d: Diagnostic) =>
  d.smlnjMessage ? flat(d.smlnjMessage.split('\n')[0] as string) : null;

/** The bindings SML/NJ prints as a declaration (`datatype ...`) rather than as `val x : t`. */
const DECLARATION_KINDS: ReadonlySet<string> = new Set([
  'type',
  'datatype',
  'exn',
  'structure',
  'signature',
  'functor',
]);

/**
 * The lines of SML/NJ's output that declare a name. Others are not compared:
 * what `open S` shows (`opening S` and S's contents), fixity (`infix 5 ++`),
 * and whatever the program printed.
 */
const DECLARATION_LINE = /^(type|eqtype|datatype|exception|structure|signature|functor) /;

/**
 * A declaration with layout and type variable names made canonical: white
 * space collapsed, and type variables (and value-restriction dummies `?.X1`)
 * renamed in order of appearance, afresh in each binding or specification, as
 * for the types of values. The renaming is one to one, so
 * `type ('k,'v) t = ('a * 'b) list` stays different from
 * `type ('a,'b) t = ('a * 'b) list`.
 */
export function normDeclaration(text: string): string {
  let names = new Map<string, string>();
  let dummies = new Map<string, string>();
  return text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(
      /(?<![\w'.])(val|type|eqtype|datatype|exception|structure|signature|functor|and|withtype|sig|end|include|sharing)(?![\w'])|(?<![\w'])('{1,2})(\w[\w']*)|\?\.X\d+/g,
      (token, keyword?: string, quotes?: string) => {
        if (keyword !== undefined) {
          names = new Map();
          dummies = new Map();
          return token;
        }
        const scope = quotes !== undefined ? names : dummies;
        let name = scope.get(token);
        if (name === undefined) {
          name = quotes !== undefined ? `${quotes}${scope.size}` : `?.X${scope.size}`;
          scope.set(token, name);
        }
        return name;
      },
    );
}

/** Parser and lexer errors (and SML/NJ's infix and clause-name checks), compared by presence only. */
export function isSyntaxMessage(headline: string): boolean {
  return (
    /^(syntax error|character constant|unclosed|illegal|unmatched|non-Ascii)/i.test(headline) ||
    /begins with infix identifier|clauses do not all have same function name/.test(headline)
  );
}

/** An "overloaded variable not defined at type" that sits inside another error of its chunk. */
function isFollowUp(file: SourceFile, m: OracleMessage, chunkErrors: readonly OracleMessage[]) {
  if (!m.headline.startsWith('overloaded variable not defined at type')) return false;
  const at = regionOf(file, m).start;
  return chunkErrors.some((o) => {
    if (o === m) return false;
    const r = regionOf(file, o);
    return r.start <= at && at < r.end;
  });
}

/**
 * The source range of an SML/NJ message, as offsets: from its start to one
 * past its end column (SML/NJ's end column is usually exclusive already; one
 * extra character keeps a boundary from deciding the result).
 */
function regionOf(file: SourceFile, m: OracleMessage): Span {
  const start = file.offsetOf({ line: m.line, column: m.column });
  const end = file.offsetOf({ line: m.endLine, column: m.endColumn });
  return { start, end: Math.max(end, start) + 1 };
}

/**
 * Pair SML/NJ regions with engine spans, one to one, so that each pair
 * overlaps and as many regions as possible have a partner (augmenting paths;
 * a chunk has a handful of errors). Among such pairings, prefer pairs that
 * are `alike` (the same headline): two SML/NJ errors over the same
 * declaration must not be paired crosswise with the engine's two. For each
 * region, the index of its span, or -1.
 */
function pairByOverlap(
  regions: readonly Span[],
  spans: readonly Span[],
  alike: (region: number, span: number) => boolean = () => false,
): number[] {
  const owner = spans.map(() => -1);
  const place = (r: number, seen: boolean[]): boolean => {
    const order = spans.map((_s, s) => s).sort((a, b) => Number(alike(r, b)) - Number(alike(r, a)));
    for (const s of order) {
      if (seen[s] || !overlaps(regions[r] as Span, spans[s] as Span)) continue;
      seen[s] = true;
      if (owner[s] === -1 || place(owner[s] as number, seen)) {
        owner[s] = r;
        return true;
      }
    }
    return false;
  };
  for (let r = 0; r < regions.length; r++)
    place(
      r,
      spans.map(() => false),
    );
  // Swap the partners of two pairs while that makes more pairs alike.
  const fits = (r: number, s: number) => r !== -1 && overlaps(regions[r] as Span, spans[s] as Span);
  const score = (r: number, s: number) => (r !== -1 && alike(r, s) ? 1 : 0);
  for (let swapped = true; swapped;) {
    swapped = false;
    for (let a = 0; a < spans.length; a++)
      for (let b = a + 1; b < spans.length; b++) {
        const [ra, rb] = [owner[a] as number, owner[b] as number];
        if (ra === -1 || rb === -1 || !fits(rb, a) || !fits(ra, b)) continue;
        if (score(rb, a) + score(ra, b) > score(ra, a) + score(rb, b)) {
          [owner[a], owner[b]] = [rb, ra];
          swapped = true;
        }
      }
  }
  return regions.map((_r, r) => owner.indexOf(r));
}

/** The name in SML/NJ's "unbound variable or constructor: x" (structure, type, ...), if any. */
function unboundName(headline: string): string | undefined {
  return /^unbound (?:variable or constructor|structure|type constructor|signature|functor): (\S+)/.exec(
    headline,
  )?.[1];
}

/** Keywords followed by the name a declaration binds (`val x`, `structure S`), which is not a use. */
const BINDERS: ReadonlySet<string> = new Set([
  'val',
  'fun',
  'rec',
  'and',
  'structure',
  'signature',
  'functor',
  'datatype',
  'type',
  'eqtype',
  'exception',
  'abstype',
  'withtype',
]);

/**
 * Whether the code uses one of `names`: an identifier token with that name,
 * or a long identifier whose structure has it. Comments and strings do not
 * count, nor do record labels (`#x`) and the name a declaration binds.
 */
function usesAny(code: string, names: ReadonlySet<string>): boolean {
  const tokens = lex(code).tokens;
  return tokens.some((t, k) => {
    if (t.kind !== 'ID') return false;
    const before = tokens[k - 1]?.kind === 'op' ? tokens[k - 2] : tokens[k - 1];
    if (tokens[k - 1]?.kind === '#' || (before && BINDERS.has(before.kind))) return false;
    return names.has(t.qualifiers[0] ?? t.name);
  });
}

function overlaps(a: Span, b: Span): boolean {
  return a.start < Math.max(b.end, b.start + 1) && b.start < a.end;
}
