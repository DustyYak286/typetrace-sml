/**
 * Plain-English pieces for messages: types with articles ("an int",
 * "a string list"), plurals ("strings"), and short descriptions of what
 * operators and Basis functions do. Messages are for students, so the
 * wording is plain: short sentences, types written as SML writes
 * them.
 */
import { isTupleRecord, type Type } from '../contracts/types.js';
import { printType, type TypeNamer } from '../types/print.js';

/** Print a type, sharing a namer when given so 'a stays 'a across a message. */
export function show(t: Type, namer?: TypeNamer): string {
  return namer ? printType(t, { namer }) : printType(t);
}

const VOWEL_SOUND = /^[aeiou]/i;

/** "an int", "a string list", "a function of type int -> int", "a pair of type int * string". */
export function aType(t: Type, namer?: TypeNamer): string {
  const printed = show(t, namer);
  switch (t.tag) {
    case 'arrow':
      return `a function of type ${printed}`;
    case 'record':
      if (t.fields.length === 0) return 'unit, ()';
      if (isTupleRecord(t)) {
        const what = t.fields.length === 2 ? 'a pair' : `a ${t.fields.length}-tuple`;
        return `${what} of type ${printed}`;
      }
      return `a record of type ${printed}`;
    case 'var':
    case 'rigid':
      return `a value of type ${printed}`;
    case 'con': {
      // 'a list is "a list": unknown element types add nothing to the sentence.
      const name =
        t.args.length > 0 && t.args.every((a) => a.tag === 'var')
          ? (printed.split(/\s+/).pop() ?? printed)
          : printed;
      return `${VOWEL_SOUND.test(name) ? 'an' : 'a'} ${name}`;
    }
  }
}

/** "ints", "strings", "values of type int list", "functions of type int -> int". */
export function typePlural(t: Type, namer?: TypeNamer): string {
  const printed = show(t, namer);
  switch (t.tag) {
    case 'arrow':
      return `functions of type ${printed}`;
    case 'record':
      if (t.fields.length === 0) return 'unit';
      if (isTupleRecord(t))
        return `${t.fields.length === 2 ? 'pairs' : 'tuples'} of type ${printed}`;
      return `records of type ${printed}`;
    case 'var':
    case 'rigid':
      return `values of type ${printed}`;
    case 'con':
      // "ints" and "strings" read naturally (the reference fixture says "written for strings");
      // other type names are never pluralized: "values of type Token.token", not "Token.tokens".
      if (t.con.path.length === 0 && t.args.length === 0 && PLURAL_BASE.has(t.con.name))
        return `${printed}s`;
      // "int lists", "string options"; "lists" when the element type is unknown.
      if (t.con.path.length === 0 && PLURAL_WRAP.has(t.con.name) && t.args.length === 1) {
        const a = t.args[0]!;
        if (a.tag === 'var') return `${t.con.name}s`;
        if (a.tag === 'con' && a.args.length === 0 && PLURAL_BASE.has(a.con.name))
          return `${printed}s`;
      }
      return `values of type ${printed}`;
  }
}

const PLURAL_BASE = new Set(['int', 'string', 'real', 'char', 'bool', 'word']);
const PLURAL_WRAP = new Set(['list', 'option', 'ref']);

/**
 * Code on one line, for a sentence or a title: each run of spaces and line
 * breaks becomes one space, except inside string and character literals,
 * which are kept exactly as written ("a  b" stays "a  b").
 */
