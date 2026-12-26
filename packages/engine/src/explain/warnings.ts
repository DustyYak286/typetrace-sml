/**
 * The checks SML/NJ runs on a top-level declaration after it type checks:
 *
 * - REDUNDANT_MATCH (an error in SML/NJ: "match redundant"): a clause or
 *   branch can never be reached because earlier ones match everything it
 *   matches. The declaration binds nothing.
 * - NONEXHAUSTIVE_MATCH ("match nonexhaustive"): some values match no clause
 *   of a fun, case or fn; the program raises Match if one comes up.
 * - NONEXHAUSTIVE_BINDING ("binding not exhaustive", 110.99.3): `val x :: xs
 *   = e` raises Bind for some values.
 * - VALUE_RESTRICTION ("type vars not generalized ..."): a top-level value
 *   that is not a syntactic value keeps type variables, which SML/NJ fixes to
 *   dummy types ?.X1, ?.X2, ...
 * - POLY_EQUAL ("calling polyEqual"): `=` or `<>` at a type that is not fully
 *   known, so SML/NJ uses its general equality test.
 *
 * Matches are checked with the usefulness algorithm of Maranget ("Warnings
 * for pattern matching", JFP 2007), which also gives an example of a missing
 * value ("head []"), the thing a student needs to see.
 *
 * Inference calls `checkDeclaration` after each top-level declaration that
 * elaborated without errors (SML/NJ reports none of these for a declaration
 * with a type error), and fails the declaration when a diagnostic has
 * severity "error". Positions and SML/NJ texts follow SML/NJ (checked against
 * 110.79 locally and the 110.99.3 corpus snapshots).
 */
import type {
  AnyNode,
  DatBind,
  Exp,
  LongId,
  MatchRule,
  NodeId,
  Pat,
  Program,
  SCon,
  StrDec,
  StrExp,
  TopDec,
  ValBind,
} from '../contracts/ast.js';
import type { Diagnostic, FixSuggestion, Suspect, TextEdit } from '../contracts/diagnostics.js';
import type { Env, StructureEnv, TypeBinding, ValueBinding } from '../contracts/env.js';
import type { Span } from '../contracts/span.js';
import type { Scheme, TyCon, Type, TyVarId } from '../contracts/types.js';
import { forEachNode } from '../ast/nodes.js';
import { TOP_LEVEL } from '../basis/basis.js';
import { initialEnv } from '../basis/initial.js';
import { check } from '../check/index.js';
import { TYCONS } from '../types/builtins.js';
import { printType, TypeNamer } from '../types/print.js';
import { oneLineCode } from './english.js';
import { applyEdits, errorsOf } from './recheck.js';
import { Names } from './scope.js';

export interface DeclarationInput {
  readonly source: string;
  /** Resolved types of the declaration's expression and pattern nodes. */
  readonly nodeTypes: ReadonlyMap<NodeId, Type>;
  /** The environment the declaration was elaborated in, before its own bindings. */
  readonly env: Env;
  /**
   * Stamps of the dummy types (?.X1, ...) that this declaration introduced
   * for variables the value restriction kept from being generalized, when
   * `nodeTypes` already shows them. (Ungeneralized variables that are still
   * variables are found without this.)
   */
  readonly dummies?: ReadonlySet<number>;
  /** The whole program: what a name from an earlier declaration was bound to (aliases of =). */
  readonly program?: Program;
  /** The environment after the declaration: the datatypes it declares, for polyEqual. */
  readonly after?: Env;
  /**
   * The declaration has a type error. SML/NJ still never generalizes the names of a
   * val whose pattern can fail (val [a] = 1), and warns about the value restriction.
   */
  readonly failed?: boolean;
  /** Type variables that stand for code with an error ([true] + 1): they warn about nothing. */
  readonly isError?: (v: TyVarId) => boolean;
}

/** Match, binding, value-restriction and equality diagnostics for one top-level declaration. */
export function checkDeclaration(dec: TopDec, input: DeclarationInput): Diagnostic[] {
  const c = new DecContext(dec, input);
  const out: Diagnostic[] = [];
  for (const s of matchSites(c)) {
    try {
      const d = checkMatch(c, s);
      if (d) out.push(d);
    } catch (e) {
      if (!(e instanceof Unsure)) throw e;
    }
  }
  for (const { node: n } of c.nodes) {
    if (n.kind !== 'ValBind') continue;
    try {
      const d = checkBinding(c, n);
      if (d) out.push(d);
    } catch (e) {
      if (!(e instanceof Unsure)) throw e;
    }
  }
  out.push(...valueRestriction(c), ...polyEqual(c));
  return out.sort((a, b) => a.span.start - b.span.start || a.span.end - b.span.end);
}

/** Thrown when a match cannot be analysed reliably (unknown constructors, inconsistent shapes): report nothing. */
class Unsure extends Error {}

// ---------------------------------------------------------------------------
// Names: which identifiers in patterns are constructors
// ---------------------------------------------------------------------------

interface Signature {
  /** Every constructor of the type with its number of arguments (`::` and tuples count their components). */
  readonly cons: ReadonlyMap<string, number>;
  /** Print a constructor applied to printed arguments, in SML source style. */
  readonly print: (name: string, args: readonly string[]) => string;
}

type Meaning =
  | { readonly kind: 'var' }
  | { readonly kind: 'con'; readonly sig: Signature }
  /** `key` tells apart the exceptions SML/NJ tells apart (see scope.ts). */
  | { readonly kind: 'exn'; readonly key: string };

const VAR: Meaning = { kind: 'var' };

const plainPrint = (name: string, args: readonly string[]): string =>
  args.length === 0 ? name : `${name} ${atomic(args[0] as string)}`;

