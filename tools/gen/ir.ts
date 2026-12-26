/**
 * The small core-SML language the random program generator produces, and its
 * printer. Expressions carry no types: the generator uses types only to make
 * programs plausible, and SML/NJ decides what they mean.
 */

export type Ty =
  | { readonly k: 'int' }
  | { readonly k: 'bool' }
  | { readonly k: 'string' }
  | { readonly k: 'real' }
  /** An abstract type parameter of the function being generated ('a, 'b, ...). */
  | { readonly k: 'var'; readonly id: number }
  | { readonly k: 'list'; readonly of: Ty }
  | { readonly k: 'option'; readonly of: Ty }
  | { readonly k: 'tuple'; readonly elems: readonly Ty[] }
  | { readonly k: 'arrow'; readonly from: Ty; readonly to: Ty };

export type Pat =
  | { readonly k: 'var'; readonly name: string }
  | { readonly k: 'wild' }
  | { readonly k: 'int'; readonly v: number }
  | { readonly k: 'tuple'; readonly elems: readonly Pat[] }
  | { readonly k: 'nil' }
  | { readonly k: 'cons'; readonly hd: Pat; readonly tl: Pat }
  | { readonly k: 'none' }
  | { readonly k: 'some'; readonly p: Pat }
  | { readonly k: 'annot'; readonly p: Pat; readonly ty: Ty };

export type Expr =
  | { readonly k: 'int'; readonly v: number }
  | { readonly k: 'real'; readonly v: number }
  | { readonly k: 'bool'; readonly v: boolean }
  | { readonly k: 'string'; readonly v: string }
  | { readonly k: 'var'; readonly name: string }
  | { readonly k: 'app'; readonly fn: Expr; readonly arg: Expr }
  | { readonly k: 'binop'; readonly op: string; readonly l: Expr; readonly r: Expr }
  | { readonly k: 'if'; readonly c: Expr; readonly t: Expr; readonly e: Expr }
  | { readonly k: 'tuple'; readonly elems: readonly Expr[] }
  | { readonly k: 'list'; readonly elems: readonly Expr[] }
  | { readonly k: 'fn'; readonly param: Pat; readonly body: Expr }
  | { readonly k: 'let'; readonly decs: readonly Dec[]; readonly body: Expr }
  | { readonly k: 'case'; readonly scrut: Expr; readonly rules: readonly (readonly [Pat, Expr])[] }
  | { readonly k: 'annot'; readonly e: Expr; readonly ty: Ty };

export type Dec =
  | { readonly k: 'val'; readonly pat: Pat; readonly e: Expr }
  | {
      readonly k: 'fun';
      readonly name: string;
      /** Curried parameters; each is one pattern. */
      readonly params: readonly Pat[];
      readonly result: Ty | null;
      readonly body: Expr;
    };

export interface Program {
  /** Unique prefix of every top-level name, so programs can share one SML/NJ session. */
  readonly prefix: string;
  readonly decs: readonly Dec[];
  /** Whether the generator meant the program to be ill-typed (SML/NJ decides). */
  readonly mutated: boolean;
  /** In ill mode, where the generator put the deliberate error. */
  readonly note?: string;
}

const tyvarName = (id: number) => "'" + String.fromCharCode(97 + (id % 26)) + (id >= 26 ? id : '');

export function printTy(t: Ty): string {
  const atom = (u: Ty) => (u.k === 'arrow' || u.k === 'tuple' ? `(${printTy(u)})` : printTy(u));
  switch (t.k) {
    case 'int':
    case 'bool':
    case 'string':
    case 'real':
      return t.k;
    case 'var':
      return tyvarName(t.id);
    case 'list':
      return `${atom(t.of)} list`;
    case 'option':
      return `${atom(t.of)} option`;
    case 'tuple':
      return t.elems.map(atom).join(' * ');
    case 'arrow':
      return `${t.from.k === 'arrow' ? `(${printTy(t.from)})` : printTy(t.from)} -> ${printTy(t.to)}`;
  }
}

const smlInt = (n: number) => (n < 0 ? `~${-n}` : String(n));
const smlReal = (x: number) => {
  const s = Math.abs(x).toFixed(1);
  return x < 0 ? `~${s}` : s;
};

export function printPat(p: Pat): string {
  switch (p.k) {
    case 'var':
      return p.name;
    case 'wild':
      return '_';
    case 'int':
      return smlInt(p.v);
    case 'tuple':
      return `(${p.elems.map(printPat).join(', ')})`;
    case 'nil':
      return '[]';
    case 'cons':
      return `(${printPat(p.hd)} :: ${printPat(p.tl)})`;
    case 'none':
      return 'NONE';
    case 'some':
      return `(SOME ${printPat(p.p)})`;
    case 'annot':
      return `(${printPat(p.p)} : ${printTy(p.ty)})`;
  }
}

function isAtomic(e: Expr): boolean {
  return (
    e.k === 'int' ||
    e.k === 'real' ||
    e.k === 'bool' ||
    e.k === 'string' ||
    e.k === 'var' ||
    e.k === 'tuple' ||
    e.k === 'list'
  );
}

/** Print an expression; compound subexpressions are parenthesized, so precedence never matters. */
export function printExpr(e: Expr): string {
  const atom = (x: Expr) =>
    isAtomic(x) && !(x.k === 'int' && x.v < 0) ? printExpr(x) : `(${printExpr(x)})`;
  // Inside if, tuples, lists and let bodies only open-ended forms need parentheses.
  const inner = (x: Expr) =>
    x.k === 'fn' || x.k === 'case' || x.k === 'if' || x.k === 'annot'
      ? `(${printExpr(x)})`
      : printExpr(x);
  switch (e.k) {
    case 'int':
      return smlInt(e.v);
    case 'real':
      return smlReal(e.v);
    case 'bool':
      return e.v ? 'true' : 'false';
    case 'string':
      return JSON.stringify(e.v);
    case 'var':
      return e.name;
    case 'app':
      // Application is left-associative: f a b needs no parentheses around f a.
      return `${e.fn.k === 'app' ? printExpr(e.fn) : atom(e.fn)} ${atom(e.arg)}`;
    case 'binop':
      return `${atom(e.l)} ${e.op} ${atom(e.r)}`;
    case 'if':
      return `if ${inner(e.c)} then ${inner(e.t)} else ${inner(e.e)}`;
    case 'tuple':
      return `(${e.elems.map(inner).join(', ')})`;
    case 'list':
      return `[${e.elems.map(inner).join(', ')}]`;
    case 'fn':
      return `fn ${printPat(e.param)} => ${printExpr(e.body)}`;
    case 'let':
      return `let ${e.decs.map(printDec).join(' ')} in ${inner(e.body)} end`;
    case 'case':
      return `case ${inner(e.scrut)} of ${e.rules
        .map(([p, b]) => `${printPat(p)} => ${atom(b)}`)
        .join(' | ')}`;
    case 'annot':
      return `${atom(e.e)} : ${printTy(e.ty)}`;
  }
}

export function printDec(d: Dec): string {
  switch (d.k) {
    case 'val':
      return `val ${printPat(d.pat)} = ${printExpr(d.e)}`;
    case 'fun': {
      const params = d.params.map(printPat);
      const result = d.result ? ` : ${printTy(d.result)}` : '';
      return `fun ${d.name} ${params.join(' ')}${result} = ${printExpr(d.body)}`;
    }
  }
}

/** The program as SML source: one top-level declaration per line, each ending with `;`. */
export function printProgram(p: Program): string {
  return p.decs.map((d) => printDec(d) + ';\n').join('');
}
