/**
 * The blame benchmark: small programs with one typical type error
 * each. A header comment names the real bug and the intended fix:
 *
 *   (* @bug "xs :: x" @fix "xs @ [x]"
 *      @mistake "adds an element at the end with ::" *)
 *
 * `@bug` is the text of the buggy code (its first occurrence after the
 * header, or the n-th with `@nth n`; occurrences inside comments and string
 * literals do not count) or a span `L.C-L.C` as SML/NJ writes it. `@fix` is
 * what the bug's text should be replaced with.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SourceFile, type Span } from '../../packages/engine/src/contracts/span.js';

export const CASES_DIR = join(import.meta.dirname, 'cases');

export interface BlameCase {
  readonly name: string;
  readonly source: string;
  readonly bug: Span;
  readonly bugText: string;
  readonly fix: string;
  readonly mistake: string;
  /** The program with the intended fix applied. */
  readonly fixedSource: string;
}

const STRING = '"(?:[^"\\\\]|\\\\.)*"';

function field(header: string, name: string): string | null {
  const m = new RegExp(`@${name}\\s+(${STRING})`).exec(header);
  return m ? (JSON.parse(m[1] as string) as string) : null;
}

export function parseCase(name: string, source: string): BlameCase {
  const headerEnd = source.indexOf('*)');
  if (!source.startsWith('(*') || headerEnd < 0) throw new Error(`${name}: missing header comment`);
  const header = source.slice(0, headerEnd);
  const fix = field(header, 'fix');
  if (fix === null) throw new Error(`${name}: missing @fix`);
  const mistake = field(header, 'mistake') ?? '';
  let bug: Span;
  let bugText: string;
  const spanM = /@bug\s+(\d+)\.(\d+)-(\d+)\.(\d+)/.exec(header);
  if (spanM) {
    const f = new SourceFile(source);
    const [, l1, c1, l2, c2] = spanM.map(Number) as [number, number, number, number, number];
    bug = {
      start: f.offsetOf({ line: l1, column: c1 }),
      end: f.offsetOf({ line: l2, column: c2 }),
    };
    bugText = source.slice(bug.start, bug.end);
  } else {
    const text = field(header, 'bug');
    if (text === null) throw new Error(`${name}: missing @bug`);
    const nth = Number(/@nth\s+(\d+)/.exec(header)?.[1] ?? '1');
    const at = locate(source, headerEnd + 2, text, nth);
    if (at < 0) throw new Error(`${name}: bug text ${JSON.stringify(text)} (#${nth}) not found`);
    bug = { start: at, end: at + text.length };
    bugText = text;
  }
  const fixedSource = source.slice(0, bug.start) + fix + source.slice(bug.end);
  return { name, source, bug, bugText, fix, mistake, fixedSource };
}

const IDENT = /[A-Za-z0-9_']/;
const SYMBOL = /[!%&$#+\-/:<=>?@\\~`^|*]/;

/** Offset of the n-th occurrence of `text` at token boundaries, outside comments and strings. */
export function locate(src: string, from: number, text: string, nth: number): number {
  let count = 0;
  let i = from;
  const literal = text.startsWith('"') || text.startsWith('#"');
  while (i < src.length) {
    if (src.startsWith('(*', i)) {
      let depth = 1;
      i += 2;
      while (i < src.length && depth > 0) {
        if (src.startsWith('(*', i)) (depth++, (i += 2));
        else if (src.startsWith('*)', i)) (depth--, (i += 2));
        else i++;
      }
      continue;
    }
    if (src.startsWith(text, i) && boundary(src, i, text)) {
      count++;
      if (count === nth) return i;
    }
    if (src[i] === '"' && !literal) {
      i++;
      while (i < src.length && src[i] !== '"') i += src[i] === '\\' ? 2 : 1;
      i++;
      continue;
    }
    i++;
  }
  return -1;
}

function boundary(src: string, i: number, text: string): boolean {
  const before = src[i - 1] ?? ' ';
  const after = src[i + text.length] ?? ' ';
  const first = text[0] ?? '';
  const last = text[text.length - 1] ?? '';
  if (IDENT.test(first) && IDENT.test(before)) return false;
  if (IDENT.test(last) && IDENT.test(after)) return false;
  if (SYMBOL.test(first) && SYMBOL.test(before)) return false;
  if (SYMBOL.test(last) && SYMBOL.test(after)) return false;
  // `#"a"` is a char literal, not the string "a".
  if (first === '"' && before === '#') return false;
  return true;
}

/** Cases written after the blame heuristics were tuned, to check that they generalize. */
export const HELDOUT_DIR = join(import.meta.dirname, 'heldout');

export function loadCases(dir = CASES_DIR): BlameCase[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith('.sml'))
    .sort()
    .map((f) => parseCase(f.replace(/\.sml$/, ''), readFileSync(join(dir, f), 'utf8')));
}
