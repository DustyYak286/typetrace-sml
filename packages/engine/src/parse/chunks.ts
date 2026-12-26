/**
 * Which declarations SML/NJ compiles together.
 *
 * SML/NJ compiles a program in chunks, and a syntax error anywhere in a chunk
 * means nothing in that chunk is bound. A chunk ends at a top-level `;`, or
 * just before a top-level declaration keyword (val, fun, datatype, ...) when
 * the chunk itself began with one; a chunk that begins with an expression
 * runs to the next `;`. "Top-level" is decided by counting brackets and
 * let/local/struct/sig/abstype ... end, without parsing, so an unclosed `(`
 * or `let` makes the chunk run on until they balance again:
 * `fun f x = (x + 1;` takes every following declaration down with it.
 *
 * This must split exactly like the oracle's splitter (tools/oracle/chunk.ts),
 * so the engine and the SML/NJ snapshots agree on where chunks start;
 * test/parse/chunks.test.ts checks it against every snapshot. Strings are
 * read with the lexer's escape rules (`scanEscape`), as SML/NJ reads them.
 */
import { scanEscape } from './lexer.js';

const OPENERS = new Set(['let', 'local', 'struct', 'sig', 'abstype']);
const DEC_KEYWORDS = new Set([
  'val',
  'fun',
  'datatype',
  'type',
  'exception',
  'structure',
  'signature',
  'functor',
  'open',
  'infix',
  'infixr',
  'nonfix',
  'local',
  'abstype',
]);

/** Offsets where the chunks of `src` start, in order (chunks of only white space are left out). */
export function chunkStarts(src: string): number[] {
  const starts: number[] = [];
  let depth = 0;
  let chunkStart = 0;
  let prevWord = '';
  let i = 0;
  // Whether the current chunk has anything but comments and white space yet:
  // comments before a declaration stay with it instead of becoming a chunk.
  let sawCode = false;
  // Whether the current chunk's first token is a declaration keyword.
  let startsWithDec = false;

  const cut = (end: number, next: number) => {
    if (src.slice(chunkStart, end).trim() !== '') starts.push(chunkStart);
    chunkStart = next;
    sawCode = false;
  };
  const skipString = (from: number) => {
    let j = from;
    while (j < src.length && src[j] !== '"') j = src[j] === '\\' ? scanEscape(src, j).end : j + 1;
    return j + 1;
  };

  while (i < src.length) {
    const c = src[i] as string;
    if (c === '(' && src[i + 1] === '*') {
      let level = 1;
      i += 2;
      while (i < src.length && level > 0) {
        if (src[i] === '(' && src[i + 1] === '*') {
          level++;
          i += 2;
        } else if (src[i] === '*' && src[i + 1] === ')') {
          level--;
          i += 2;
        } else i++;
      }
      continue;
    }
    if (!/[\sA-Za-z;]/.test(c)) {
      if (!sawCode) startsWithDec = false;
      sawCode = true;
    }
    if (c === '"' || (c === '#' && src[i + 1] === '"')) {
      i = skipString(c === '"' ? i + 1 : i + 2);
      prevWord = '';
      continue;
    }
    if (c === '(' || c === '[' || c === '{') {
      depth++;
      i++;
      prevWord = '';
      continue;
    }
    if (c === ')' || c === ']' || c === '}') {
      depth = Math.max(0, depth - 1);
      i++;
      prevWord = '';
      continue;
    }
    if (c === ';') {
      if (depth === 0) cut(i, i + 1);
      i++;
      prevWord = '';
      continue;
    }
    if (/[A-Za-z]/.test(c)) {
      let j = i;
      while (j < src.length && /[A-Za-z0-9_']/.test(src[j] as string)) j++;
      const word = src.slice(i, j);
      if (src[i - 1] !== '.') {
        if (
          depth === 0 &&
          DEC_KEYWORDS.has(word) &&
          prevWord !== 'where' &&
          prevWord !== 'and' &&
          prevWord !== '=' && // datatype t = datatype u
          sawCode &&
          startsWithDec
        ) {
          cut(i, i);
        }
        if (!sawCode) startsWithDec = DEC_KEYWORDS.has(word);
        sawCode = true;
        if (OPENERS.has(word)) depth++;
        else if (word === 'end') depth = Math.max(0, depth - 1);
      }
      prevWord = word;
      i = j;
      continue;
    }
    if (!/\s/.test(c))
      prevWord = c === '=' && !/[!%&$#+\-/:<=>?@\\~`^|*]/.test(src[i + 1] ?? '') ? '=' : '';
    i++;
  }
  cut(src.length, src.length);
  return starts;
}

/** Index of the chunk that `offset` lies in, given the chunk starts. */
export function chunkAt(starts: readonly number[], offset: number): number {
  // The last start at or before `offset` (the first chunk if there is none).
  let lo = 0;
  let hi = starts.length - 1;
  let k = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if ((starts[mid] as number) <= offset) {
      k = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return k;
}
