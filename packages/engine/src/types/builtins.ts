/**
 * Built-in type constructors of the SML Basis. Stamps below 100 are reserved
 * for these; user declarations get stamps from 100 up.
 */
import { con, type TyCon, type Type } from '../contracts/types.js';

const tc = (name: string, stamp: number, arity: number, equality: TyCon['equality']): TyCon => ({
  name,
  stamp,
  arity,
  path: [],
  equality,
});

export const TYCONS = {
  int: tc('int', 1, 0, 'always'),
  real: tc('real', 2, 0, 'never'),
  string: tc('string', 3, 0, 'always'),
  char: tc('char', 4, 0, 'always'),
  word: tc('word', 5, 0, 'always'),
  bool: tc('bool', 6, 0, 'always'),
  list: tc('list', 7, 1, 'ifArgs'),
  option: tc('option', 8, 1, 'ifArgs'),
  order: tc('order', 9, 0, 'always'),
  ref: tc('ref', 10, 1, 'ref'),
  exn: tc('exn', 11, 0, 'never'),
  array: tc('array', 12, 1, 'ref'),
  vector: tc('vector', 13, 1, 'ifArgs'),
  substring: tc('substring', 14, 0, 'never'),
} as const;

/**
 * The integer and word types besides int and word, as SML/NJ (64-bit) has
 * them. Their constructors have no name a program can write: the Basis
 * structures name them through abbreviations (IntInf.int, Word8.word, ...),
 * and SML/NJ prints them as ?.intinf, ?.word8, ... where no abbreviation
 * shows (`IntInf.fromInt 3 + 4 : ?.intinf`).
 */
const hidden = (name: string, stamp: number): TyCon => ({
  name,
  stamp,
  arity: 0,
  path: ['?'],
  equality: 'always',
});

export const NUMERIC_TYCONS = {
  intinf: hidden('intinf', 15),
  int32: hidden('int32', 16),
  int64: hidden('int64', 17),
  word8: hidden('word8', 18),
  word32: hidden('word32', 19),
  word64: hidden('word64', 20),
} as const;

/** All integer types, int first (the default of an integer literal). */
export const INTEGER_TYCONS: readonly TyCon[] = [
  TYCONS.int,
  NUMERIC_TYCONS.intinf,
  NUMERIC_TYCONS.int32,
  NUMERIC_TYCONS.int64,
];

/** All word types, word first (the default of a word literal). */
export const WORD_TYCONS: readonly TyCon[] = [
  TYCONS.word,
  NUMERIC_TYCONS.word8,
  NUMERIC_TYCONS.word32,
  NUMERIC_TYCONS.word64,
];

export const FIRST_USER_STAMP = 100;

export const intType: Type = con(TYCONS.int);
export const realType: Type = con(TYCONS.real);
export const stringType: Type = con(TYCONS.string);
export const charType: Type = con(TYCONS.char);
export const wordType: Type = con(TYCONS.word);
export const boolType: Type = con(TYCONS.bool);
export const exnType: Type = con(TYCONS.exn);
export const listOf = (t: Type): Type => con(TYCONS.list, [t]);
export const optionOf = (t: Type): Type => con(TYCONS.option, [t]);
export const refOf = (t: Type): Type => con(TYCONS.ref, [t]);

/** Types allowed for each overloading class (SML/NJ, restricted to the types introductory code uses). */
export const OVERLOAD_MEMBERS = {
  realint: [TYCONS.int, TYCONS.real],
  wordint: [TYCONS.int, TYCONS.word],
  num: [TYCONS.int, TYCONS.word, TYCONS.real],
  numtxt: [TYCONS.int, TYCONS.word, TYCONS.real, TYCONS.char, TYCONS.string],
} as const;

/** What an unresolved overloaded variable defaults to. */
export const OVERLOAD_DEFAULT = {
  realint: TYCONS.int,
  wordint: TYCONS.int,
  num: TYCONS.int,
  numtxt: TYCONS.int,
} as const;
