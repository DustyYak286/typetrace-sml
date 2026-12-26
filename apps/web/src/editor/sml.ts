/**
 * Syntax highlighting for Standard ML, as a CodeMirror 6 stream language.
 *
 * Covers what introductory code uses: nested comments, strings with escapes and
 * gaps that span lines, #"c" characters, every numeric literal form (~3, 0w7,
 * 0x1F, 1.5e~3), type variables ('a, ''a), long identifiers (List.map) and
 * symbolic identifiers (::, @, <>).
 */
import { StreamLanguage, type StreamParser, type StringStream } from '@codemirror/language';

export interface SmlState {
  /** Nesting depth of the comment we are inside, 0 outside comments. */
  comment: number;
  /** Inside a string or character literal that continues on the next line (a `\ ... \` gap). */
  string: false | 'string' | 'char';
}

export const KEYWORDS: ReadonlySet<string> = new Set([
  'abstype',
  'and',
  'andalso',
  'as',
  'case',
  'datatype',
  'do',
  'else',
  'end',
  'eqtype',
  'exception',
  'fn',
  'fun',
  'functor',
  'handle',
  'if',
  'in',
  'include',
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
  'sharing',
  'sig',
  'signature',
  'struct',
  'structure',
  'then',
  'type',
  'val',
  'where',
  'while',
  'withtype',
]);

/** Keywords that start a declaration; the name after them is a definition. */
const DEFINERS: ReadonlySet<string> = new Set([
  'fun',
  'val',
  'datatype',
  'type',
  'eqtype',
  'structure',
  'signature',
  'functor',
  'exception',
  'and',
  'abstype',
]);

/** Type names that are only ever types (`real` and `ref` are also values, so they are left out). */
const TYPE_NAMES: ReadonlySet<string> = new Set([
  'int',
  'string',
  'char',
  'bool',
  'unit',
  'list',
  'option',
  'exn',
  'word',
  'order',
  'array',
  'vector',
  'substring',
]);

const ATOMS: ReadonlySet<string> = new Set([
  'true',
  'false',
  'nil',
  'NONE',
  'SOME',
  'LESS',
  'EQUAL',
  'GREATER',
]);

/** Reserved punctuation made of symbol characters. */
const RESERVED_SYMBOLS: ReadonlySet<string> = new Set(['=>', '->', '|', '=', ':', ':>', '#']);

