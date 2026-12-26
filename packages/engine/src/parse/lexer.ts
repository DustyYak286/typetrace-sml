/**
 * Lexer for Standard ML '97 as SML/NJ reads it.
 *
 * Longest match, as the Definition says: `~3` is one integer constant, `=~` is
 * one symbolic identifier, `1e-3` is `1`, `e`, `-`, `3`. Comments nest. A long
 * identifier (`List.map`, `Int.+`) is a single token, because the dots may not
 * be surrounded by spaces.
 *
 * The lexer never throws: bad input becomes a diagnostic plus the most useful
 * token it can produce, so the parser can carry on.
 */
import type { SConKind } from '../contracts/ast.js';
import type { Diagnostic, DiagnosticCode } from '../contracts/diagnostics.js';
import type { Span } from '../contracts/span.js';

export const RESERVED_WORDS = new Set([
  'abstype',
  'and',
  'andalso',
  'as',
  'case',
  'datatype',
  'do',
  'else',
  'end',
  'exception',
  'fn',
  'fun',
  'handle',
  'if',
  'in',
  'infix',
  'infixr',
  'let',
  'local',
  'nonfix',
  'of',
  'op',
  'open',
  'orelse',
  'raise',
  'rec',
  'then',
  'type',
  'val',
  'with',
  'withtype',
  'while',
  // Modules
  'eqtype',
  'functor',
  'include',
  'sharing',
  'sig',
  'signature',
  'struct',
  'structure',
  'where',
]);

/** Symbolic sequences that are reserved rather than identifiers. */
const RESERVED_SYMBOLS = new Set([':', '|', '=', '=>', '->', '#', ':>']);

const SYMBOLIC_CHARS = new Set('!%&$#+-/:<=>?@\\~`^|*');

export type TokenKind =
  | 'ID'
  | 'TYVAR'
  | SConKind
  | 'EOF'
  // Punctuation
  | '('
  | ')'
  | '['
  | ']'
  | '{'
  | '}'
  | ','
  | ';'
  | '...'
  | '_'
  // Reserved symbols and words use their own text as the kind.
  | ':'
  | '|'
  | '='
  | '=>'
  | '->'
  | '#'
  | ':>'
  | 'abstype'
  | 'and'
  | 'andalso'
  | 'as'
  | 'case'
  | 'datatype'
  | 'do'
  | 'else'
  | 'end'
  | 'exception'
  | 'fn'
  | 'fun'
  | 'handle'
  | 'if'
  | 'in'
  | 'infix'
  | 'infixr'
  | 'let'
  | 'local'
  | 'nonfix'
  | 'of'
  | 'op'
  | 'open'
  | 'orelse'
  | 'raise'
  | 'rec'
  | 'then'
  | 'type'
  | 'val'
  | 'with'
  | 'withtype'
  | 'while'
  | 'eqtype'
  | 'functor'
  | 'include'
  | 'sharing'
  | 'sig'
  | 'signature'
  | 'struct'
  | 'structure'
  | 'where';

export interface Token {
  readonly kind: TokenKind;
  /** Source text of the token, exactly as written. */
  readonly text: string;
  readonly start: number;
  readonly end: number;
  /** 1-based line of the first character. */
  readonly line: number;
  /** 1-based column of the first character. */
  readonly column: number;
  /** True when no other token starts earlier on the same line. */
  readonly firstOnLine: boolean;
  /** For ID tokens: structure path (outermost first) and final name. */
  readonly qualifiers: readonly string[];
  readonly name: string;
  /** For ID tokens: the final name is symbolic (`+`, `::`, `Int.+`). */
  readonly symbolic: boolean;
}

export interface LexResult {
  readonly tokens: readonly Token[];
  readonly diagnostics: readonly Diagnostic[];
}

const isDigit = (c: string | undefined): boolean => c !== undefined && c >= '0' && c <= '9';
const isHex = (c: string | undefined): boolean => c !== undefined && /^[0-9a-fA-F]$/.test(c);
const isLetter = (c: string | undefined): boolean =>
  c !== undefined && ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z'));
const isAlnumChar = (c: string | undefined): boolean =>
  c !== undefined && (isLetter(c) || isDigit(c) || c === '_' || c === "'");
