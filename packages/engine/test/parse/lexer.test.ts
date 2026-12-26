import { describe, expect, it } from 'vitest';
import { lex } from '../../src/parse/lexer.js';

const kinds = (src: string) =>
  lex(src).tokens.map((t) => (t.kind === 'ID' ? `ID:${t.text}` : `${t.kind}:${t.text}`));
const codes = (src: string) => lex(src).diagnostics.map((d) => d.code);

describe('lexer', () => {
  it('reads every literal form', () => {
    expect(kinds('3 ~3 0x1F ~0x1F 0w7 0wx1F 3.14 ~2.5 1e3 1E~3 1.5e~3 "a\\n" #"a"')).toEqual([
      'int:3',
      'int:~3',
      'int:0x1F',
      'int:~0x1F',
      'word:0w7',
      'word:0wx1F',
      'real:3.14',
      'real:~2.5',
      'real:1e3',
      'real:1E~3',
      'real:1.5e~3',
      'string:"a\\n"',
      'char:#"a"',
      'EOF:',
    ]);
    expect(codes('3 ~3 0x1F 0w7 0wx1F 1.5e~3 "a\\n" #"a"')).toEqual([]);
  });

  it('follows longest match like the Definition', () => {
    expect(kinds('1e-3')).toEqual(['int:1', 'ID:e', 'ID:-', 'int:3', 'EOF:']);
    expect(kinds('x=~1')).toEqual(['ID:x', 'ID:=~', 'int:1', 'EOF:']);
    expect(kinds('a-~1')).toEqual(['ID:a', 'ID:-~', 'int:1', 'EOF:']);
    expect(kinds('~0w5')).toEqual(['int:~0', 'ID:w5', 'EOF:']);
    expect(kinds('0xG')).toEqual(['int:0', 'ID:xG', 'EOF:']);
  });

  it('reads string escapes', () => {
    const src = '"\\a\\b\\t\\n\\v\\f\\r\\"\\\\\\^A\\065\\u0041 \\   \n  \\done"';
    expect(lex(src).tokens.map((t) => t.kind)).toEqual(['string', 'EOF']);
    expect(codes(src)).toEqual([]);
  });

  it('reports bad escapes, unterminated strings and bad characters', () => {
    expect(codes('"bad \\q escape"')).toEqual(['LEX_BAD_CHAR']);
    expect(codes('"\\999"')).toEqual(['LEX_BAD_CHAR']);
    expect(codes('"abc\nval x = 1')).toEqual(['LEX_UNTERMINATED_STRING']);
    expect(codes('#"ab"')).toEqual(['LEX_BAD_CHAR']);
    expect(codes('#""')).toEqual(['LEX_BAD_CHAR']);
    expect(codes('val x = 1 é')).toEqual(['LEX_BAD_CHAR']);
    expect(codes("val c = 'a")).toEqual([]);
    expect(codes("val c = '")).toEqual(['LEX_BAD_CHAR']);
  });

  it('reads control escapes and gaps that end in a quote or backslash', () => {
    const src = '"\\^\\" "a\\  \\" "a\\ \n\\\\"b" #"\\^\\"';
    expect(kinds(src)).toEqual([
      'string:"\\^\\"',
      'string:"a\\  \\"',
      'string:"a\\ \n\\\\"b"',
      'char:#"\\^\\"',
      'EOF:',
    ]);
    expect(codes(src)).toEqual([]);
  });

  it('rejects raw control characters in strings, like SML/NJ', () => {
    for (const c of ['\t', '\u0000', '\u0007', '\u001b', '\f', '\v']) {
      const r = lex(`val s = "a${c}b"`);
      expect(r.diagnostics.map((d) => [d.code, d.span])).toEqual([
        ['LEX_BAD_CHAR', { start: 10, end: 11 }],
      ]);
      expect(r.diagnostics[0]?.smlnjMessage).toBe('illegal non-printing character in string');
    }
    expect(lex('"a\tb"').diagnostics[0]?.message).toBe('A string cannot contain a tab character.');
    expect(lex('#"\t"').diagnostics.map((d) => d.message)).toEqual([
      'A character constant cannot contain a tab character.',
    ]);
    expect(lex('"\u0007"').diagnostics[0]?.message).toBe(
      'A string cannot contain the invisible control character with code 7.',
    );
    // A carriage return ends the line, and so the string.
    expect(codes('"a\r')).toEqual(['LEX_UNTERMINATED_STRING']);
    // DEL and characters outside ASCII are fine in a string.
    expect(codes('"a\u007fb" "é" "Ā" "😀"')).toEqual([]);
  });

  it('rejects a character constant of more than one byte, like SML/NJ', () => {
    for (const c of ['é', 'Ā', '😀']) {
      const r = lex(`#"${c}"`);
      expect(r.diagnostics.map((d) => d.code)).toEqual(['LEX_BAD_CHAR']);
      expect(r.diagnostics[0]?.message).toBe(`#"${c}" is not a single character in SML.`);
      expect(r.diagnostics[0]?.smlnjMessage).toBe('character constant not length 1');
    }
    expect(codes('#"\u007f" #"\\233"')).toEqual([]);
  });

  it('reports malformed numbers', () => {
    expect(codes('1.')).toEqual(['LEX_BAD_NUMBER']);
    expect(codes('.5')).toEqual(['LEX_BAD_NUMBER']);
  });

  it('reads identifiers, long identifiers and type variables', () => {
    expect(kinds("x x' x_1 List.map Int.+ A.B.c 'a ''a 'a1 :: := <> o")).toEqual([
      'ID:x',
      "ID:x'",
      'ID:x_1',
      'ID:List.map',
      'ID:Int.+',
      'ID:A.B.c',
      "TYVAR:'a",
      "TYVAR:''a",
      "TYVAR:'a1",
      'ID:::',
      'ID::=',
      'ID:<>',
      'ID:o',
      'EOF:',
    ]);
    const t = lex('Int.toString').tokens[0];
    expect(t?.qualifiers).toEqual(['Int']);
    expect(t?.name).toBe('toString');
    expect(lex('Int.+').tokens[0]?.symbolic).toBe(true);
  });

  it('separates reserved words and symbols from identifiers', () => {
    expect(kinds('val fun = => -> : :> | # ... _ ( ) [ ] { } , ;')).toEqual([
      'val:val',
      'fun:fun',
      '=:=',
      '=>:=>',
      '->:->',
      ':::',
      ':>::>',
      '|:|',
      '#:#',
      '...:...',
      '_:_',
      '(:(',
      '):)',
      '[:[',
      ']:]',
      '{:{',
      '}:}',
      ',:,',
      ';:;',
      'EOF:',
    ]);
    expect(kinds('== || #a')).toEqual(['ID:==', 'ID:||', '#:#', 'ID:a', 'EOF:']);
  });

  it('skips nested comments and reports unterminated ones', () => {
    expect(kinds('a (* b (* c *) d *) e')).toEqual(['ID:a', 'ID:e', 'EOF:']);
    expect(codes('a (* b (* c *) d')).toEqual(['LEX_UNTERMINATED_COMMENT']);
    expect(kinds('(op * )')).toEqual(['(:(', 'op:op', 'ID:*', '):)', 'EOF:']);
    expect(kinds('(op*)')).toEqual(['(:(', 'op:op', 'ID:*', '):)', 'EOF:']);
    expect(kinds('x *) y')).toEqual(['ID:x', 'ID:*', '):)', 'ID:y', 'EOF:']);
    expect(codes('(*)')).toEqual(['LEX_UNTERMINATED_COMMENT']);
    expect(kinds("type '' `` = '';")).toEqual([
      'type:type',
      "TYVAR:''",
      'ID:``',
      '=:=',
      "TYVAR:''",
      ';:;',
      'EOF:',
    ]);
    expect(kinds('(op **)')).toEqual(['(:(', 'op:op', 'ID:**', '):)', 'EOF:']);
  });

  it('records exact offsets, lines and columns', () => {
    const toks = lex('val x =\n  "a\\\n  \\b" y').tokens;
    expect(toks.map((t) => [t.start, t.end, t.line, t.column, t.firstOnLine])).toEqual([
      [0, 3, 1, 1, true],
      [4, 5, 1, 5, false],
      [6, 7, 1, 7, false],
      [10, 19, 2, 3, true],
      [20, 21, 3, 7, false],
      [21, 21, 3, 8, false],
    ]);
  });
});