const SYMBOL_CHARS = /[!%&$#+\-/:<=>?@\\~`^|*]/;
const ALNUM = /[A-Za-z0-9_']/;
/** White space allowed in a gap (`\`, white space, `\`), as in the lexer. */
const GAP_SPACE = /[ \t\f\r]/;
/** Token types of the two kinds of literal. */
const LITERAL = { string: 'string', char: 'string.special' } as const;

interface InnerState extends SmlState {
  /** The previous token was a definer keyword (fun, val, ...). */
  afterDefiner: boolean;
}

function readComment(stream: StringStream, state: InnerState): string {
  while (!stream.eol()) {
    if (stream.match('(*')) state.comment++;
    else if (stream.match('*)')) {
      state.comment--;
      if (state.comment === 0) break;
    } else stream.next();
  }
  return 'comment';
}

/**
 * Reads the rest of a string or character literal, with the escapes the
 * engine's lexer reads (`scanEscape`): `\^C` is three characters, so `"\^\"`
 * ends at its second quote, and a gap (`\`, white space, `\`) may run onto
 * the next line.
 */
function readLiteral(stream: StringStream, state: InnerState, kind: 'string' | 'char'): string {
  while (!stream.eol()) {
    const ch = stream.next();
    if (ch === '"') {
      state.string = false;
      return LITERAL[kind];
    }
    if (ch !== '\\') continue;
    if (stream.eol() || GAP_SPACE.test(stream.peek() ?? '')) {
      // A gap: backslash, white space (possibly a line break), backslash.
      stream.eatWhile(GAP_SPACE);
      if (stream.eol()) {
        state.string = kind;
        return LITERAL[kind];
      }
      stream.eat('\\');
    } else if (stream.eat('^')) {
      // A control character, \^@ to \^_ (anything else is a bad escape of two characters).
      stream.eat(/[@-_]/);
    } else {
      stream.next();
    }
  }
  // Unterminated on this line without a gap: SML strings cannot span lines,
  // so stop here rather than colouring the rest of the file.
  state.string = false;
  return LITERAL[kind];
}

function readNumber(stream: StringStream): boolean {
  const start = stream.pos;
  stream.eat('~');
  if (stream.match(/^0wx[0-9A-Fa-f]+/) || stream.match(/^0x[0-9A-Fa-f]+/)) return true;
  if (stream.match(/^0w[0-9]+/)) return true;
  if (stream.match(/^[0-9]+(\.[0-9]+)?([eE]~?[0-9]+)?/)) return true;
  stream.pos = start;
  return false;
}

function token(stream: StringStream, state: InnerState): string | null {
  if (state.comment > 0) return readComment(stream, state);
  if (state.string) {
    // Continuing a gap from the previous line: skip to the closing backslash.
    const kind = state.string;
    stream.eatWhile(GAP_SPACE);
    if (stream.eol()) return null;
    stream.eat('\\');
    return readLiteral(stream, state, kind);
  }
  if (stream.eatSpace()) return null;

  if (stream.match('(*')) {
    state.comment = 1;
    state.afterDefiner = false;
    return readComment(stream, state);
  }

  const afterDefiner = state.afterDefiner;
  state.afterDefiner = false;

  if (stream.match('#"')) return readLiteral(stream, state, 'char');
  if (stream.eat('"')) return readLiteral(stream, state, 'string');

  const ch = stream.peek() ?? '';

  if (/[0-9]/.test(ch) || (ch === '~' && /[0-9]/.test(stream.string.charAt(stream.pos + 1)))) {
    if (readNumber(stream)) return 'number';
  }

  if (ch === "'") {
    stream.next();
    stream.eatWhile(ALNUM);
    // `datatype 'a tree`: the name after the type variables is still the one being defined.
    state.afterDefiner = afterDefiner;
    return 'typeName.special';
  }

  if (/[A-Za-z]/.test(ch)) {
    stream.eatWhile(ALNUM);
    // Long identifier: Structure.Structure.name (the name may be symbolic, as in Int.+).
    if (stream.peek() === '.' && /[A-Za-z]/.test(stream.current())) {
      const save = stream.pos;
      stream.next();
      if (/[A-Za-z]/.test(stream.peek() ?? '') || SYMBOL_CHARS.test(stream.peek() ?? '')) {
        stream.pos = save;
        stream.next();
        return 'namespace';
      }
      stream.pos = save;
    }
    const word = stream.current();
    if (KEYWORDS.has(word)) {
      state.afterDefiner = DEFINERS.has(word);
      return 'keyword';
    }
    if (afterDefiner) return 'variableName.definition';
    if (TYPE_NAMES.has(word)) return 'typeName';
    if (ATOMS.has(word)) return 'atom';
    if (/^[A-Z]/.test(word)) return 'className';
    return 'variableName';
  }

  if (ch === '_') {
    stream.next();
    stream.eatWhile(ALNUM);
    return stream.current() === '_' ? 'keyword' : 'variableName';
  }

  if (stream.match('...')) return 'punctuation';

  if (SYMBOL_CHARS.test(ch)) {
    stream.eatWhile(SYMBOL_CHARS);
    const sym = stream.current();
    if (RESERVED_SYMBOLS.has(sym)) {
      // `val x = ...` keeps nothing; `fun op + ...` is rare enough to ignore.
      return 'punctuation';
    }
    if (afterDefiner) return 'variableName.definition';
    return 'operator';
  }

  if (/[()[\]{},;.]/.test(ch)) {
    stream.next();
    return /[()[\]{}]/.test(ch) ? 'bracket' : 'punctuation';
  }

  stream.next();
  return null;
}

export const smlParser: StreamParser<InnerState> = {
  name: 'sml',
  startState: () => ({ comment: 0, string: false, afterDefiner: false }),
  copyState: (s) => ({ ...s }),
  token,
  languageData: {
    commentTokens: { block: { open: '(*', close: '*)' } },
    // Not ' : it starts type variables ('a), so auto-closing it gets in the way.
    closeBrackets: { brackets: ['(', '[', '{', '"'] },
  },
};

export const smlLanguage = StreamLanguage.define(smlParser);
