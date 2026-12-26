/**
 * Syntactic questions inference asks about the AST: is an expression a value
 * (non-expansive), which explicit type variables a declaration scopes, what
 * type a literal has.
 */
import type { Exp, LongId, Pat, SCon, TyExp } from '../contracts/ast.js';
import type { Type } from '../contracts/types.js';
import { charType, intType, realType, stringType, wordType } from '../types/builtins.js';

export function literalType(c: SCon): Type {
  switch (c.type) {
    case 'int':
      return intType;
    case 'word':
      return wordType;
    case 'real':
      return realType;
    case 'string':
      return stringType;
    case 'char':
      return charType;
  }
}

/**
 * Non-expansive expressions (Definition, section 4.7): only these may be
 * generalized (the value restriction). `isCon` says whether a long identifier
 * is a value or exception constructor other than `ref`.
 */
export function isNonExpansive(e: Exp, isCon: (id: LongId) => boolean): boolean {
  switch (e.kind) {
    case 'ConstExp':
    case 'VarExp':
    case 'FnExp':
    case 'SelectorExp':
      return true;
    case 'TupleExp':
    case 'ListExp':
      return e.elems.every((x) => isNonExpansive(x, isCon));
    case 'RecordExp':
      return e.fields.every((f) => isNonExpansive(f.exp, isCon));
    case 'AnnotExp':
      return isNonExpansive(e.exp, isCon);
    case 'AppExp': {
      let fn = e.fn;
      while (fn.kind === 'AnnotExp') fn = fn.exp;
      return fn.kind === 'VarExp' && isCon(fn.name) && isNonExpansive(e.arg, isCon);
    }
    case 'InfixAppExp':
      return isCon(e.op) && isNonExpansive(e.left, isCon) && isNonExpansive(e.right, isCon);
    default:
      return false;
  }
}

/**
 * Declarations that scope their own type variables: value declarations, and
 * type declarations (their variables are parameters).
 */
const NESTED_DECS = new Set([
  'ValDec',
  'FunDec',
  'TypeDec',
  'DatatypeDec',
  'DatatypeReplDec',
  'AbstypeDec',
]);

/**
 * Explicit type variables occurring unguarded in a value declaration's
 * bindings: in its patterns, annotations and expressions, and in exceptions
 * declared inside it (`fun f x = let exception E of 'a in ... end`), but not
 * inside a nested value declaration (those scope their own). Names in order
 * of appearance.
 */
export function unguardedTyvars(root: unknown): string[] {
  const out: string[] = [];
  const go = (x: unknown): void => {
    if (Array.isArray(x)) {
      for (const y of x) go(y);
      return;
    }
    if (typeof x !== 'object' || x === null) return;
    const kind = (x as { kind?: unknown }).kind;
    if (kind === 'TyVarExp') {
      const name = (x as { name: string }).name;
      if (!out.includes(name)) out.push(name);
      return;
    }
    if (typeof kind === 'string' && NESTED_DECS.has(kind)) return;
    for (const [key, value] of Object.entries(x)) if (key !== 'span') go(value);
  };
  go(root);
  return out;
}

/** Type variables named in a type expression (for datatype/type parameter checks). */
export function tyvarsOfTy(t: TyExp, acc: string[] = []): string[] {
  switch (t.kind) {
    case 'TyVarExp':
      if (!acc.includes(t.name)) acc.push(t.name);
      break;
    case 'TyConExp':
      for (const a of t.args) tyvarsOfTy(a, acc);
      break;
    case 'TupleTyExp':
      for (const a of t.elems) tyvarsOfTy(a, acc);
      break;
    case 'RecordTyExp':
      for (const f of t.fields) tyvarsOfTy(f.ty, acc);
      break;
    case 'ArrowTyExp':
      tyvarsOfTy(t.from, acc);
      tyvarsOfTy(t.to, acc);
      break;
  }
  return acc;
}

/** Strip annotations and `as`-less wrappers to see whether a pattern is a plain variable. */
export function simpleVarPat(p: Pat): { pat: Pat; ty: TyExp | null } | null {
  if (p.kind === 'VarPat' && p.name.qualifiers.length === 0) return { pat: p, ty: null };
  if (p.kind === 'AnnotPat' && p.pat.kind === 'VarPat' && p.pat.name.qualifiers.length === 0)
    return { pat: p.pat, ty: p.ty };
  return null;
}
