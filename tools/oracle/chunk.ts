/**
 * Split an SML program into top-level chunks so SML/NJ can report every
 * declaration even after an earlier one fails. (Piped into the REPL, SML/NJ
 * discards the rest of its input after the first error.)
 *
 * A chunk ends at a top-level `;`, or just before a top-level declaration
 * keyword (val, fun, datatype, ...) when the chunk itself began with one.
 * Splitting there does not change the meaning of the program: consecutive
 * top-level declarations are evaluated in sequence either way. A chunk that
 * begins with an expression runs to the next `;`: SML/NJ rejects
 * `f 3` followed by `val x = 1` without a `;` between them, and so must the
 * oracle.
 *
 * Strings and characters are read with the engine lexer's escape rules
 * (`scanEscape`: `\^C`, `\ddd`, `\uXXXX`, gaps), so this splits exactly like
 * the engine's chunker (packages/engine/src/parse/chunks.ts).
 */
import { scanEscape } from '../../packages/engine/src/parse/lexer.js';

export interface Chunk {
  /** Source text of the chunk (without the separating `;`). */
  readonly text: string;
  /** Offset of the chunk's first character in the whole file. */
  readonly offset: number;
}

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

export function splitTopLevel(src: string): Chunk[] {
  const chunks: Chunk[] = [];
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
    const text = src.slice(chunkStart, end);
    if (text.trim() !== '') chunks.push({ text, offset: chunkStart });
    chunkStart = next;
    sawCode = false;
  };

  while (i < src.length) {
    const c = src[i] as string;
    if (c === '(' && src[i + 1] === '*') {
      // Nested comments.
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
    // Words set sawCode below, after deciding whether they start a new chunk.
    if (!/[\sA-Za-z;]/.test(c)) {
      if (!sawCode) startsWithDec = false;
      sawCode = true;
    }
    if (c === '"') {
      i++;
      while (i < src.length && src[i] !== '"') i = src[i] === '\\' ? scanEscape(src, i).end : i + 1;
      i++;
      prevWord = '';
      continue;
    }
    if (c === '#' && src[i + 1] === '"') {
      i += 2;
      while (i < src.length && src[i] !== '"') i = src[i] === '\\' ? scanEscape(src, i).end : i + 1;
      i++;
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
      const qualified = src[i - 1] === '.';
      if (!qualified) {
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
  return chunks;
}

/** Encode a string as an SML string literal (bytes outside printable ASCII as \ddd). */
export function smlStringLiteral(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let out = '"';
  for (const b of bytes) {
    if (b === 0x5c) out += '\\\\';
    else if (b === 0x22) out += '\\"';
    else if (b === 0x0a) out += '\\n';
    else if (b === 0x09) out += '\\t';
    else if (b >= 0x20 && b < 0x7f) out += String.fromCharCode(b);
    else out += '\\' + String(b).padStart(3, '0');
  }
  return out + '"';
}

/**
 * Re-create a chunk's position in the file by prefixing newlines and spaces,
 * so SML/NJ reports line.column positions of the original file.
 */
export function positionedChunk(src: string, chunk: Chunk): string {
  const before = src.slice(0, chunk.offset);
  const lines = before.split('\n');
  const lastLine = lines[lines.length - 1] ?? '';
  return '\n'.repeat(lines.length - 1) + ' '.repeat(lastLine.length) + chunk.text;
}