/** Parenthesize a printed example unless it is already atomic. */
function atomic(s: string): string {
  if (/^[\w'.#~]+$/.test(s) || /^#?"([^"\\]|\\.)*"$/.test(s)) return s;
  if (/^[([{]/.test(s) && closes(s)) return s;
  return `(${s})`;
}

/** Does the bracket opening s close at its very end? */
function closes(s: string): boolean {
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i] as string;
    if (ch === '"') {
      for (i++; i < s.length && s[i] !== '"'; i++) if (s[i] === '\\') i++;
      continue;
    }
    if ('([{'.includes(ch)) depth++;
    else if (')]}'.includes(ch) && --depth === 0) return i === s.length - 1;
  }
  return false;
}

const LIST_SIG: Signature = {
  cons: new Map([
    ['nil', 0],
    ['::', 2],
  ]),
  print: (name, args) =>
    name === 'nil' ? '[]' : `${consLeft(args[0] ?? '_')} :: ${args[1] ?? '_'}`,
};

function consLeft(s: string): string {
  return / :: /.test(s) && !closes(s) ? `(${s})` : atomic(s);
}

const REF_SIG: Signature = { cons: new Map([['ref', 1]]), print: plainPrint };

const BUILTIN: ReadonlyMap<string, Signature> = (() => {
  const m = new Map<string, Signature>();
  const add = (names: [string, number][]) => {
    const sig: Signature = { cons: new Map(names), print: plainPrint };
    for (const [n] of names) m.set(n, sig);
  };
  add([
    ['false', 0],
    ['true', 0],
  ]);
  add([
    ['NONE', 0],
    ['SOME', 1],
  ]);
  add([
    ['LESS', 0],
    ['EQUAL', 0],
    ['GREATER', 0],
  ]);
  m.set('nil', LIST_SIG);
  m.set('::', LIST_SIG);
  m.set('ref', REF_SIG);
  return m;
})();

const BASIS_EXCEPTIONS = new Set(TOP_LEVEL.filter((v) => v.status === 'exn').map((v) => v.name));

const tupleSigs = new Map<string, Signature>();
function tupleSig(labels: readonly string[]): Signature {
  const key = labels.join(',');
  let s = tupleSigs.get(key);
  if (!s) {
    const isTuple = labels.length !== 1 && labels.every((l, i) => l === String(i + 1));
    s = {
      cons: new Map([[`{${key}}`, labels.length]]),
      print: (_n, args) =>
        isTuple
          ? `(${args.join(', ')})`
          : `{${labels.map((l, i) => `${l} = ${args[i] ?? '_'}`).join(', ')}}`,
    };
    tupleSigs.set(key, s);
  }
  return s;
}

/** The AST is immutable. Share its parent index across declaration checks. */
const programParents = new WeakMap<Program, Map<NodeId, AnyNode | null>>();

class DecContext {
  readonly dec: TopDec;
  readonly source: string;
  readonly nodeTypes: ReadonlyMap<NodeId, Type>;
  readonly env: Env;
  readonly dummies: ReadonlySet<number>;
  readonly program: Program | null;
  readonly after: Env;
  readonly failed: boolean;
  readonly isError: (v: TyVarId) => boolean;
  /** What each name in the declaration refers to. */
  readonly names: Names;
  private readonly datatypeSigs = new Map<NodeId, Signature>();
  private readonly envSigs = new Map<string, Signature>();
  private envFreeVars: Set<TyVarId> | null = null;
  /** Every node of the declaration with its parent, in source order (walked once). */
  readonly nodes: { readonly node: AnyNode; readonly parent: AnyNode | null }[] = [];

  constructor(dec: TopDec, input: DeclarationInput) {
    this.dec = dec;
    this.source = input.source;
    this.nodeTypes = input.nodeTypes;
    this.env = input.env;
    this.dummies = input.dummies ?? new Set();
    this.program = input.program ?? null;
    this.after = input.after ?? input.env;
    this.failed = input.failed ?? false;
    this.isError = input.isError ?? (() => false);
    forEachNode(dec, (node, parent) => this.nodes.push({ node, parent }));
    this.names = new Names(dec, input.env);
  }

  private readonly datatypes = new Map<number, DataInfo | null>();
  private programNodes: Map<NodeId, AnyNode | null> | null = null;
  private localAliases: Map<string, ValBind[]> | null = null;

  /** The constructors of the datatype `con` names, if it is one. */
  datatype(con: TyCon): DataInfo | null {
    let d = this.datatypes.get(con.stamp);
    if (d === undefined) {
      d = dataIn(this.after, con) ?? dataIn(this.env, con) ?? basisData(con);
      if (!d && [...this.after.functors.values()].some((f) => f.param.flexible.includes(con.stamp)))
        d = { cons: [] };
      this.datatypes.set(con.stamp, d);
    }
    return d;
  }

  /**
   * The equality operator a value bound in an earlier declaration stands for:
   * `val eq = op =` (also through other such names, and in structures).
   * SML/NJ inlines such a name, so each use of it is an equality test.
   */
  aliasAt(origin: NodeId, depth: number): '=' | '<>' | null {
    if (!this.program) return null;
    if (!this.programNodes) {
      let m = programParents.get(this.program);
      if (!m) {
        m = new Map<NodeId, AnyNode | null>();
        forEachNode(this.program, (n, parent) => m!.set(n.id, parent));
        programParents.set(this.program, m);
      }
      this.programNodes = m;
    }
    const parent = this.programNodes.get(origin);
    const vb =
      parent?.kind === 'AnnotPat' ? this.programNodes.get(parent.id) : (parent ?? undefined);
    if (vb?.kind !== 'ValBind' || vb.rec) return null;
    const p = vb.pat.kind === 'AnnotPat' ? vb.pat.pat : vb.pat;
    if (p.id !== origin) return null;
    return this.aliasExp(vb.exp, depth);
  }

  /** The same for a name bound by an earlier `val` of this declaration. */
  localAlias(id: LongId, depth: number): '=' | '<>' | null {
    if (!this.localAliases) {
      this.localAliases = new Map();
      for (const { node } of this.nodes) {
        if (node.kind !== 'ValBind') continue;
        const p = node.pat.kind === 'AnnotPat' ? node.pat.pat : node.pat;
        if (p.kind !== 'VarPat' || p.name.qualifiers.length !== 0) continue;
        const bindings = this.localAliases.get(p.name.name) ?? [];
        bindings.push(node);
        this.localAliases.set(p.name.name, bindings);
      }
    }
    let found: ValBind | null = null;
    for (const node of this.localAliases.get(id.name) ?? []) {
      if (node.span.end <= id.span.start) found = node;
    }
    return found && !found.rec ? this.aliasExp(found.exp, depth) : null;
  }

  private aliasExp(e: Exp, depth: number): '=' | '<>' | null {
    if (e.kind === 'AnnotExp') return this.aliasExp(e.exp, depth);
    return e.kind === 'VarExp' ? equalityName(this, e.name, depth) : null;
  }

  /** Visit every node of the declaration, as forEachNode would. */
  each(visit: (node: AnyNode, parent: AnyNode | null) => void): void {
    for (const { node, parent } of this.nodes) visit(node, parent);
  }

  text(n: { readonly span: Span }): string {
    return this.source.slice(n.span.start, n.span.end);
  }

  type(id: NodeId): Type | null {
    return this.nodeTypes.get(id) ?? null;
  }

  /**
   * What an identifier in a pattern (or in constructor position of an
   * expression) is where it is written, or what the name `as` would be there.
   */
  resolve(id: LongId, as?: string): Meaning {
    const name = as ?? id.name;
    const qualifiers = as === undefined ? id.qualifiers : [];
    const b = this.names.lookup(id, as);
    if (b)
      switch (b.kind) {
        case 'var':
          return VAR;
        case 'con':
          return { kind: 'con', sig: this.datatypeSig(b.datatype) };
        case 'exn':
          return { kind: 'exn', key: b.key };
        case 'env':
          return this.fromEnv(name, b.value, b.scope, b.path);
        case 'unknown':
          throw new Unsure();
      }
    if (qualifiers.length === 0 || (qualifiers.length === 1 && qualifiers[0] === 'General')) {
      const sig = BUILTIN.get(name);
      if (sig) return { kind: 'con', sig };
      if (BASIS_EXCEPTIONS.has(name)) return { kind: 'exn', key: [...qualifiers, name].join('.') };
    }
    if (qualifiers.length === 0) return VAR;
    const sig = BUILTIN.get(name);
    if (sig && qualifiers.join('.') === 'Option') return { kind: 'con', sig };
    if (sig && qualifiers.join('.') === 'List') return { kind: 'con', sig };
    // A qualified name we cannot see: it can only be a constructor in a pattern.
    throw new Unsure();
  }

  private datatypeSig(db: DatBind): Signature {
    let sig = this.datatypeSigs.get(db.id);
    if (!sig) {
      sig = {
        cons: new Map(db.constructors.map((c) => [c.name.name, c.arg ? 1 : 0])),
        print: plainPrint,
      };
      this.datatypeSigs.set(db.id, sig);
    }
    return sig;
  }

  private fromEnv(name: string, b: ValueBinding, scope: StructureEnv, path: string): Meaning {
    if (b.status === 'var') return VAR;
    if (b.status === 'exn') return { kind: 'exn', key: path ? `${path}.${name}` : name };
    const builtin = BUILTIN.get(name);
    const sibs = b.siblings && b.siblings.length > 0 ? b.siblings : null;
    if (!sibs) {
      if (builtin) return { kind: 'con', sig: builtin };
      throw new Unsure();
    }
    if (builtin && [...builtin.cons.keys()].every((k) => sibs.includes(k)))
      return { kind: 'con', sig: builtin };
    const key = sibs.join('|');
    let sig = this.envSigs.get(key);
    if (!sig) {
      const arity = (s: string): number => {
        const v = s === name ? b : scope.values.get(s);
        if (!v || v.status !== 'con') return s === '::' ? 2 : 1;
        return v.scheme.body.tag === 'arrow' ? 1 : 0;
      };
      sig = { cons: new Map(sibs.map((s) => [s, arity(s)])), print: plainPrint };
      this.envSigs.set(key, sig);
    }
    return { kind: 'con', sig };
  }

  /** Type variables free in the environment: earlier value-restricted bindings' dummy types. */
  envFree(): Set<TyVarId> {
    if (this.envFreeVars) return this.envFreeVars;
    const out = new Set<TyVarId>();
    const seen = new Set<StructureEnv>();
    const walk = (s: StructureEnv, depth: number) => {
      if (seen.has(s) || depth > 20) return;
      seen.add(s);
      for (const v of s.values.values()) {
        const bound = new Set(v.scheme.quantified);
        for (const id of varsOf(v.scheme.body)) if (!bound.has(id)) out.add(id);
      }
      for (const sub of s.structures.values()) walk(sub, depth + 1);
    };
    walk(this.env, 0);
    this.envFreeVars = out;
    return out;
  }
}

function varsOf(t: Type, out: TyVarId[] = [], depth = 0): TyVarId[] {
  if (depth > 100) return out;
  switch (t.tag) {
    case 'var':
      if (t.overload === null) out.push(t.id);
      return out;
    case 'rigid':
      return out;
    case 'con':
      for (const a of t.args) varsOf(a, out, depth + 1);
      return out;
    case 'arrow':
      varsOf(t.from, out, depth + 1);
      varsOf(t.to, out, depth + 1);
      return out;
    case 'record':
      for (const f of t.fields) varsOf(f.type, out, depth + 1);
      return out;
  }
}

// ---------------------------------------------------------------------------
// Abstract patterns
// ---------------------------------------------------------------------------

type P =
  | { readonly k: 'wild' }
  /** A constructor of a closed type (a datatype, or a tuple/record/ref as one-constructor types). */
  | {
      readonly k: 'con';
      readonly name: string;
      readonly args: readonly P[];
      readonly sig: Signature;
    }
  /** A special constant or an exception constructor: never part of a complete set. */
  | {
      readonly k: 'lit';
      readonly key: string;
      readonly kind: SCon['type'] | 'exn';
      readonly args: readonly P[];
    };

const WILD: P = { k: 'wild' };

/** Pattern abstraction, with optional renamings (a variable read as a constructor) for verifying fixes. */
function abstractPat(c: DecContext, p: Pat, asCon: ReadonlyMap<NodeId, string> = new Map()): P {
  const go = (q: Pat): P => {
    switch (q.kind) {
      case 'WildPat':
        return WILD;
      case 'VarPat': {
        const renamed = asCon.get(q.id);
        const name = renamed ?? q.name.name;
        const m = c.resolve(q.name, renamed);
        if (m.kind === 'var') return WILD;
        return con(m, name, []);
      }
      case 'ConstPat':
        return {
          k: 'lit',
          key: `${q.value.type}:${constKey(q.value)}`,
          kind: q.value.type,
          args: [],
        };
      case 'ConAppPat': {
        const m = c.resolve(q.con);
        if (m.kind === 'var') throw new Unsure();
        return con(m, q.con.name, [go(q.arg)]);
      }
      case 'InfixConPat': {
        const m = c.resolve(q.op);
        if (m.kind === 'var') throw new Unsure();
        if (q.op.name === '::' && m.kind === 'con' && m.sig === LIST_SIG)
          return { k: 'con', name: '::', args: [go(q.left), go(q.right)], sig: LIST_SIG };
        return con(m, q.op.name, [
          { k: 'con', name: '{1,2}', args: [go(q.left), go(q.right)], sig: tupleSig(['1', '2']) },
        ]);
      }
      case 'ListPat': {
        let acc: P = { k: 'con', name: 'nil', args: [], sig: LIST_SIG };
        for (let i = q.elems.length - 1; i >= 0; i--)
          acc = { k: 'con', name: '::', args: [go(q.elems[i] as Pat), acc], sig: LIST_SIG };
        return acc;
      }
      case 'TuplePat': {
        if (q.elems.length === 0) return WILD; // unit has one value
        const labels = q.elems.map((_e, i) => String(i + 1));
        return { k: 'con', name: `{${labels}}`, args: q.elems.map(go), sig: tupleSig(labels) };
      }
      case 'RecordPat': {
        const t = c.type(q.id);
        const fromType =
          t && t.tag === 'record' && t.rest === null ? t.fields.map((f) => f.label) : null;
        if (q.flexible && !fromType) throw new Unsure();
        const labels = sortLabels(fromType ?? q.fields.map((f) => f.label.name));
        if (labels.length === 0) return WILD;
        const byLabel = new Map(q.fields.map((f) => [f.label.name, f.pat] as const));
        return {
          k: 'con',
          name: `{${labels}}`,
          args: labels.map((l) => {
            const sub = byLabel.get(l);
            return sub ? go(sub) : WILD;
          }),
          sig: tupleSig(labels),
        };
      }
      case 'AnnotPat':
        return go(q.pat);
      case 'AsPat':
        return go(q.pat);
    }
  };
  return go(p);
}

function con(m: Meaning, name: string, args: P[]): P {
  if (m.kind === 'exn') return { k: 'lit', key: `exn:${m.key}`, kind: 'exn', args };
  if (m.kind !== 'con') throw new Unsure();
  const arity = m.sig.cons.get(name);
  if (arity === undefined) throw new Unsure();
  // `::` takes its two components directly; a user infix constructor takes one tuple.
  if (m.sig === LIST_SIG && name === '::' && args.length === 1) {
    const a = args[0] as P;
    if (a.k === 'con' && a.args.length === 2 && a.name === '{1,2}')
      return { k: 'con', name, args: a.args, sig: m.sig };
    return { k: 'con', name, args: [WILD, WILD], sig: m.sig };
  }
  if (args.length !== arity) throw new Unsure();
  return { k: 'con', name, args, sig: m.sig };
}

function sortLabels(labels: readonly string[]): string[] {
  return [...labels].sort((a, b) => {
    const na = /^\d+$/.test(a);
    const nb = /^\d+$/.test(b);
    if (na && nb) return Number(a) - Number(b);
    if (na !== nb) return na ? -1 : 1;
    return a < b ? -1 : a > b ? 1 : 0;
  });
}

// ---------------------------------------------------------------------------
// Special constants: compared by value (0x10 and 16 are the same pattern)
// ---------------------------------------------------------------------------

function constKey(s: SCon): string {
  switch (s.type) {
    case 'int': {
      const v = intValue(s.text.replace(/^~/, ''), 'int');
      return v === null ? s.text : `${s.text.startsWith('~') ? -v : v}`;
    }
    case 'word': {
      const v = intValue(s.text, 'word');
      return v === null ? s.text : `${v}`;
    }
    case 'string':
      return decodeSml(s.text.slice(1, -1)) ?? s.text;
    case 'char':
      return decodeSml(s.text.slice(2, -1)) ?? s.text;
    case 'real':
      return s.text;
  }
}

function intValue(text: string, kind: 'int' | 'word'): bigint | null {
  const m =
    kind === 'int' ? /^(0x)?([0-9a-fA-F]+)$/.exec(text) : /^0w(x)?([0-9a-fA-F]+)$/.exec(text);
  if (!m) return null;
  try {
    return BigInt(m[1] ? `0x${m[2]}` : (m[2] as string));
  } catch {
    return null;
  }
}

function decodeSml(body: string): string | null {
  let out = '';
  for (let i = 0; i < body.length; i++) {
    const ch = body[i] as string;
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    const n = body[++i];
    if (n === undefined) return null;
    const simple: Record<string, string> = {
      a: '\x07',
      b: '\b',
      t: '\t',
      n: '\n',
      v: '\v',
      f: '\f',
      r: '\r',
      '"': '"',
      '\\': '\\',
    };
    if (n in simple) out += simple[n];
    else if (n === '^') out += String.fromCharCode((body.charCodeAt(++i) || 64) - 64);
    else if (/\d/.test(n)) {
      out += String.fromCharCode(Number(body.slice(i, i + 3)));
      i += 2;
    } else if (n === 'u') {
      out += String.fromCharCode(parseInt(body.slice(i + 1, i + 5), 16));
      i += 4;
    } else if (/\s/.test(n)) {
      while (i < body.length && body[i] !== '\\') i++;
    } else return null;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Usefulness (Maranget)
// ---------------------------------------------------------------------------

type Row = readonly P[];

interface Ctor {
  readonly name: string;
  readonly arity: number;
  readonly lit?: string;
}

/** Rows that can match constructor `c`, with its arguments in front. */
function specialize(rows: readonly Row[], c: Ctor): Row[] {
  const out: Row[] = [];
  for (const r of rows) {
    const h = r[0] as P;
    const rest = r.slice(1);
    if (h.k === 'wild') out.push([...Array<P>(c.arity).fill(WILD), ...rest]);
    else if (h.k === 'con' && c.lit === undefined && h.name === c.name)
      out.push([...h.args, ...rest]);
    else if (h.k === 'lit' && c.lit !== undefined && h.key === c.lit)
      out.push([...h.args, ...rest]);
  }
  for (const r of out) if (r.length !== out[0]!.length) throw new Unsure();
  return out;
}

function defaultRows(rows: readonly Row[]): Row[] {
  return rows.filter((r) => (r[0] as P).k === 'wild').map((r) => r.slice(1));
}

function headSig(rows: readonly Row[]): Signature | null {
  let sig: Signature | null = null;
  for (const r of rows) {
    const h = r[0] as P;
    if (h.k !== 'con') continue;
    if (sig && sig !== h.sig && !sameSig(sig, h.sig)) throw new Unsure();
    sig ??= h.sig;
  }
  return sig;
}

function sameSig(a: Signature, b: Signature): boolean {
  if (a.cons.size !== b.cons.size) return false;
  for (const [k, n] of a.cons) if (b.cons.get(k) !== n) return false;
  return true;
}

function usedNames(rows: readonly Row[]): Set<string> {
  const out = new Set<string>();
  for (const r of rows) {
    const h = r[0] as P;
    if (h.k === 'con') out.add(h.name);
  }
  return out;
}

/** Does q match some value that none of the rows match? */
function useful(rows: readonly Row[], q: Row): boolean {
  if (q.length === 0) return rows.length === 0;
  const h = q[0] as P;
  if (h.k === 'con')
    return useful(specialize(rows, { name: h.name, arity: h.args.length }), [
      ...h.args,
      ...q.slice(1),
    ]);
  if (h.k === 'lit')
    return useful(specialize(rows, { name: '', arity: h.args.length, lit: h.key }), [
      ...h.args,
      ...q.slice(1),
    ]);
  const sig = headSig(rows);
  const used = usedNames(rows);
  if (sig && [...sig.cons.keys()].every((k) => used.has(k))) {
    return [...sig.cons].some(([name, arity]) =>
      useful(specialize(rows, { name, arity }), [...Array<P>(arity).fill(WILD), ...q.slice(1)]),
    );
  }
  return useful(defaultRows(rows), q.slice(1));
}

/** An example (one printed pattern per column) that no row matches, or null if the rows are exhaustive. */
function missing(rows: readonly Row[], n: number): string[] | null {
  if (n === 0) return rows.length === 0 ? [] : null;
  const sig = headSig(rows);
  const used = usedNames(rows);
  if (sig && [...sig.cons.keys()].every((k) => used.has(k))) {
    for (const [name, arity] of sig.cons) {
      const w = missing(specialize(rows, { name, arity }), arity + n - 1);
      if (w) return [sig.print(name, w.slice(0, arity)), ...w.slice(arity)];
    }
    return null;
  }
  const w = missing(defaultRows(rows), n - 1);
  if (!w) return null;
  if (sig) {
    const [name, arity] = [...sig.cons].find(([k]) => !used.has(k)) as [string, number];
    return [sig.print(name, Array<string>(arity).fill('_')), ...w];
  }
  return [freshLiteral(rows) ?? '_', ...w];
}

/** A constant of the column's type that no row mentions, for examples like `describe 2`. */
function freshLiteral(rows: readonly Row[]): string | null {
  const lits = rows.map((r) => r[0] as P).filter((p): p is P & { k: 'lit' } => p.k === 'lit');
  const kind = lits[0]?.kind;
  if (kind === undefined) return null;
  const keys = new Set(lits.map((l) => l.key));
  for (let i = 0; i < 1000; i++) {
    switch (kind) {
      case 'int':
        if (!keys.has(`int:${i}`)) return String(i);
        break;
      case 'word':
        if (!keys.has(`word:${i}`)) return `0w${i}`;
        break;
      case 'string': {
        const s =
          i === 0 ? '' : String.fromCharCode(96 + ((i - 1) % 26) + 1).repeat(Math.ceil(i / 26));
        if (!keys.has(`string:${s}`)) return `"${s}"`;
        break;
      }
      case 'char': {
        const ch = String.fromCharCode(97 + (i % 26));
        if (i < 26 && !keys.has(`char:${ch}`)) return `#"${ch}"`;
        break;
      }
      default:
        return null;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Matches: fun, case, fn, handle
// ---------------------------------------------------------------------------

interface MatchSite {
  /** What SML/NJ points at. */
  readonly span: Span;
  readonly what: 'fun' | 'case' | 'fn' | 'handle';
  readonly name: string | null;
  /** One entry per clause or branch; `pats` has one pattern per curried argument. */
  readonly rows: readonly {
    readonly pats: readonly Pat[];
    readonly node: AnyNode;
    readonly body: Exp;
  }[];
}

function matchSites(c: DecContext): MatchSite[] {
  const out: MatchSite[] = [];
  const rulesOf = (rules: readonly MatchRule[]) =>
    rules.map((r) => ({ pats: [r.pat], node: r as AnyNode, body: r.exp }));
  c.each((n, parent) => {
    switch (n.kind) {
      case 'FunBind': {
        const first = n.clauses[0];
        const last = n.clauses[n.clauses.length - 1];
        if (first && last)
          out.push({
            span: { start: first.span.start, end: last.span.end },
            what: 'fun',
            name: n.name.name,
            rows: n.clauses.map((cl) => ({ pats: cl.params, node: cl, body: cl.body })),
          });
        return;
      }
      case 'CaseExp':
        out.push({ span: n.span, what: 'case', name: null, rows: rulesOf(n.rules) });
        return;
      case 'FnExp':
        out.push({ span: n.span, what: 'fn', name: null, rows: rulesOf(n.rules) });
        return;
      case 'HandleExp':
        // SML/NJ points at the whole binding when the handle is a val's right-hand side.
        out.push({
          span: parent?.kind === 'ValBind' ? parent.span : n.span,
          what: 'handle',
          name: null,
          rows: rulesOf(n.rules),
        });
        return;
      default:
        return;
    }
  });
  return out;
}

function checkMatch(c: DecContext, s: MatchSite): Diagnostic | null {
  const rows: Row[] = s.rows.map((r) => r.pats.map((p) => abstractPat(c, p)));
  const width = rows[0]?.length ?? 0;
  if (rows.some((r) => r.length !== width)) return null; // clauses with different numbers of arguments: an error elsewhere
  const redundant = rows.flatMap((r, i) => (i > 0 && !useful(rows.slice(0, i), r) ? [i] : []));
  const example = s.what === 'handle' ? null : missing(rows, width);
  if (redundant.length > 0) return redundantDiagnostic(c, s, rows, redundant, example);
  if (example) return nonexhaustiveDiagnostic(c, s, example);
  return null;
}

/** The clause or branch as students know it: `len (_ :: xs)` for fun, the pattern for case and fn. */
function rowText(c: DecContext, s: MatchSite, i: number): string {
  const r = s.rows[i]!;
  if (s.what !== 'fun') return oneLine(c.text(r.pats[0]!));
  // Curried arguments as written; spans leave out parentheses, so put back the ones a compound pattern needs.
  const arg = (p: Pat) => {
    const t = oneLine(c.text(p));
    return p.kind === 'ConAppPat' ||
      p.kind === 'InfixConPat' ||
      p.kind === 'AsPat' ||
      p.kind === 'AnnotPat'
      ? `(${t})`
      : t;
  };
  return `${s.name} ${r.pats.map(arg).join(' ')}`;
}

const oneLine = oneLineCode;

function exampleText(s: MatchSite, example: readonly string[]): string {
  return s.what === 'fun' ? `${s.name} ${example.map(atomic).join(' ')}` : example.join(', ');
}

const WHAT = {
  fun: { one: 'clause', many: 'clauses' },
  case: { one: 'case branch', many: 'branches' },
  fn: { one: 'fn branch', many: 'branches' },
  handle: { one: 'handler', many: 'handlers' },
} as const;

function nonexhaustiveDiagnostic(
  c: DecContext,
  s: MatchSite,
  example: readonly string[],
): Diagnostic {
  const ex = exampleText(s, example);
  const message =
    s.what === 'fun'
      ? `No clause of ${s.name} matches ${ex}`
      : `This ${s.what} has no branch for ${ex}`;
  const when =
    s.what === 'fun'
      ? `if ${ex} is ever evaluated`
      : s.what === 'case'
        ? `if the value being examined is ever ${ex}`
        : `if this function is ever applied to ${ex}`;
  const detail =
    `Some values match none of the ${WHAT[s.what].many}, for example ${ex}. ` +
    `SML accepts this with a warning, but ${when}, the program raises Match. ` +
    `If that can happen, add a ${WHAT[s.what].one} for it, or a last ${WHAT[s.what].one} with _ that catches everything else.`;
  return diagnostic(
    'NONEXHAUSTIVE_MATCH',
    'warning',
    s.span,
    message,
    detail,
    smlnjList(c, s, 'match nonexhaustive', []),
  );
}

function redundantDiagnostic(
  c: DecContext,
  s: MatchSite,
  rows: readonly Row[],
  redundant: readonly number[],
  example: readonly string[] | null,
): Diagnostic {
  const i = redundant[0] as number;
  const w = WHAT[s.what];
  const ord = (k: number) => `${w.one} ${k + 1}`;
  const text = (k: number) => rowText(c, s, k);
  // A single earlier row that already covers row i (the usual case: a catch-all too early).
  const cover = rows.findIndex((r, j) => j < i && !useful([r], rows[i] as Row));
  const coverAllWild = cover >= 0 && (rows[cover] as Row).every((p) => p.k === 'wild');
  const typo = cover >= 0 && quiet === 0 ? misspelledConstructor(c, s, rows, cover) : null;

  const message =
    s.what === 'fun'
      ? `The clause ${text(i)} can never be reached`
      : `The ${w.one} for ${text(i)} can never be reached`;
  const parts: string[] = [];
  parts.push(`SML tries the ${w.many} in order and uses the first one that matches.`);
  if (cover >= 0) {
    parts.push(
      coverAllWild && !typo
        ? `${cap(ord(cover))} (${text(cover)}) matches every value, so ${ord(i)} (${text(i)}) is never used.`
        : `${cap(ord(cover))} (${text(cover)}) already matches every value that ${ord(i)} (${text(i)}) matches, so ${ord(i)} is never used.`,
    );
  } else {
    parts.push(
      `The ${w.many} before ${ord(i)} (${text(i)}) together already match every value it matches, so it is never used.`,
    );
  }
  if (typo)
    parts.push(
      `${typo.variable} is not a constructor, so in a pattern it is a new variable that matches anything. You likely meant the constructor ${typo.constructor}.`,
    );
  if (redundant.length > 1)
    parts.push(
      `The same holds for ${redundant
        .slice(1)
        .map((k) => `${ord(k)} (${text(k)})`)
        .join(' and ')}.`,
    );
  parts.push(
    s.what === 'handle'
      ? 'SML/NJ rejects a handle with a handler that can never be used.'
      : `SML/NJ rejects a match with a ${w.one} that can never be used${s.name ? `, so ${s.name} is not defined` : ''}.`,
  );
  if (example)
    parts.push(`(The ${w.many} also miss some values, for example ${exampleText(s, example)}.)`);

  const suspects: Suspect[] = [];
  if (typo)
    suspects.push({
      node: typo.node.id,
      span: typo.node.span,
      score: 0.7,
      rationale: `${typo.variable} is a variable here, not the constructor ${typo.constructor}, so it matches everything.`,
    });
  const iNode = s.rows[i]!.node;
  suspects.push({
    node: iNode.id,
    span: iNode.span,
    score: typo ? 0.2 : 0.6,
    rationale: `This ${w.one} is never used: an earlier one matches everything it matches.`,
  });
  if (cover >= 0 && !typo) {
    const cNode = s.rows[cover]!.node;
    suspects.push({
      node: cNode.id,
      span: cNode.span,
      score: 0.4,
      rationale: `This ${w.one} comes first and catches every value the later one would.`,
    });
  }
  if (typo) suspects[suspects.length - 1] = { ...suspects[suspects.length - 1]!, score: 0.3 };
  const total = suspects.reduce((a, x) => a + x.score, 0);

  const head =
    s.what === 'handle'
      ? 'redundant patterns in match'
      : example
        ? 'match redundant and nonexhaustive'
        : 'match redundant';
  return {
    ...diagnostic(
      'REDUNDANT_MATCH',
      'error',
      s.span,
      message,
      parts.join(' '),
      smlnjList(c, s, head, redundant),
    ),
    suspects: suspects.map((x) => ({ ...x, score: Math.round((x.score / total) * 100) / 100 })),
    fixes:
      quiet > 0
        ? []
        : redundantFixes(c, s, rows, redundant, cover, coverAllWild, typo, example !== null),
  };
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

interface Typo {
  readonly node: Pat & { kind: 'VarPat' };
  readonly variable: string;
  readonly constructor: string;
}

/**
 * A variable in the covering row whose name is a constructor of the matched
 * type, misspelled: the renaming removes every redundancy and the declaration
 * type checks with it (so `none` in `fun f none = 0 | f 1 = 1` is no typo).
 */
function misspelledConstructor(
  c: DecContext,
  s: MatchSite,
  rows: readonly Row[],
  cover: number,
): Typo | null {
  const names = new Set<string>();
  const collect = (p: P) => {
    if (p.k === 'con') {
      if (p.sig !== LIST_SIG && !p.name.startsWith('{'))
        for (const k of p.sig.cons.keys()) names.add(k);
      if (p.sig === LIST_SIG) names.add('nil');
      p.args.forEach(collect);
    } else if (p.k === 'lit') p.args.forEach(collect);
  };
  rows.forEach((r) => r.forEach(collect));
  for (const n of ['NONE', 'SOME', 'nil', 'true', 'false', 'LESS', 'EQUAL', 'GREATER'])
    names.add(n);
  const vars: (Pat & { kind: 'VarPat' })[] = [];
  for (const p of s.rows[cover]!.pats)
    forEachNode(p, (n) => {
      if (n.kind === 'VarPat' && n.name.qualifiers.length === 0 && c.resolve(n.name).kind === 'var')
        vars.push(n);
    });
  for (const v of vars) {
    const name = v.name.name;
    const target =
      [...names].find((k) => k !== name && k.toLowerCase() === name.toLowerCase()) ??
      [...names].find((k) => k.length >= 3 && close(k, name));
    if (!target) continue;
    let clean = false;
    try {
      const renamed = s.rows.map((r) =>
        r.pats.map((p) => abstractPat(c, p, new Map([[v.id, target]]))),
      );
      clean = !renamed.some((r, i) => i > 0 && !useful(renamed.slice(0, i), r));
    } catch (e) {
      if (!(e instanceof Unsure)) throw e;
    }
    if (clean && typeChecks(c, [{ span: v.span, newText: target }]))
      return { node: v, variable: name, constructor: target };
  }
  return null;
}

/** While positive, fixes are not offered (nor re-checked): see withoutFixes. */
let quiet = 0;

/**
 * Run `f` (a type check) without offering fixes for these checks. Re-checks of
 * edited programs need only their errors, and a fix is verified by a re-check,
 * which must not verify fixes of its own.
 */
export function withoutFixes<T>(f: () => T): T {
  quiet++;
  try {
    return f();
  } finally {
    quiet--;
  }
}

/**
 * Whether the declaration type checks after these edits: the edited
 * declaration alone, in the environment it was elaborated in. A program that
 * declares infix operators is checked up to the end of the declaration
 * instead, since the parser needs to know them.
 */
function typeChecks(c: DecContext, edits: readonly TextEdit[]): boolean {
  if (quiet > 0) return false;
  const { start, end } = c.dec.span;
  try {
    if (!/\b(infixr?|nonfix)\b/.test(c.source.slice(0, start))) {
      const text = applyEdits(
        c.source.slice(start, end),
        edits.map((e) => ({
          span: { start: e.span.start - start, end: e.span.end - start },
          newText: e.newText,
        })),
      );
      const r = withoutFixes(() => check(text, { env: c.env, explain: false, trace: false }));
      return errorsOf(r).length === 0;
    }
    const edited = applyEdits(c.source.slice(0, end), edits);
    const r = withoutFixes(() => check(edited, { explain: false, trace: false }));
    return !errorsOf(r).some((e) => e.start >= start && e.start <= edited.length);
  } catch {
    return false;
  }
}

/** Edit distance at most 1 (one substitution, insertion, deletion or adjacent swap). */
function close(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const ra = a.slice(i);
  const rb = b.slice(i);
  return (
    ra.slice(1) === rb.slice(1) ||
    ra.slice(1) === rb ||
    ra === rb.slice(1) ||
    (ra.length >= 2 && ra[0] === rb[1] && ra[1] === rb[0] && ra.slice(2) === rb.slice(2))
  );
}

function redundantFixes(
  c: DecContext,
  s: MatchSite,
  rows: readonly Row[],
  redundant: readonly number[],
  cover: number,
  coverAllWild: boolean,
  typo: Typo | null,
  wasNonexhaustive: boolean,
): FixSuggestion[] {
  const out: {
    fix: Omit<FixSuggestion, 'confidence'>;
    likely: boolean;
    /** Already re-checked. */
    checked?: boolean;
  }[] = [];
  const i = redundant[0] as number;
  const w = WHAT[s.what];
  const clean = (rs: readonly Row[]) => !rs.some((r, k) => k > 0 && !useful(rs.slice(0, k), r));

  if (typo)
    out.push({
      fix: {
        title: `Use the constructor ${typo.constructor} instead of the variable ${typo.variable}`,
        edits: [{ span: typo.node.span, newText: typo.constructor }],
        verified: true,
        // The suspects (redundantDiagnostic): the typo, then the unreachable row.
        suspect: 0,
      },
      likely: true,
      checked: true,
    });

  const del = (k: number): TextEdit | null => {
    // From the end of the previous row to the end of this one: removes "| row k".
    const prev = s.rows[k - 1];
    return prev
      ? { span: { start: prev.node.span.end, end: s.rows[k]!.node.span.end }, newText: '' }
      : null;
  };
  const without = (k: number) => rows.filter((_r, j) => j !== k);

  if (cover >= 0 && !typo) {
    // Move the unreachable row above the one that hides it.
    const reordered = [...rows];
    const [moved] = reordered.splice(i, 1);
    reordered.splice(cover, 0, moved as Row);
    const d = del(i);
    if (d && redundant.length === 1 && clean(reordered)) {
      const bar = barBefore(c, s, i);
      out.push({
        fix: {
          title: `Move the ${w.one} for ${rowText(c, s, i)} above the ${w.one} for ${rowText(c, s, cover)}`,
          edits: [
            {
              span: { start: s.rows[cover]!.node.span.start, end: s.rows[cover]!.node.span.start },
              // The clause exactly as written: a fix never changes the student's text.
              newText: `${c.text(s.rows[i]!.node)}\n${bar}| `,
            },
            d,
          ],
          verified: true,
        },
        likely: coverAllWild,
      });
    }
    // Delete the row that hides it (when that keeps the match complete, it was likely a leftover).
    const dc = del(cover);
    const rest = without(cover);
    if (dc && clean(rest)) {
      let exhaustive = false;
      try {
        exhaustive = missing(rest, rest[0]?.length ?? 0) === null;
      } catch (e) {
        if (!(e instanceof Unsure)) throw e;
      }
      if (exhaustive || wasNonexhaustive)
        out.push({
          fix: {
            title: `Delete the ${w.one} for ${rowText(c, s, cover)}`,
            edits: [dc],
            verified: true,
            // The suspects: the unreachable row, then the one that hides it.
            suspect: 1,
          },
          // The usual case when moving does not work: a leftover catch-all in the middle.
          likely: exhaustive && !out.some((f) => f.fix.title.startsWith('Move')),
        });
    }
  }
  // Delete the unreachable rows: always safe, the program means the same.
  const edits = redundant.map(del).filter((e): e is TextEdit => e !== null);
  if (edits.length === redundant.length)
    out.push({
      fix: {
        title:
          redundant.length === 1
            ? `Delete the unreachable ${w.one} for ${rowText(c, s, i)}`
            : `Delete the unreachable ${w.many}`,
        edits,
        verified: true,
        ...(redundant.length === 1 ? { suspect: typo ? 1 : 0 } : {}),
      },
      likely: false,
    });
  // Verified: the declaration type checks with the edit (the typo's was checked when found).
  return out
    .filter((f) => f.checked || typeChecks(c, f.fix.edits))
    .slice(0, 3)
    .map((f, k) => ({ ...f.fix, confidence: k === 0 && f.likely ? 'likely' : 'possible' }));
}

/** The indentation before the `|` that starts row k (for inserting a row in the same style). */
function barBefore(c: DecContext, s: MatchSite, k: number): string {
  const start = s.rows[k]!.node.span.start;
  const bar = c.source.lastIndexOf('|', start);
  if (bar < 0) return '  ';
  const lineStart = c.source.lastIndexOf('\n', bar) + 1;
  const indent = c.source.slice(lineStart, bar);
  return /^\s*$/.test(indent) ? indent : '  ';
}

/** A use that works for any element type, for the value-restriction warning: length (!r). */
function anyTypeUse(name: string, dummy: string): string {
  if (/^\?\.X\d+ list ref$/.test(dummy)) return ` (such as length (!${name}))`;
  if (/^\?\.X\d+ list$/.test(dummy)) return ` (such as length ${name})`;
  if (/^\?\.X\d+ option ref$/.test(dummy)) return ` (such as isSome (!${name}))`;
  return '';
}

/** SML/NJ's listing: one line per rule, redundant ones marked with -->. */
function smlnjList(c: DecContext, s: MatchSite, head: string, marked: readonly number[]): string {
  const lines = s.rows.map((r, i) => {
    const pat =
      r.pats.length === 1
        ? smlnjPat(c, r.pats[0]!)
        : `(${r.pats.map((p) => smlnjPat(c, p)).join(',')})`;
    return `${marked.includes(i) ? '    -->   ' : '          '}${pat} => ...`;
  });
  return [head, ...lines, '  '].join('\n');
}

/** A pattern as SML/NJ prints it in match listings: `x :: nil`, `(x,y)`, `SOME (x,nil)`, `{a=1,b=b}`. */
function smlnjPat(c: DecContext, p: Pat): string {
  switch (p.kind) {
    case 'WildPat':
      return '_';
    case 'ConstPat':
      return p.value.text; // 110.99.3 prints constants as written (110.79 printed 0x10 as 16)
    case 'VarPat':
      return p.name.name;
    case 'TuplePat':
      return `(${p.elems.map((x) => smlnjPat(c, x)).join(',')})`;
    case 'ListPat':
      return p.elems.length === 0
        ? 'nil'
        : [...p.elems.map((x) => smlnjConsLeft(c, x)), 'nil'].join(' :: ');
    case 'RecordPat': {
      const fields = [...p.fields].sort((a, b) =>
        sortLabels([a.label.name, b.label.name])[0] === a.label.name ? -1 : 1,
      );
      return `{${[...fields.map((f) => `${f.label.name}=${smlnjPat(c, f.pat)}`), ...(p.flexible ? ['...'] : [])].join(',')}}`;
    }
    case 'ConAppPat':
      return `${p.con.name} ${smlnjAtomic(c, p.arg)}`;
    case 'InfixConPat':
      return p.op.name === '::'
        ? `${smlnjConsLeft(c, p.left)} :: ${smlnjPat(c, p.right)}`
        : `(${smlnjAtomic(c, p.left)} ${p.op.name} ${smlnjAtomic(c, p.right)})`;
    case 'AnnotPat':
      return smlnjPat(c, p.pat);
    case 'AsPat':
      return `${p.name.name} as ${smlnjPat(c, p.pat)}`;
  }
}

function smlnjAtomic(c: DecContext, p: Pat): string {
  const inner = p.kind === 'AnnotPat' ? p.pat : p;
  const s = smlnjPat(c, inner);
  return inner.kind === 'ConAppPat' ||
    (inner.kind === 'InfixConPat' && inner.op.name === '::') ||
    (inner.kind === 'ListPat' && inner.elems.length > 0) ||
    inner.kind === 'AsPat'
    ? `(${s})`
    : s;
}

function smlnjConsLeft(c: DecContext, p: Pat): string {
  const inner = p.kind === 'AnnotPat' ? p.pat : p;
  return (inner.kind === 'InfixConPat' && inner.op.name === '::') ||
    (inner.kind === 'ListPat' && inner.elems.length > 0) ||
    inner.kind === 'AsPat'
    ? `(${smlnjPat(c, inner)})`
    : smlnjPat(c, inner);
}

// ---------------------------------------------------------------------------
// val bindings
// ---------------------------------------------------------------------------

function checkBinding(c: DecContext, b: ValBind): Diagnostic | null {
  const row = [abstractPat(c, b.pat)];
  const w = missing([row], 1);
  if (!w) return null;
  const pat = oneLine(c.text(b.pat));
  return diagnostic(
    'NONEXHAUSTIVE_BINDING',
    'warning',
    b.span,
    `val ${pat} = ... fails if the value is ${w[0]}`,
    `A val with a pattern only works when the value has that shape; otherwise the program raises Bind. ` +
      `Here the value could be ${w[0]}. If it never can be, this warning is harmless; if it can, use case to handle every shape.`,
    `binding not exhaustive\n          ${smlnjPat(c, b.pat)} = ...`,
  );
}

// ---------------------------------------------------------------------------
// Value restriction
// ---------------------------------------------------------------------------

/** The val bindings whose variables end up in the top-level environment (not inside let or local's hidden part). */
function exportedValBinds(dec: TopDec): ValBind[] {
  const out: ValBind[] = [];
  const strDec = (d: StrDec | TopDec['dec']): void => {
    switch (d.kind) {
      case 'ValDec':
        out.push(...d.bindings);
        return;
      case 'LocalDec':
        d.body.forEach(strDec);
        return;
      case 'LocalStrDec':
        d.body.forEach(strDec);
        return;
      case 'StructureDec':
        for (const b of d.bindings) strExp(b.str);
        return;
      default:
        return;
    }
  };
  const strExp = (e: StrExp): void => {
    switch (e.kind) {
      case 'StructStrExp':
        e.decs.forEach(strDec);
        return;
      case 'AscribedStrExp':
        strExp(e.str);
        return;
      case 'LetStrExp':
        strExp(e.body);
        return;
      default:
        return;
    }
  };
  strDec(dec.dec);
  return out;
}

/** Nonexpansive expressions (Definition, section 4.7): these may be polymorphic. */
function nonexpansive(c: DecContext, e: Exp): boolean {
  switch (e.kind) {
    case 'ConstExp':
    case 'VarExp':
    case 'SelectorExp':
    case 'FnExp':
      return true;
    case 'TupleExp':
    case 'ListExp':
      return e.elems.every((x) => nonexpansive(c, x));
    case 'RecordExp':
      return e.fields.every((f) => nonexpansive(c, f.exp));
    case 'AnnotExp':
      return nonexpansive(c, e.exp);
    case 'AppExp': {
      const fn = e.fn.kind === 'AnnotExp' ? e.fn.exp : e.fn;
      return fn.kind === 'VarExp' && isConstructor(c, fn.name) && nonexpansive(c, e.arg);
    }
    case 'InfixAppExp':
      return isConstructor(c, e.op) && nonexpansive(c, e.left) && nonexpansive(c, e.right);
    default:
      return false;
  }
}

function isConstructor(c: DecContext, id: LongId): boolean {
  if (id.name === 'ref' && id.qualifiers.length === 0) return false;
  try {
    return c.resolve(id).kind !== 'var';
  } catch (e) {
    if (e instanceof Unsure) return false;
    throw e;
  }
}

function valueRestriction(c: DecContext): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const b of exportedValBinds(c.dec)) {
    if (b.rec) continue;
    const expansive = !nonexpansive(c, b.exp);
    // SML/NJ makes nothing a val binds polymorphic when its pattern can fail to
    // match (val SOME x = SOME []), even for a value.
    const refutable = !expansive && bindingCanFail(c, b);
    if (!expansive && !refutable) continue;
    // One warning for each name whose type has type variables no earlier name of the
    // binding had (SML/NJ fixes each variable once): (r, s) = (ref [], ref []) gets two,
    // two names for one ref one.
    const env = c.envFree();
    const seen = new Set<TyVarId>();
    const found: { name: string; type: Type; free: TyVarId[]; at: AnyNode }[] = [];
    forEachNode(b.pat, (n) => {
      const name =
        n.kind === 'VarPat' && n.name.qualifiers.length === 0 && !isConstructor(c, n.name)
          ? n.name.name
          : n.kind === 'AsPat'
            ? n.name.name
            : null;
      if (name === null) return;
      const t0 = c.type(n.id);
      if (!t0) return;
      const t = undummy(t0, c.dummies);
      // For a value, only the placeholders inference gave say the variables stayed ungeneralized.
      // After an error nothing is bound, but a pattern that can fail still keeps its
      // names from being generalized (val [a] = 1: a : ?.X1).
      const free = varsOf(t).filter(
        (v) => !env.has(v) && !c.isError(v) && (expansive || v < 0 || (refutable && c.failed)),
      );
      const fresh = free.filter((v) => !seen.has(v));
      for (const v of free) seen.add(v);
      if (fresh.length > 0) found.push({ name, type: t, free, at: n });
    });
    for (const { name, type, free, at } of found) {
      // The part of the expression this name is bound to: (r, s) = (ref [], ref []).
      const part = matchingPart(c, b.pat, at, b.exp);
      const general = printType(type, { namer: new TypeNamer() });
      const dummy = printType(type, { dummies: new Set(free) });
      const placeholders = [...new Set(dummy.match(/\?\.X\d+/g) ?? [])];
      const simple =
        b.pat.kind === 'VarPat' || (b.pat.kind === 'AnnotPat' && b.pat.pat.kind === 'VarPat');
      const example =
        simple && b.pat.kind === 'VarPat'
          ? `val ${name} : ${printType(instantiateInt(type, free))} = ${oneLine(c.text(b.exp))}`
          : null;
      const why = refutable
        ? `The pattern ${oneLine(c.text(b.pat))} can fail to match, and SML/NJ never makes the names of such a val binding polymorphic, even when the expression is a value, so the type variables in ${general} cannot be generalized. `
        : `Only values can be polymorphic: fn expressions, constants, variables, and constructors, tuples, records or lists made of values. ` +
          (part !== b.exp && !nonexpansive(c, part)
            ? `${name} is bound to ${oneLine(c.text(part))}, which is ${expansiveReason(c, part)}, `
            : `${oneLine(c.text(b.exp))} is ${expansiveReason(c, b.exp)}, `) +
          `so the type variables in ${general} cannot be generalized (the value restriction). `;
      const one = placeholders.length === 1;
      out.push(
        diagnostic(
          'VALUE_RESTRICTION',
          'warning',
          b.span,
          `${name} cannot be polymorphic, so its type ${general} is fixed to ${dummy}`,
          why +
            `At top level SML/NJ replaces them with placeholder types, so ${name} : ${dummy}. ` +
            `${placeholders.join(' and ')} ${one ? 'is a placeholder type' : 'are placeholder types'} that no value has. ` +
            `So a use of ${name} that needs ${one ? placeholders[0] : 'them'} to be int, string or any other ${one ? 'type' : 'types'} is a type error, ` +
            `but a use that works whatever ${one ? `type ${placeholders[0]} is` : 'types they are'}${anyTypeUse(name, dummy)} still type checks. ` +
            (example
              ? `If ${name} should hold values of one type, say so with an annotation, for example ${example}.`
              : `Add a type annotation that fixes the type.`) +
            (type.tag === 'arrow' && b.pat.kind === 'VarPat' && !refutable
              ? ` If ${name} should be polymorphic, make it a function, which is a value: ${etaExpand(c, name, b.exp)}.`
              : ''),
          'type vars not generalized because of\n   value restriction are instantiated to dummy types (X1,X2,...)',
        ),
      );
    }
  }
  return out;
}

/** Whether a val binding's pattern can fail to match (SML/NJ warns "binding not exhaustive"). */
function bindingCanFail(c: DecContext, b: ValBind): boolean {
  try {
    return checkBinding(c, b) !== null;
  } catch (e) {
    if (e instanceof Unsure) return false;
    throw e;
  }
}

/** This declaration's dummy types as type variables again (ids -stamp), to print and count them. */
function undummy(t: Type, stamps: ReadonlySet<number>): Type {
  if (stamps.size === 0) return t;
  const go = (u: Type): Type => {
    switch (u.tag) {
      case 'var':
      case 'rigid':
        return u;
      case 'con':
        if (u.args.length === 0 && u.con.path[0] === '?' && stamps.has(u.con.stamp))
          return { tag: 'var', id: -u.con.stamp, eq: false, overload: null };
        return { ...u, args: u.args.map(go) };
      case 'arrow':
        return { ...u, from: go(u.from), to: go(u.to) };
      case 'record':
        return { ...u, fields: u.fields.map((f) => ({ label: f.label, type: go(f.type) })) };
    }
  };
  return go(t);
}

/** `fun f x = e x`: the usual way to make a partial application polymorphic. */
function etaExpand(c: DecContext, name: string, e: Exp): string {
  const text = oneLine(c.text(e));
  const x =
    ['x', 'y', 'z', 'arg'].find((v) => !new RegExp(`(^|[^\\w'])${v}($|[^\\w'])`).test(text)) ??
    'arg';
  const fn = e.kind === 'AppExp' || isAtomicExp(e) ? text : `(${text})`;
  return `fun ${name} ${x} = ${fn} ${x}`;
}

function isAtomicExp(e: Exp): boolean {
  return [
    'ConstExp',
    'VarExp',
    'TupleExp',
    'RecordExp',
    'ListExp',
    'SelectorExp',
    'SeqExp',
    'LetExp',
  ].includes(e.kind);
}

/**
 * The part of `exp` that the pattern piece `at` of `pat` matches, following
 * tuple components and record fields written in both; `exp` itself when the
 * shapes part.
 */
function matchingPart(c: DecContext, pat: Pat, at: AnyNode, exp: Exp): Exp {
  // The tuple components and record fields from pat down to at.
  const pathTo = (p: Pat): (number | string)[] | null => {
    if (p.id === at.id) return [];
    switch (p.kind) {
      case 'TuplePat':
        for (const [i, q] of p.elems.entries()) {
          const r = pathTo(q);
          if (r) return [i, ...r];
        }
        return null;
      case 'RecordPat':
        for (const f of p.fields) {
          const r = pathTo(f.pat);
          if (r) return [f.label.name, ...r];
        }
        return null;
      case 'AnnotPat':
        return pathTo(p.pat);
      case 'AsPat':
        return pathTo(p.pat);
      default:
        return null;
    }
  };
  void c;
  const steps = pathTo(pat);
  if (!steps) return exp;
  let e: Exp = exp;
  for (const s of steps) {
    const inner: Exp = e.kind === 'AnnotExp' ? e.exp : e;
    const next =
      typeof s === 'number'
        ? inner.kind === 'TupleExp'
          ? inner.elems[s]
          : undefined
        : inner.kind === 'RecordExp'
          ? inner.fields.find((f) => f.label.name === s)?.exp
          : undefined;
    if (!next) return e;
    e = next;
  }
  return e;
}

function expansiveReason(c: DecContext, e: Exp): string {
  switch (e.kind) {
    case 'AppExp':
    case 'InfixAppExp':
      return 'a function application, not a value';
    case 'LetExp':
      return 'a let expression, not a value';
    case 'IfExp':
      return 'an if expression, not a value';
    case 'CaseExp':
      return 'a case expression, not a value';
    case 'SeqExp':
      return 'a sequence of expressions, not a value';
    case 'RaiseExp':
      return 'a raise expression, not a value';
    case 'HandleExp':
      return 'a handle expression, not a value';
    case 'AnnotExp':
      return expansiveReason(c, e.exp);
    case 'TupleExp':
    case 'ListExp': {
      const inner = e.elems.find((x) => !nonexpansive(c, x));
      return inner
        ? `built from ${oneLine(c.text(inner))}, which is ${expansiveReason(c, inner)}`
        : 'not a value';
    }
    case 'RecordExp': {
      const inner = e.fields.find((f) => !nonexpansive(c, f.exp));
      return inner
        ? `built from ${oneLine(c.text(inner.exp))}, which is ${expansiveReason(c, inner.exp)}`
        : 'not a value';
    }
    default:
      return 'not a value';
  }
}

function instantiateInt(t: Type, vars: readonly TyVarId[]): Type {
  const INT: Type = {
    tag: 'con',
    con: { name: 'int', stamp: 1, arity: 0, path: [], equality: 'always' },
    args: [],
  };
  const go = (u: Type): Type => {
    switch (u.tag) {
      case 'var':
        return vars.includes(u.id) ? INT : u;
      case 'rigid':
        return u;
      case 'con':
        return { ...u, args: u.args.map(go) };
      case 'arrow':
        return { ...u, from: go(u.from), to: go(u.to) };
      case 'record':
        return { ...u, fields: u.fields.map((f) => ({ label: f.label, type: go(f.type) })) };
    }
  };
  return go(t);
}

// ---------------------------------------------------------------------------
// Polymorphic equality
// ---------------------------------------------------------------------------

/** Why SML/NJ compiles `=` at a type to its general polyEqual. */
export type PolyCause =
  /** A type variable: the type is not known when the code is compiled. */
  | { readonly kind: 'unknown' }
  /** Arrays and vectors are always compared by polyEqual. */
  | { readonly kind: 'array'; readonly name: string }
  /** A datatype with a single constructor that carries a value. */
  | { readonly kind: 'single'; readonly name: string }
  /** A recursive datatype at a type that is not fully known. */
  | { readonly kind: 'recursive'; readonly name: string }
  /** A Basis type SML/NJ represents in a way its = calls polyEqual for (Time.time). */
  | { readonly kind: 'basis'; readonly name: string };

/**
 * Abstract Basis types whose values SML/NJ 110.99.3 compares with polyEqual,
 * measured (fun f (x : Random.rand) = x = x warns). Random.rand is a datatype
 * with one constructor (smlnj-lib/Util/random.sml); the others are abstract.
 */
const POLY_EQUAL_BASIS = new Map<string, 'single' | 'basis'>([
  ['Random.rand', 'single'],
  ['Time.time', 'basis'],
  ['Date.date', 'basis'],
  ['Word8Vector.vector', 'basis'],
  ['CharArray.array', 'basis'],
  ['Word8Array.array', 'basis'],
  ['Array2.array', 'basis'],
]);

/** A datatype's constructors, with the argument type of each (null for a constant). */
export interface DataInfo {
  readonly cons: readonly { readonly name: string; readonly scheme: Scheme }[];
}

/**
 * Whether (and why) SML/NJ 110.99.3 compiles `=` at type `t` to its general
 * polyEqual, measured on 110.99.3 (packages/engine/test/explain/warnings.test.ts):
 * SML/NJ builds an equality test for the type, and falls back to polyEqual
 * when it meets a type variable, an array or a vector, a datatype with a
 * single value-carrying constructor (`datatype t = A of int`), or a
 * recursive datatype (list included) at a type with type variables
 * (`''a ref list`, though not `''a ref option`). A ref is compared by
 * address whatever its contents; primitive types, tuples and records
 * component by component; other datatypes constructor by constructor.
 */
export function polyEqualCause(
  t: Type,
  data: (con: TyCon) => DataInfo | null,
  entered: ReadonlySet<number> = new Set(),
): PolyCause | null {
  switch (t.tag) {
    case 'var':
      return t.overload === null ? { kind: 'unknown' } : null;
    case 'rigid':
      return { kind: 'unknown' };
    case 'arrow':
      return null;
    case 'record':
      for (const f of t.fields) {
        const r = polyEqualCause(f.type, data, entered);
        if (r) return r;
      }
      return null;
    case 'con': {
      const stamp = t.con.stamp;
      if (stamp === TYCONS.ref.stamp) return null;
      if (stamp === TYCONS.array.stamp || stamp === TYCONS.vector.stamp)
        return { kind: 'array', name: t.con.name };
      const info = data(t.con);
      const known = POLY_EQUAL_BASIS.get([...t.con.path, t.con.name].join('.'));
      if (!info && known) return { kind: known, name: [...t.con.path, t.con.name].join('.') };
      // A functor parameter promises equality but supplies its implementation later.
      if (info?.cons.length === 0) return { kind: 'unknown' };
      if (!info) {
        // A primitive or abstract type: only its arguments can be unknown.
        if (t.args.length === 0) return null;
        return t.args.some((a) => varsOf(a).length > 0 || hasRigid(a)) ? { kind: 'unknown' } : null;
      }
      const name = printType(t, { namer: new TypeNamer() });
      if (info.cons.length === 1 && info.cons[0]!.scheme.body.tag === 'arrow')
        return { kind: 'single', name };
      if (entered.has(stamp))
        return varsOf(t).length > 0 || hasRigid(t) ? { kind: 'recursive', name } : null;
      const inner = new Set(entered).add(stamp);
      for (const c of info.cons) {
        const arg = constructorArg(c.scheme, t);
        const r = arg ? polyEqualCause(arg, data, inner) : null;
        if (r) return r;
      }
      return null;
    }
  }
}

/** The argument type of constructor `scheme` at the datatype instance `t`, or null. */
function constructorArg(scheme: Scheme, t: Type & { tag: 'con' }): Type | null {
  const body = scheme.body;
  if (body.tag !== 'arrow' || body.to.tag !== 'con') return null;
  const map = new Map<TyVarId, Type>();
  body.to.args.forEach((a, i) => {
    if (a.tag === 'var' && t.args[i]) map.set(a.id, t.args[i]!);
  });
  const go = (u: Type): Type => {
    switch (u.tag) {
      case 'var':
        return map.get(u.id) ?? u;
      case 'rigid':
        return u;
      case 'con':
        return { ...u, args: u.args.map(go) };
      case 'arrow':
        return { ...u, from: go(u.from), to: go(u.to) };
      case 'record':
        return { ...u, fields: u.fields.map((f) => ({ label: f.label, type: go(f.type) })) };
    }
  };
  return go(body.from);
}

/** Whether SML/NJ compiles `=` at this type to polyEqual, knowing only the Basis's datatypes. */
export function needsPolyEqual(t: Type): boolean {
  return polyEqualCause(t, basisData) !== null;
}

function basisData(con: TyCon): DataInfo | null {
  if (con.stamp === TYCONS.list.stamp) return dataIn(TOP_ENV(), con);
  if (con.stamp === TYCONS.option.stamp) return dataIn(TOP_ENV(), con);
  return null;
}

let topEnv: Env | null = null;
function TOP_ENV(): Env {
  topEnv ??= initialEnv();
  return topEnv;
}

/** The datatype `con` names, if `env` (or a structure in it) declares it. */
function dataIn(env: StructureEnv, con: TyCon, depth = 0): DataInfo | null {
  if (depth > 8) return null;
  for (const tb of env.types.values()) {
    if (tb.tycon?.stamp !== con.stamp || tb.constructors.length === 0) continue;
    const cons = tb.constructors
      .map((n) => ({ name: n, scheme: env.values.get(n)?.scheme }))
      .filter((x): x is { name: string; scheme: Scheme } => !!x.scheme);
    return cons.length === tb.constructors.length ? { cons } : null;
  }
  for (const s of env.structures.values()) {
    const r = dataIn(s, con, depth + 1);
    if (r) return r;
  }
  return null;
}

function hasRigid(t: Type): boolean {
  switch (t.tag) {
    case 'rigid':
      return true;
    case 'var':
      return false;
    case 'con':
      return t.args.some(hasRigid);
    case 'arrow':
      return hasRigid(t.from) || hasRigid(t.to);
    case 'record':
      return t.fields.some((f) => hasRigid(f.type));
  }
}

/** The equality operator a use of `id` stands for: = or <> itself, or a name bound to it. */
function equalityName(c: DecContext, id: LongId, depth = 0): '=' | '<>' | null {
  if (depth > 10) return null;
  const b = c.names.lookup(id);
  if (!b || (b.kind === 'env' && b.value.origin === null))
    return id.qualifiers.length === 0 && (id.name === '=' || id.name === '<>') ? id.name : null;
  if (b.kind === 'env' && b.value.origin !== null) return c.aliasAt(b.value.origin, depth + 1);
  if (b.kind === 'var') return c.localAlias(id, depth + 1);
  return null;
}

function polyEqual(c: DecContext): Diagnostic[] {
  const out: Diagnostic[] = [];
  const data = (con: TyCon) => c.datatype(con);
  c.each((n) => {
    let t: Type | null = null;
    let span: Span | null = null;
    let op: '=' | '<>' | null = null;
    let other: Exp | null = null;
    let alias: string | null = null;
    if (n.kind === 'InfixAppExp' && (op = equalityName(c, n.op))) {
      t = c.type(n.left.id) ?? c.type(n.right.id);
      // SML/NJ points at `=` itself, and at the whole of `<>`.
      span = op === '=' ? { start: n.op.span.start, end: n.op.span.start } : n.op.span;
      other = isEmptyList(c, n.right) ? n.left : isEmptyList(c, n.left) ? n.right : null;
      if (n.op.name !== '=' && n.op.name !== '<>') alias = n.op.name;
    } else if (n.kind === 'VarExp' && (op = equalityName(c, n.name))) {
      const f = c.type(n.id);
      if (f?.tag === 'arrow')
        t = f.from.tag === 'record' && f.from.fields[0] ? f.from.fields[0].type : f.from;
      span = n.span;
      if (n.name.name !== '=' && n.name.name !== '<>')
        alias = [...n.name.qualifiers, n.name.name].join('.');
    }
    if (!t || !span || !op) return;
    const cause = polyEqualCause(t, data);
    if (!cause) return;
    const ty = printType(t, { namer: new TypeNamer() });
    const fixed = instantiateInt(t, varsOf(t));
    const fixedText = printType(fixed);
    const what = alias
      ? `${alias} is ${op} under another name, so this use of it compares values of type ${ty}.`
      : `This ${op} compares values of type ${ty}.`;
    let why: string;
    switch (cause.kind) {
      case 'unknown':
        why = `That type is not fully known here, so SML/NJ cannot pick a specific equality test and calls the general one (polyEqual).`;
        break;
      case 'array':
        why = `SML/NJ compares ${cause.name === 'array' ? 'arrays' : 'vectors'} with its general equality test (polyEqual), whatever their element type.`;
        break;
      case 'single':
        why = `SML/NJ compares values of ${cause.name}, a datatype with a single constructor that carries a value, with its general equality test (polyEqual).`;
        break;
      case 'recursive':
        why = `${cause.name} is a recursive datatype at a type that is not fully known here, so SML/NJ calls its general equality test (polyEqual).`;
        break;
      case 'basis':
        why = `SML/NJ compares values of ${cause.name} with its general equality test (polyEqual).`;
        break;
    }
    const removable =
      (cause.kind === 'unknown' || cause.kind === 'recursive') &&
      fixedText !== ty &&
      polyEqualCause(fixed, data) === null;
    const hint = other
      ? `To test for the empty list, use pattern matching (case ${oneLine(c.text(other))} of [] => ... | _ :: _ => ...) or null ${atomic(oneLine(c.text(other)))}.`
      : removable
        ? `A type annotation that fixes the type (for example ${fixedText} instead of ${ty}) removes it.`
        : cause.kind === 'unknown' || cause.kind === 'recursive'
          ? `Here that is expected: the code works for every equality type ${ty}, so nothing needs to change.`
          : 'No annotation removes it, and nothing needs to change.';
    out.push(
      diagnostic(
        'POLY_EQUAL',
        'warning',
        span,
        alias
          ? `This use of ${alias} compares values of type ${ty}, so SML/NJ uses its general equality test`
          : `This ${op} compares values of type ${ty}, so SML/NJ uses its general equality test`,
        `${what} ${why} This is only a warning: the code works. ${hint}`,
        'calling polyEqual',
      ),
    );
  });
  return out;
}

function isEmptyList(c: DecContext, e: Exp): boolean {
  if (e.kind === 'ListExp') return e.elems.length === 0;
  return e.kind === 'VarExp' && e.name.name === 'nil' && isConstructor(c, e.name);
}

// ---------------------------------------------------------------------------

function diagnostic(
  code: Diagnostic['code'],
  severity: Diagnostic['severity'],
  span: Span,
  message: string,
  detail: string,
  smlnjMessage: string,
): Diagnostic {
  return {
    severity,
    phase: 'type',
    code,
    span,
    message,
    detail,
    conflict: null,
    suspects: [],
    fixes: [],
    traceRef: null,
    smlnjMessage,
  };
}
