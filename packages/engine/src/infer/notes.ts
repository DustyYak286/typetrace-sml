/**
 * Small text helpers for trace notes. Notes are for students: plain English,
 * short, in plain words.
 */
import type { Type } from '../contracts/types.js';

const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth'];

export function ordinal(i: number): string {
  return ORDINALS[i] ?? `${i + 1}th`;
}

/** Source text shown in a trace line: comments left out, whitespace collapsed, long text shortened. */
export function displayText(text: string, max = 60): string {
  const t = withoutComments(text).replace(/\s+/g, ' ').trim();
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`;
}

/** SML source without its comments (nested `(* ... *)`; not inside string literals). */
export function withoutComments(text: string): string {
  let out = '';
  let depth = 0;
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i] as string;
    const next = text[i + 1];
    if (depth === 0 && inString) {
      out += c;
      if (c === '\\' && next !== undefined) {
        out += next;
        i++;
      } else if (c === '"') inString = false;
      continue;
    }
    if (c === '(' && next === '*') {
      depth++;
      i++;
      if (depth === 1) out += ' ';
      continue;
    }
    if (depth > 0) {
      if (c === '*' && next === ')') {
        depth--;
        i++;
      }
      continue;
    }
    if (c === '"') inString = true;
    out += c;
  }
  return out;
}

const BASE_ARTICLE: Readonly<Record<string, string>> = {
  int: 'an int',
  real: 'a real',
  string: 'a string',
  char: 'a char',
  bool: 'a bool',
  word: 'a word',
  exn: 'an exception',
  order: 'an order',
  unit: 'unit',
};

/**
 * "an int", "a string", "an int list", or "a value of type 'a * 'b" when there
 * is no short English name.
 */
export function describeType(t: Type, show: (t: Type) => string): string {
  if (t.tag === 'con' && t.args.length === 0 && t.con.path.length === 0) {
    const a = BASE_ARTICLE[t.con.name];
    if (a) return a;
  }
  if (t.tag === 'record' && t.fields.length === 0 && t.rest === null) return 'unit';
  if (t.tag === 'arrow') return `a function of type ${show(t)}`;
  const printed = show(t);
  if (/^[a-z]/.test(printed)) return `${/^[aeiou]/.test(printed) ? 'an' : 'a'} ${printed}`;
  return `a value of type ${printed}`;
}

/** "mod returns an int", "f returns a value of type 'a * 'b", "f returns a value of type 'c". */
export function returnsNote(fn: string, result: Type, show: (t: Type) => string): string {
  return `${fn} returns ${describeType(result, show)}`;
}

/** Integer and word types students rarely meet: named together, not one by one. */
const SIZED = new Set(['intinf', 'int32', 'int64', 'word8', 'word32', 'word64']);

/**
 * "int or word", "int, word or real": the types an overloaded operator works
 * on. The other sizes of int and word (IntInf, Int32, Word8, ...) are
 * mentioned together at the end, when the program uses them (`sizes`).
 */
export function typeList(names: readonly string[], sizes = true): string {
  const main = names.filter((n) => !SIZED.has(n.replace(/^\?\./, '')));
  if (!sizes && main.length > 0) return typeList(main);
  const sized = main.length < names.length && main.length > 0;
  const shown = sized ? main : names;
  const list =
    shown.length <= 1
      ? shown.join('')
      : `${shown.slice(0, -1).join(', ')} or ${shown[shown.length - 1]}`;
  return sized ? `${list} (or another size of int or word)` : list;
}

/** "div works on int or word, not on a string". */
export function overloadNotDefinedNote(
  op: string,
  members: readonly string[],
  t: Type,
  show: (t: Type) => string,
): string {
  const at = describeType(t, show).replace(/^a value of type /, '');
  return `${op} works on ${typeList(members)}, not on ${at}`;
}