const isSymbolic = (c: string | undefined): boolean => c !== undefined && SYMBOLIC_CHARS.has(c);
const isSpace = (c: string | undefined): boolean =>
  c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f' || c === '\v';

/** White space allowed in a gap (`\`, white space, `\`) in a string. */
const isGapSpace = (c: string | undefined): boolean =>
  c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f';

/** Bytes of a code point in UTF-8: SML/NJ reads source files as bytes. */
const utf8Length = (cp: number): number => (cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4);

/** An escape sequence in a string or character constant, as SML/NJ reads it. */
export interface Escape {
  /** Offset just after the escape. */
  readonly end: number;
  /** Characters it stands for: 0 for a gap (or a \ at the very end), else 1. */
  readonly chars: 0 | 1;
  /**
   * When it is not valid: how far to underline, why (the general rule if
   * absent), and SML/NJ's message if known.
   */
  readonly error: { readonly end: number; readonly why?: string; readonly smlnj?: string } | null;
}

/**
 * Read the escape whose backslash is at `src[k]`. The chunker (chunks.ts)
 * uses it too, so both agree on where a string ends: `"\^\"` is one control
 * character, and a gap may end right before the closing quote.
 */
export function scanEscape(src: string, k: number): Escape {
  const next = src[k + 1];
  const ok = (end: number, chars: 0 | 1 = 1): Escape => ({ end, chars, error: null });
  const bad = (end: number, errorEnd: number, why?: string, smlnj?: string): Escape => ({
    end,
    chars: 1,
    error: {
      end: errorEnd,
      ...(why === undefined ? {} : { why }),
      ...(smlnj === undefined ? {} : { smlnj }),
    },
  });
  // SML/NJ's strings hold bytes: an escape for a character above 255 is too large.
  const tooLarge = (end: number, why: string): Escape =>
    bad(end, end, why, `illegal string escape '${src.slice(k, end)}' is too large`);
  if (next === undefined) return ok(k + 1, 0);
  if ('abtnvfr"\\'.includes(next)) return ok(k + 2);
  if (next === '^') {
    const cc = src.charCodeAt(k + 2);
    return cc >= 64 && cc <= 95 ? ok(k + 3) : bad(k + 2, Math.min(k + 3, src.length));
  }
  if (isDigit(next)) {
    if (!isDigit(src[k + 2]) || !isDigit(src[k + 3]))
      return bad(k + 2, k + 2, 'A \\ddd escape needs exactly three digits, like \\065.');
    if (Number(src.slice(k + 1, k + 4)) > 255)
      return tooLarge(k + 4, 'A \\ddd escape must be at most \\255.');
    return ok(k + 4);
  }
  if (next === 'u') {
    if (isHex(src[k + 2]) && isHex(src[k + 3]) && isHex(src[k + 4]) && isHex(src[k + 5]))
      return Number.parseInt(src.slice(k + 2, k + 6), 16) > 255
        ? tooLarge(
            k + 6,
            'SML/NJ strings hold characters 0 to 255 only, so a \\u escape must be at most \\u00FF. ' +
              'Write a character above that as its UTF-8 bytes, or type it directly.',
          )
        : ok(k + 6);
    return bad(k + 2, k + 2, 'A \\u escape needs exactly four hex digits, like \\u0041.');
  }
  if (isGapSpace(next)) {
    // A gap: \ white space \ is ignored (used to split long strings over lines).
    let g = k + 1;
    while (isGapSpace(src[g])) g++;
    if (src[g] === '\\') return ok(g + 1, 0);
    const why =
      'To continue a string on the next line, end the line with \\ and start the next one with \\.';
    return { end: g, chars: 0, error: { end: g, why } };
  }
  return bad(k + 2, k + 2);
}

export function lexDiagnostic(
  code: DiagnosticCode,
  span: Span,
  message: string,
  detail: string,
  smlnjMessage: string | null = null,
): Diagnostic {
  return {
    severity: 'error',
    phase: 'lex',
    code,
    span,
    message,
    detail,
    conflict: null,
    suspects: [],
    fixes: [],
    traceRef: null,
    smlnjMessage,
  };
}

