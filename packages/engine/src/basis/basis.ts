/**
 * The initial environment, written as SML signature text so it is easy to
 * check against the Basis documentation and against SML/NJ.
 *
 * Inference owns this file. Each entry's `type` is parsed with parseTypeTerm. In an
 * overloaded entry, the type variable 'a stands for "one type of the
 * overloading class".
 */
import type { OverloadClass } from '../contracts/types.js';
import { STRUCTURE_SPECS } from './structures.js';

export interface BasisValue {
  readonly name: string;
  readonly type: string;
  readonly status: 'var' | 'con' | 'exn';
  readonly overload?: OverloadClass;
  /** Infix status at top level, if any. */
  readonly infix?: { readonly assoc: 'left' | 'right'; readonly prec: number };
}

const v = (name: string, type: string, extra: Partial<BasisValue> = {}): BasisValue => ({
  name,
  type,
  status: 'var',
  ...extra,
});
const c = (name: string, type: string, extra: Partial<BasisValue> = {}): BasisValue => ({
  name,
  type,
  status: 'con',
  ...extra,
});
const e = (name: string, type: string): BasisValue => ({ name, type, status: 'exn' });
const infixl = (prec: number) => ({ infix: { assoc: 'left' as const, prec } });
const infixr = (prec: number) => ({ infix: { assoc: 'right' as const, prec } });

/** Top-level values (SML/NJ's pervasive environment), with their fixities. */
export const TOP_LEVEL: readonly BasisValue[] = [
  // Constructors
  c('true', 'bool'),
  c('false', 'bool'),
  c('nil', "'a list"),
  c('::', "'a * 'a list -> 'a list", infixr(5)),
  c('NONE', "'a option"),
  c('SOME', "'a -> 'a option"),
  c('LESS', 'order'),
  c('EQUAL', 'order'),
  c('GREATER', 'order'),
  c('ref', "'a -> 'a ref"),
  // Exceptions
  e('Fail', 'string -> exn'),
  e('Div', 'exn'),
  e('Match', 'exn'),
  e('Bind', 'exn'),
  e('Empty', 'exn'),
  e('Subscript', 'exn'),
  e('Overflow', 'exn'),
  e('Size', 'exn'),
  e('Chr', 'exn'),
  e('Option', 'exn'),
  e('Domain', 'exn'),
  e('Span', 'exn'),
  // Overloaded arithmetic and comparison
  v('+', "'a * 'a -> 'a", { overload: 'num', ...infixl(6) }),
  v('-', "'a * 'a -> 'a", { overload: 'num', ...infixl(6) }),
  v('*', "'a * 'a -> 'a", { overload: 'num', ...infixl(7) }),
  v('div', "'a * 'a -> 'a", { overload: 'wordint', ...infixl(7) }),
  v('mod', "'a * 'a -> 'a", { overload: 'wordint', ...infixl(7) }),
  v('/', 'real * real -> real', infixl(7)),
  v('~', "'a -> 'a", { overload: 'num' }),
  v('abs', "'a -> 'a", { overload: 'realint' }),
  v('<', "'a * 'a -> bool", { overload: 'numtxt', ...infixl(4) }),
  v('>', "'a * 'a -> bool", { overload: 'numtxt', ...infixl(4) }),
  v('<=', "'a * 'a -> bool", { overload: 'numtxt', ...infixl(4) }),
  v('>=', "'a * 'a -> bool", { overload: 'numtxt', ...infixl(4) }),
  // Equality
  v('=', "''a * ''a -> bool", infixl(4)),
  v('<>', "''a * ''a -> bool", infixl(4)),
  // Lists, strings, functions
  v('@', "'a list * 'a list -> 'a list", infixr(5)),
  v('^', 'string * string -> string', infixl(6)),
  v('o', "('b -> 'c) * ('a -> 'b) -> 'a -> 'c", infixl(3)),
  v(':=', "'a ref * 'a -> unit", infixl(3)),
  v('before', "'a * unit -> 'a", infixl(0)),
  v('!', "'a ref -> 'a"),
  v('not', 'bool -> bool'),
  v('hd', "'a list -> 'a"),
  v('tl', "'a list -> 'a list"),
  v('null', "'a list -> bool"),
  v('length', "'a list -> int"),
  v('rev', "'a list -> 'a list"),
  v('map', "('a -> 'b) -> 'a list -> 'b list"),
  v('app', "('a -> unit) -> 'a list -> unit"),
  v('foldl', "('a * 'b -> 'b) -> 'b -> 'a list -> 'b"),
  v('foldr', "('a * 'b -> 'b) -> 'b -> 'a list -> 'b"),
  v('size', 'string -> int'),
  v('str', 'char -> string'),
  v('concat', 'string list -> string'),
  v('implode', 'char list -> string'),
  v('explode', 'string -> char list'),
  v('substring', 'string * int * int -> string'),
  v('ord', 'char -> int'),
  v('chr', 'int -> char'),
  v('print', 'string -> unit'),
  v('real', 'int -> real'),
  v('floor', 'real -> int'),
  v('ceil', 'real -> int'),
  v('round', 'real -> int'),
  v('trunc', 'real -> int'),
  v('ignore', "'a -> unit"),
  v('exnName', 'exn -> string'),
  v('exnMessage', 'exn -> string'),
  v('valOf', "'a option -> 'a"),
  v('isSome', "'a option -> bool"),
  v('getOpt', "'a option * 'a -> 'a"),
  v('vector', "'a list -> 'a vector"),
  // SML/NJ's top level also has `use`, which loads a file.
  v('use', 'string -> unit'),
];

/**
 * Values of the Basis structures (`Int.toString`, `List.map`, ...), read from
 * the spec text in structures.ts. initial.ts builds the real environment from
 * the same text; this flat list is for code that only needs names.
 */
export const STRUCTURES: Readonly<Record<string, readonly BasisValue[]>> = Object.fromEntries(
  Object.entries(STRUCTURE_SPECS).map(([name, specs]) => [name, specs.flatMap(specValues)]),
);

function specValues(spec: string): BasisValue[] {
  let m: RegExpExecArray | null;
  if ((m = /^val (\S+) : (.*)$/.exec(spec))) return [v(m[1] as string, m[2] as string)];
  if ((m = /^exception (\S+)(?: of (.*))?$/.exec(spec)))
    return [e(m[1] as string, m[2] ? `${m[2]} -> exn` : 'exn')];
  if ((m = /^datatype (?:(\([^)]*\)|'\S+) )?(\S+) = (.*)$/.exec(spec)) && m[3] !== '...') {
    const result = m[1] ? `${m[1]} ${m[2]}` : (m[2] as string);
    return (m[3] as string).split(' | ').map((con) => {
      const [name, arg] = con.split(' of ');
      return c((name as string).trim(), arg ? `${arg} -> ${result}` : result);
    });
  }
  return [];
}