export function oneLineCode(text: string): string {
  let out = '';
  let i = 0;
  let depth = 0;
  while (i < text.length) {
    const ch = text[i]!;
    if (depth === 0 && ch === '"') {
      // A string literal, verbatim to its closing quote (\" and gaps \  \ are inside it).
      let j = i + 1;
      while (j < text.length && text[j] !== '"') {
        if (text[j] === '\\') {
          j++;
          if (/\s/.test(text[j] ?? '')) while (j < text.length && text[j] !== '\\') j++;
        }
        j++;
      }
      out += text.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if (ch === '(' && text[i + 1] === '*') {
      depth++;
      out += '(*';
      i += 2;
      continue;
    }
    if (depth > 0 && ch === '*' && text[i + 1] === ')') {
      depth--;
      out += '*)';
      i += 2;
      continue;
    }
    if (/\s/.test(ch)) {
      while (i < text.length && /\s/.test(text[i]!)) i++;
      out += ' ';
      continue;
    }
    out += ch;
    i++;
  }
  return out.trim();
}

/** A short source excerpt for a sentence: the text itself if short, else a cut version. */
export function excerpt(text: string, max = 40): string {
  const oneLine = oneLineCode(text);
  if (oneLine.length <= max) return oneLine;
  return `${oneLine.slice(0, max - 3).trimEnd()}...`;
}

/** Ordinal words for argument positions: first, second, ... */
export function ordinal(n: number): string {
  const words = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth'];
  return words[n - 1] ?? `${n}th`;
}

/**
 * What an infix operator needs, as a fact: "^ joins two strings". The
 * operator's instantiated type decides the wording for overloaded ones.
 */
export function operatorFact(op: string, domain: Type | null, namer?: TypeNamer): string {
  const elem =
    domain && domain.tag === 'record' && isTupleRecord(domain) ? domain.fields[0]?.type : null;
  const at = elem && elem.tag === 'con' ? typePlural(elem, namer) : null;
  switch (op) {
    case '^':
      return '^ joins two strings';
    case '@':
      return '@ appends two lists';
    case '::':
      return ':: puts an element in front of a list of elements of the same type';
    // At a type outside the operator's class (+ on strings) it is only used there.
    case '+':
    case '-':
    case '*':
      return at
        ? `${op} ${inClass(elem, ['int', 'real', 'word']) ? 'here works on' : 'is used here on'} two ${at}`
        : `${op} works on two numbers of the same type`;
    case 'div':
    case 'mod':
      return at
        ? `${op} ${inClass(elem, ['int', 'word']) ? 'here works on' : 'is used here on'} two ${at}`
        : `${op} works on two ints or two words`;
    case '/':
      return '/ divides two reals';
    case '=':
    case '<>':
      return `${op} compares two values of the same type, which must allow equality`;
    case '<':
    case '>':
    case '<=':
    case '>=':
      return `${op} compares two values of the same type`;
    case 'o':
      return 'o composes two functions';
    case ':=':
      return ':= stores a value in a ref of the same type';
    case 'before':
      return 'before needs unit on its right';
    default:
      return domain ? `${op} takes ${aType(domain, namer)}` : `${op} is an operator`;
  }
}

/**
 * "here works on", or "is used here on" for the Basis's overloaded arithmetic at a type
 * it is not defined at (+ on strings: + never works on strings).
 */
export function worksOn(op: string, t: Type): string {
  const cls = ARITH_CLASS[op];
  const elem = t.tag === 'record' && isTupleRecord(t) ? t.fields[0]?.type : t;
  return cls && !inClass(elem, cls) && elem?.tag === 'con' ? 'is used here on' : 'here works on';
}

const ARITH_CLASS: Readonly<Record<string, readonly string[]>> = {
  '+': ['int', 'real', 'word'],
  '-': ['int', 'real', 'word'],
  '*': ['int', 'real', 'word'],
  div: ['int', 'word'],
  mod: ['int', 'word'],
};

/** Whether `t` is one of the types an overloaded operator is defined at (Int64.int too). */
function inClass(t: Type | null | undefined, names: readonly string[]): boolean {
  return !!t && t.tag === 'con' && t.args.length === 0 && names.includes(t.con.name);
}

/** "joins x with "!" using ^": what the code does with an operator, for summaries. */
export function operatorAction(op: string, left: string, right: string): string {
  switch (op) {
    case '^':
      return `joins ${left} with ${right} using ^`;
    case '@':
      return `appends ${left} and ${right} using @`;
    case '::':
      return `puts ${left} in front of ${right} using ::`;
    case '+':
      return `adds ${left} and ${right}`;
    case '-':
      return `subtracts ${right} from ${left}`;
    case '*':
      return `multiplies ${left} by ${right}`;
    case '/':
    case 'div':
      return `divides ${left} by ${right} using ${op}`;
    case 'mod':
      return `takes the remainder of ${left} divided by ${right}`;
    case '=':
    case '<>':
    case '<':
    case '>':
    case '<=':
    case '>=':
      return `compares ${left} with ${right} using ${op}`;
    case 'o':
      return `composes ${left} with ${right}`;
    case ':=':
      return `stores ${right} in ${left}`;
    default:
      return `applies ${op} to ${left} and ${right}`;
  }
}

/** One-line descriptions of common Basis functions, keyed by (qualified) name. */
const BASIS_FACTS: Readonly<Record<string, string>> = {
  'Int.toString': 'Int.toString turns an int into a string',
  'Real.toString': 'Real.toString turns a real into a string',
  'Bool.toString': 'Bool.toString turns a bool into a string',
  'Char.toString': 'Char.toString turns a char into a string',
  'Int.fromString': 'Int.fromString reads an int option from a string',
  'Real.fromInt': 'Real.fromInt turns an int into a real',
  real: 'real turns an int into a real',
  floor: 'floor turns a real into an int',
  ceil: 'ceil turns a real into an int',
  round: 'round turns a real into an int',
  trunc: 'trunc turns a real into an int',
  size: 'size takes a string',
  'String.size': 'String.size takes a string',
  length: 'length takes a list',
  'List.length': 'List.length takes a list',
  print: 'print takes a string',
  not: 'not takes a bool',
  str: 'str turns a char into a string',
  explode: 'explode turns a string into a char list',
  'String.explode': 'String.explode turns a string into a char list',
  implode: 'implode turns a char list into a string',
  'String.implode': 'String.implode turns a char list into a string',
  ord: 'ord turns a char into an int',
  chr: 'chr turns an int into a char',
  hd: 'hd takes a list and returns its first element',
  tl: 'tl takes a list and returns the rest of it',
  null: 'null takes a list',
  rev: 'rev takes a list',
  concat: 'concat takes a list of strings',
  'String.concat': 'String.concat takes a list of strings',
  valOf: 'valOf takes an option',
  isSome: 'isSome takes an option',
  SOME: 'SOME wraps a value in an option',
  ref: 'ref makes a ref cell',
  '!': '! reads a ref cell',
  map: 'map takes a function and then a list',
  'List.map': 'List.map takes a function and then a list',
  foldl: 'foldl takes a function on pairs, then the start value, then the list',
  foldr: 'foldr takes a function on pairs, then the start value, then the list',
  'List.foldl': 'List.foldl takes a function on pairs, then the start value, then the list',
  'List.foldr': 'List.foldr takes a function on pairs, then the start value, then the list',
  'List.filter': 'List.filter takes a function returning bool, then a list',
  'Real.==': 'Real.== compares two reals',
};

export function basisFact(name: string): string | null {
  return BASIS_FACTS[name] ?? null;
}

/** How a literal's spelling decides its type, contrasted with the type it should have had. */
export function literalReason(text: string, kind: string, contrast: Type | null): string {
  const other = contrast && contrast.tag === 'con' ? contrast.con.name : null;
  switch (kind) {
    case 'int':
      if (other === 'real') return `${text} has no decimal point, so it is an int`;
      if (other === 'string' || other === 'char')
        return `${text} is written without quotes, so it is an int`;
      return `${text} is an int literal`;
    case 'real':
      if (other === 'int') return `${text} has a decimal point, so it is a real`;
      return `${text} is a real literal`;
    case 'string':
      if (other === 'char') return `${text} is in double quotes without #, so it is a string`;
      return `${text} is in double quotes, so it is a string`;
    case 'char':
      if (other === 'string') return `${text} starts with #, so it is a char, not a string`;
      return `${text} is a char literal`;
    case 'word':
      return `${text} starts with 0w, so it is a word`;
    default:
      return `${text} is a literal`;
  }
}