export function lex(src: string): LexResult {
  const tokens: Token[] = [];
  const diagnostics: Diagnostic[] = [];
  let i = 0;
  let line = 1;
  let lineStart = 0;
  let lastTokenLine = 0;

  const err = (
    code: DiagnosticCode,
    start: number,
    end: number,
    message: string,
    detail: string,
    smlnjMessage: string | null = null,
  ) => diagnostics.push(lexDiagnostic(code, { start, end }, message, detail, smlnjMessage));

  /** Advance over src[from..to), keeping the line counter right. */
  const countLines = (from: number, to: number) => {
    for (let k = from; k < to; k++) {
      if (src.charCodeAt(k) === 10) {
        line++;
        lineStart = k + 1;
      }
    }
  };

  const push = (
    kind: TokenKind,
    start: number,
    end: number,
    extra: { qualifiers?: string[]; name?: string; symbolic?: boolean } = {},
  ) => {
    const text = src.slice(start, end);
    tokens.push({
      kind,
      text,
      start,
      end,
      line,
      column: start - lineStart + 1,
      firstOnLine: lastTokenLine !== line,
      qualifiers: extra.qualifiers ?? [],
      name: extra.name ?? text,
      symbolic: extra.symbolic ?? false,
    });
    countLines(start, end);
    lastTokenLine = line;
    i = end;
  };

  while (i < src.length) {
    const c = src[i] as string;

    if (isSpace(c)) {
      if (c === '\n') {
        line++;
        lineStart = i + 1;
      }
      i++;
      continue;
    }

    // Comments, nested.
    if (c === '(' && src[i + 1] === '*') {
      const start = i;
      let depth = 1;
      let k = i + 2;
      while (k < src.length && depth > 0) {
        if (src[k] === '(' && src[k + 1] === '*') {
          depth++;
          k += 2;
        } else if (src[k] === '*' && src[k + 1] === ')') {
          depth--;
          k += 2;
        } else k++;
      }
      countLines(i, k);
      i = k;
      if (depth > 0) {
        err(
          'LEX_UNTERMINATED_COMMENT',
          start,
          start + 2,
          'This comment is never closed.',
          'A comment starts with (* and ends with *). Everything after this (* is ignored, ' +
            'so add *) where the comment should end.' +
            (depth > 1 ? ' Comments nest, so every (* inside it needs its own *) too.' : ''),
        );
      }
      continue;
    }

    // Punctuation.
    if (c === '(' || c === ')' || c === '[' || c === ']' || c === '{' || c === '}' || c === ',') {
      push(c, i, i + 1);
      continue;
    }
    if (c === ';') {
      push(';', i, i + 1);
      continue;
    }

    // Character constants: #"a".
    if (c === '#' && src[i + 1] === '"') {
      lexString(i, i + 1, 'char');
      continue;
    }

    // Strings.
    if (c === '"') {
      lexString(i, i, 'string');
      continue;
    }

    // Type variables: 'a, ''a, 'a1.
    if (c === "'") {
      let k = i;
      while (src[k] === "'") k++;
      const quotesEnd = k;
      while (isAlnumChar(src[k])) k++;
      if (quotesEnd - i < 2 && !/[A-Za-z0-9_]/.test(src.slice(quotesEnd, k))) {
        // A single quote without a name is not a type variable.
        err(
          'LEX_BAD_CHAR',
          i,
          k,
          `${src.slice(i, k)} is not valid here.`,
          "A quote starts a type variable like 'a. SML writes strings with double quotes " +
            '("hello") and characters as #"a".',
        );
        i = k;
        continue;
      }
      push('TYVAR', i, k);
      continue;
    }

    // Numbers (and ~ followed by a digit).
    if (isDigit(c) || (c === '~' && isDigit(src[i + 1]))) {
      lexNumber(i);
      continue;
    }

    // A dot that starts a number: .5
    if (c === '.' && isDigit(src[i + 1])) {
      let k = i + 1;
      while (isDigit(src[k])) k++;
      err(
        'LEX_BAD_NUMBER',
        i,
        k,
        `${src.slice(i, k)} is not a valid number.`,
        `SML needs a digit before the decimal point: write 0${src.slice(i, k)}.`,
      );
      push('real', i, k);
      continue;
    }

    if (c === '.' && src[i + 1] === '.' && src[i + 2] === '.') {
      push('...', i, i + 3);
      continue;
    }

    // Identifiers and reserved words, possibly qualified.
    if (isLetter(c)) {
      lexIdentifier(i);
      continue;
    }

    if (c === '_') {
      push('_', i, i + 1);
      continue;
    }

    if (isSymbolic(c)) {
      let k = i;
      while (isSymbolic(src[k])) k++;
      const text = src.slice(i, k);
      if (RESERVED_SYMBOLS.has(text)) push(text as TokenKind, i, k);
      else push('ID', i, k, { name: text, symbolic: true });
      continue;
    }

    // Anything else is not SML.
    const cp = src.codePointAt(i) ?? 0;
    const len = cp > 0xffff ? 2 : 1;
    const ch = src.slice(i, i + len);
    err(
      'LEX_BAD_CHAR',
      i,
      i + len,
      c === '.'
        ? 'A dot can only appear inside a name like List.map or in a number like 3.14.'
        : `The character ${JSON.stringify(ch)} cannot appear in SML code.`,
      c === '.'
        ? 'To get a field of a record, SML uses #field record (for example #name student), not record.field.'
        : 'Outside strings and comments, SML code uses only ASCII letters, digits and symbols.',
    );
    i += len;
  }

  push('EOF', src.length, src.length);
  return { tokens, diagnostics };

  // -------------------------------------------------------------------------

  function lexIdentifier(start: number): void {
    const parts: string[] = [];
    let k = start;
    let symbolicTail = false;
    for (;;) {
      const partStart = k;
      while (isAlnumChar(src[k])) k++;
      parts.push(src.slice(partStart, k));
      // A dot directly followed by a name continues the long identifier.
      if (src[k] === '.' && (isLetter(src[k + 1]) || isSymbolic(src[k + 1]))) {
        k++;
        if (isSymbolic(src[k])) {
          const symStart = k;
          while (isSymbolic(src[k])) k++;
          parts.push(src.slice(symStart, k));
          symbolicTail = true;
          break;
        }
        continue;
      }
      break;
    }
    const name = parts[parts.length - 1] as string;
    const qualifiers = parts.slice(0, -1);
    if (qualifiers.length === 0 && RESERVED_WORDS.has(name)) {
      push(name as TokenKind, start, k);
      return;
    }
    const reservedPart = parts.find((p) => RESERVED_WORDS.has(p));
    if (reservedPart !== undefined) {
      err(
        'LEX_BAD_CHAR',
        start,
        k,
        `${src.slice(start, k)} is not a valid name.`,
        `${reservedPart} is a reserved word in SML, so it cannot be part of a qualified name.`,
      );
    }
    push('ID', start, k, { qualifiers, name, symbolic: symbolicTail });
  }

  function lexNumber(start: number): void {
    let k = start;
    if (src[k] === '~') k++;
    const negative = k > start;
    // Words: 0w7, 0wx1F (never negative).
    if (!negative && src[k] === '0' && src[k + 1] === 'w') {
      if (isDigit(src[k + 2])) {
        k += 2;
        while (isDigit(src[k])) k++;
        push('word', start, k);
        return;
      }
      if (src[k + 2] === 'x' && isHex(src[k + 3])) {
        k += 3;
        while (isHex(src[k])) k++;
        push('word', start, k);
        return;
      }
    }
    // Hexadecimal integers: 0x1F, ~0x1F.
    if (src[k] === '0' && src[k + 1] === 'x' && isHex(src[k + 2])) {
      k += 2;
      while (isHex(src[k])) k++;
      push('int', start, k);
      return;
    }
    while (isDigit(src[k])) k++;
    let isReal = false;
    if (src[k] === '.') {
      if (isDigit(src[k + 1])) {
        k++;
        while (isDigit(src[k])) k++;
        isReal = true;
      } else if (src[k + 1] !== '.') {
        // "1." is not a number in SML.
        err(
          'LEX_BAD_NUMBER',
          start,
          k + 1,
          `${src.slice(start, k + 1)} is not a valid number.`,
          `SML needs a digit after the decimal point: write ${src.slice(start, k)}.0.`,
        );
        push('real', start, k + 1);
        return;
      }
    }
    if (
      (src[k] === 'e' || src[k] === 'E') &&
      (isDigit(src[k + 1]) || (src[k + 1] === '~' && isDigit(src[k + 2])))
    ) {
      k += src[k + 1] === '~' ? 2 : 1;
      while (isDigit(src[k])) k++;
      isReal = true;
    }
    push(isReal ? 'real' : 'int', start, k);
  }

  /** `open` is the offset of the opening double quote; `start` is where the token starts. */
  function lexString(start: number, open: number, kind: 'string' | 'char'): void {
    let k = open + 1;
    // Characters as a student counts them, and as SML/NJ does (in bytes: é is 2).
    let chars = 0;
    let bytes = 0;
    let closed = false;
    while (k < src.length) {
      const ch = src[k] as string;
      if (ch === '"') {
        closed = true;
        k++;
        break;
      }
      // A line break ends the string; SML/NJ counts a carriage return as one too.
      if (ch === '\n' || ch === '\r') break;
      if (ch === '\\') {
        const esc = scanEscape(src, k);
        if (esc.error) badEscape(k, esc.error.end, esc.error.why, esc.error.smlnj);
        chars += esc.chars;
        bytes += esc.chars;
        k = esc.end;
        continue;
      }
      if (src.charCodeAt(k) < 32) nonPrinting(k, kind);
      const cp = src.codePointAt(k) ?? 0;
      k += cp > 0xffff ? 2 : 1;
      chars++;
      bytes += utf8Length(cp);
    }
    if (!closed) {
      err(
        'LEX_UNTERMINATED_STRING',
        start,
        k,
        kind === 'char'
          ? 'This character constant is never closed.'
          : 'This string is never closed.',
        'A string must end with " on the same line. To continue a string on the next line, ' +
          'end the line with \\ and start the next one with \\.',
      );
    } else if (kind === 'char' && chars === 1 && bytes > 1) {
      err(
        'LEX_BAD_CHAR',
        start,
        k,
        `${src.slice(start, k)} is not a single character in SML.`,
        `SML/NJ reads code as bytes, and ${src.slice(start + 2, k - 1)} takes ${bytes} of them. ` +
          `A char holds one ASCII character, like #"e"; for other text use a string: ${src.slice(start + 1, k)}.`,
        'character constant not length 1',
      );
    } else if (kind === 'char' && chars !== 1) {
      err(
        'LEX_BAD_CHAR',
        start,
        k,
        `${src.slice(start, k)} must contain exactly one character.`,
        chars === 0
          ? 'A character constant like #"a" holds exactly one character; for an empty text use the string "".'
          : `A character constant like #"a" holds exactly one character; for text use a string: ${src.slice(start + 1, k)}.`,
        'character constant not length 1',
      );
    }
    push(kind, start, k);
  }

  /** A raw tab or other control character, which SML/NJ does not allow in a literal. */
  function nonPrinting(at: number, kind: 'string' | 'char'): void {
    const code = src.charCodeAt(at);
    const what = kind === 'char' ? 'A character constant' : 'A string';
    err(
      'LEX_BAD_CHAR',
      at,
      at + 1,
      code === 9
        ? `${what} cannot contain a tab character.`
        : `${what} cannot contain the invisible control character with code ${code}.`,
      code === 9
        ? 'SML/NJ does not allow a real tab here. Write the escape \\t instead.'
        : `Write the escape \\${String(code).padStart(3, '0')} instead, or delete the character ` +
            'if it got there by accident.',
      'illegal non-printing character in string',
    );
  }

  function badEscape(start: number, end: number, why?: string, smlnj?: string): void {
    const text = src.slice(start, end);
    err(
      'LEX_BAD_CHAR',
      start,
      end,
      `${text} is not a valid escape in a string.`,
      why ??
        'Valid escapes are \\n \\t \\\\ \\" \\a \\b \\v \\f \\r, \\^C (control characters), ' +
          '\\ddd (three decimal digits) and \\uxxxx (four hex digits).',
      smlnj ?? null,
    );
  }
}
