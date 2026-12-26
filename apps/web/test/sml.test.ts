import { StringStream } from '@codemirror/language';
import { describe, expect, it } from 'vitest';
import { smlParser, type SmlState } from '../src/editor/sml';

/** Tokenize lines with the stream parser; returns [text, token type] pairs (spaces dropped). */
function tokens(...lines: string[]): [string, string | null][] {
  const state = smlParser.startState!(2) as SmlState & { afterDefiner: boolean };
  const out: [string, string | null][] = [];
  for (const line of lines) {
    const stream = new StringStream(line, 2, 2);
    while (!stream.eol()) {
      stream.start = stream.pos;
      const type = smlParser.token(stream, state);
      const text = stream.current();
      if (text.trim()) out.push([text, type]);
    }
  }
  return out;
}

const typeOf = (toks: [string, string | null][], text: string) =>
  toks.find(([t]) => t === text)?.[1];

describe('SML highlighting', () => {
  it('marks keywords, definitions, operators and numbers', () => {
    const t = tokens('fun halved x = x div 2');
    expect(t).toEqual([
      ['fun', 'keyword'],
      ['halved', 'variableName.definition'],
      ['x', 'variableName'],
      ['=', 'punctuation'],
      ['x', 'variableName'],
      ['div', 'variableName'],
      ['2', 'number'],
    ]);
  });

  it('reads every numeric literal form as one token', () => {
    for (const n of ['~3', '0w7', '0x1F', '0wx1F', '1.5e~3', '3.0', '1E5']) {
      expect(tokens(`val n = ${n}`).at(-1)).toEqual([n, 'number']);
    }
  });

  it('reads type variables, including equality ones', () => {
    const t = tokens("fun id (x : 'a) : ''b = x");
    expect(typeOf(t, "'a")).toBe('typeName.special');
    expect(typeOf(t, "''b")).toBe('typeName.special');
  });

  it('keeps the definition after the type variables of a datatype', () => {
    const t = tokens("datatype 'a tree = Empty | Node of 'a tree * 'a * 'a tree");
    expect(t[2]).toEqual(['tree', 'variableName.definition']);
    expect(typeOf(t, 'Empty')).toBe('className');
    expect(typeOf(t, '|')).toBe('punctuation');
    expect(typeOf(t, '*')).toBe('operator');
  });

  it('handles nested comments across lines', () => {
    const t = tokens('(* outer (* inner *)', 'still comment *) val x = 1');
    expect(t[0]?.[1]).toBe('comment');
    expect(t[1]).toEqual(['still comment *)', 'comment']);
    expect(t[2]).toEqual(['val', 'keyword']);
  });

  it('reads strings with escapes, and characters', () => {
    const t = tokens('val s = "a \\"quoted\\" word" ^ str #"c"');
    expect(t[3]).toEqual(['"a \\"quoted\\" word"', 'string']);
    expect(typeOf(t, '#"c"')).toBe('string.special');
  });

  it('continues a string across a line gap', () => {
    const t = tokens('val s = "first \\', '   \\second"', 'val y = 2');
    expect(t[3]).toEqual(['"first \\', 'string']);
    expect(t[4]?.[0].trim()).toBe('\\second"');
    expect(t[4]?.[1]).toBe('string');
    expect(t[5]).toEqual(['val', 'keyword']);
  });

  it('reads control escapes like the lexer: \\^\\ does not escape the quote', () => {
    const t = tokens(
      'val s = "\\^\\"; val c = #"\\^\\"; val y = "\\^"; val z = "a\\  \\"; val w = 1',
    );
    expect(t.map(([text, type]) => `${text} ${type}`)).toEqual([
      'val keyword',
      's variableName.definition',
      '= punctuation',
      '"\\^\\" string',
      '; punctuation',
      'val keyword',
      'c variableName.definition',
      '= punctuation',
      '#"\\^\\" string.special',
      '; punctuation',
      'val keyword',
      'y variableName.definition',
      '= punctuation',
      '"\\^" string',
      '; punctuation',
      'val keyword',
      'z variableName.definition',
      '= punctuation',
      '"a\\  \\" string',
      '; punctuation',
      'val keyword',
      'w variableName.definition',
      '= punctuation',
      '1 number',
    ]);
  });

  it('continues a character constant across a line gap', () => {
    const t = tokens('val c = #"\\', '   \\x"', 'val y = 2');
    expect(t[3]).toEqual(['#"\\', 'string.special']);
    expect(t[4]?.[0].trim()).toBe('\\x"');
    expect(t[4]?.[1]).toBe('string.special');
    expect(t[5]).toEqual(['val', 'keyword']);
  });

  it('splits long identifiers into the structure and the name', () => {
    const t = tokens('val m = List.map Int.toString');
    expect(t.slice(3)).toEqual([
      ['List.', 'namespace'],
      ['map', 'variableName'],
      ['Int.', 'namespace'],
      ['toString', 'variableName'],
    ]);
  });

  it('treats symbolic identifiers as operators and reserved symbols as punctuation', () => {
    const t = tokens('fun f (x :: xs) = x @ xs | f [] = [] fn y => y');
    expect(typeOf(t, '::')).toBe('operator');
    expect(typeOf(t, '@')).toBe('operator');
    expect(typeOf(t, '=>')).toBe('punctuation');
    expect(typeOf(t, '[')).toBe('bracket');
  });

  it('marks wildcards and well-known types and constants', () => {
    const t = tokens('val (_, b) : int * bool = (NONE, true)');
    expect(typeOf(t, '_')).toBe('keyword');
    expect(typeOf(t, 'int')).toBe('typeName');
    expect(typeOf(t, 'NONE')).toBe('atom');
    expect(typeOf(t, 'true')).toBe('atom');
  });
});
