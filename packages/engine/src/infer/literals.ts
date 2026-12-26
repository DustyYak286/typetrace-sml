/**
 * The values literals stand for, and whether they fit their type, as SML/NJ
 * 110.99.3 (64-bit) checks: an int has 63 bits (Int.maxInt is
 * 4611686018427387903), a word 63 bits (Word.wordSize), a real is an IEEE
 * double. An int or word literal is checked against the type it finally
 * gets, so the same digits can be too large for int and fine for IntInf.int.
 */
import type { SCon } from '../contracts/ast.js';
import type { TyCon } from '../contracts/types.js';
import { NUMERIC_TYCONS, TYCONS } from '../types/builtins.js';

/** The value of an int or word literal (`~0x1F`, `0wx1F`, `42`). */
export function integerValue(text: string): bigint {
  let t = text;
  let negative = false;
  if (t.startsWith('~')) {
    negative = true;
    t = t.slice(1);
  }
  if (t.startsWith('0w')) t = t.slice(2);
  const v =
    t.startsWith('x') || t.startsWith('0x') ? BigInt(`0x${t.replace(/^0?x/, '')}`) : BigInt(t);
  return negative ? -v : v;
}

/** The range of an integer type, and how SML/NJ names it in its message. */
export interface IntegerRange {
  readonly min: bigint;
  readonly max: bigint;
  /** "int", "word", "?.word8": the type as SML/NJ's message prints it. */
  readonly name: string;
  /** "int", "Word8.word": the type as a program writes it. */
  readonly written: string;
}

const signed = (bits: number, name: string, written = name): IntegerRange => ({
  min: -(1n << BigInt(bits - 1)),
  max: (1n << BigInt(bits - 1)) - 1n,
  name,
  written,
});
const unsigned = (bits: number, name: string, written = name): IntegerRange => ({
  min: 0n,
  max: (1n << BigInt(bits)) - 1n,
  name,
  written,
});

/** Ranges of the integer and word types, by stamp; IntInf.int has none. */
const RANGES: ReadonlyMap<number, IntegerRange | null> = new Map([
  [TYCONS.int.stamp, signed(63, 'int')],
  [TYCONS.word.stamp, unsigned(63, 'word')],
  [NUMERIC_TYCONS.intinf.stamp, null],
  [NUMERIC_TYCONS.int32.stamp, signed(32, '?.int32', 'Int32.int')],
  [NUMERIC_TYCONS.int64.stamp, signed(64, '?.int64', 'Int64.int')],
  [NUMERIC_TYCONS.word8.stamp, unsigned(8, '?.word8', 'Word8.word')],
  [NUMERIC_TYCONS.word32.stamp, unsigned(32, '?.word32', 'Word32.word')],
  [NUMERIC_TYCONS.word64.stamp, unsigned(64, '?.word64', 'Word64.word')],
]);

function rangeOf(tc: TyCon): IntegerRange | null {
  return RANGES.get(tc.stamp) ?? null;
}

/** What is wrong with a literal at a type, in SML/NJ's words, if anything. */
export interface LiteralProblem {
  readonly severity: 'error' | 'warning';
  readonly smlnj: string;
  readonly message: string;
  readonly detail: string;
}

/** Is the int or word literal `c` out of range for `tc` (its final type)? */
export function integerProblem(c: SCon, tc: TyCon): LiteralProblem | null {
  if (c.type !== 'int' && c.type !== 'word') return null;
  const range = rangeOf(tc);
  if (range === null) return null;
  const v = integerValue(c.text);
  if (v >= range.min && v <= range.max) return null;
  const shown = range.written;
  const sml = (n: bigint) => String(n).replace('-', '~');
  return {
    severity: 'error',
    smlnj: `literal '${c.text}' is too large for type ${range.name}`,
    message: `${c.text} does not fit in the type ${shown}`,
    detail:
      `In SML/NJ a value of type ${shown} lies between ${sml(range.min)} and ${sml(range.max)}.` +
      (shown === 'int' ? ' For larger numbers use IntInf.int, whose values have no limit.' : ''),
  };
}

/** The smallest positive real SML/NJ reads from a literal, as digits and a power of ten. */
const MIN_POS = { digits: 49406564584124654n, exp: -340 };

/** A real literal (`1.5E~3`) as digits and a power of ten: 15, -4. */
function decimal(text: string): { digits: bigint; exp: number } {
  const t = text.replace(/^~/, '');
  const [mant = '', e = '0'] = t.split(/[eE]/);
  const [whole = '', frac = ''] = mant.split('.');
  return {
    digits: BigInt(`${whole}${frac}` || '0'),
    exp: Number(e.replace('~', '-')) - frac.length,
  };
}

function lessThan(a: { digits: bigint; exp: number }, b: { digits: bigint; exp: number }): boolean {
  const m = Math.min(a.exp, b.exp);
  return a.digits * 10n ** BigInt(a.exp - m) < b.digits * 10n ** BigInt(b.exp - m);
}

/** Is the real literal `c` too large for a real (an error) or too small (a warning)? */
export function realProblem(c: SCon): LiteralProblem | null {
  if (c.type !== 'real') return null;
  const d = decimal(c.text);
  if (d.digits === 0n) return null;
  if (!Number.isFinite(Number.parseFloat(c.text.replace(/~/g, '-'))))
    return {
      severity: 'error',
      smlnj: `real literal '${c.text}' is too large`,
      message: `${c.text} is too large for a real`,
      detail: 'The largest real is about 1.79769313486E308 (Real.maxFinite).',
    };
  if (lessThan(d, MIN_POS))
    return {
      severity: 'warning',
      smlnj: `real literal '${c.text}' is too small and will be rounded to 0.0`,
      message: `${c.text} is too small for a real, so it becomes 0.0`,
      detail: 'The smallest positive real is about 4.94065645841E~324 (Real.minPos).',
    };
  return null;
}
