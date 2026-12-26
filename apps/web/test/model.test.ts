import * as halved from '@typetrace/engine/fixtures/halved';
import * as shout from '@typetrace/engine/fixtures/shout-error';
import { describe, expect, it } from 'vitest';
import { bindingLine } from '../src/components/Bindings';
import { complementSpans, hoverAt, indexProgram, shorten, topDecAt } from '../src/model/nodes';
import { applySubst, factText, learnedUpTo, traceNamer, typePieces } from '../src/model/trace';
import { arrow, intType, listOf, tvar, type DecTrace } from '@typetrace/engine';

const halvedSource = halved.source;
const shoutSource = shout.source;

const halvedIndex = indexProgram(halved.result.parse.program);
const halvedTrace = halved.result.traces[0] as DecTrace;

describe('hover types', () => {
  const at = (pos: number) => hoverAt(halved.result, halvedIndex, halvedSource, pos);

  it('shows the final type of a function name', () => {
    expect(at(5)).toMatchObject({ text: 'halved', type: 'int -> int', final: true });
  });

  it('shows the innermost expression', () => {
    expect(at(15)).toMatchObject({ text: 'x', type: 'int', final: false });
    expect(at(18)).toMatchObject({ text: 'div', type: 'int * int -> int' });
    expect(at(21)).toMatchObject({ text: '2', type: 'int' });
    // Between operands: the whole application.
    expect(at(16)).toMatchObject({ text: 'x div 2', type: 'int' });
  });

  it('shows nothing outside typed code', () => {
    expect(at(1)).toBeNull();
  });

  it('respects the side of the caret at a boundary', () => {
    // Offset 12 is just after the parameter x (11..12).
    expect(hoverAt(halved.result, halvedIndex, halvedSource, 12, -1)?.text).toBe('x');
    expect(hoverAt(halved.result, halvedIndex, halvedSource, 12, 1)).toBeNull();
  });

  it('names type variables as the declaration trace does', () => {
    const idx = indexProgram(shout.result.parse.program);
    expect(hoverAt(shout.result, idx, shoutSource, 31)).toMatchObject({
      text: 'shout',
      type: 'string -> string',
    });
  });
});

describe('program index', () => {
  it('finds the declaration at a position', () => {
    const idx = indexProgram(shout.result.parse.program);
    expect(topDecAt(idx, 3)).toBe(0);
    expect(topDecAt(idx, 30)).toBe(1);
    expect(topDecAt(idx, 21)).toBe(0);
  });

  it('shortens long code for tooltips', () => {
    expect(shorten('let\n  val x = 1\nin x end')).toBe('let val x = 1 in x end');
    expect(shorten('a'.repeat(100), 10)).toBe(`${'a'.repeat(9)}…`);
  });
});

describe('trace display', () => {
  it('prints facts in standard notation', () => {
    const namer = traceNamer(halvedTrace);
    expect(halvedTrace.lines.map((l) => factText(l.fact, namer))).toEqual([
      "halved : 'a -> 'b",
      "x : 'a",
      "x div 2 : 'b",
      'div : int * int -> int',
      'x : int',
      "'a = int",
      '2 : int',
      'x div 2 : int',
      "'b = int",
      'halved : int -> int',
    ]);
  });

  it('collects what was learned up to a step', () => {
    expect(learnedUpTo(halvedTrace, 5)).toEqual([]);
    expect(learnedUpTo(halvedTrace, 6).map((b) => b.line)).toEqual([6]);
    expect(learnedUpTo(halvedTrace, 10).map((b) => b.line)).toEqual([6, 9]);
  });

  it('splits a printed type around its type variables', () => {
    expect(typePieces("('a -> ''b) list")).toEqual([
      { text: '(', tyvar: false },
      { text: "'a", tyvar: true },
      { text: ' -> ', tyvar: false },
      { text: "''b", tyvar: true },
      { text: ') list', tyvar: false },
    ]);
    expect(typePieces('int')).toEqual([{ text: 'int', tyvar: false }]);
  });

  it('resolves chains of bindings', () => {
    const subst = new Map([
      [1, listOf(tvar(0))],
      [0, intType],
    ]);
    expect(applySubst(arrow(tvar(1), tvar(2)), subst)).toEqual(arrow(listOf(intType), tvar(2)));
  });

  it('stops on a cyclic substitution instead of looping', () => {
    const subst = new Map([[0, listOf(tvar(0))]]);
    expect(() => applySubst(tvar(0), subst)).not.toThrow();
  });
});

describe('binding lines', () => {
  it('prints like the REPL, without values', () => {
    expect(bindingLine(halved.result.bindings[0]!)).toBe('val halved : int -> int');
    expect(
      bindingLine({
        name: 'tree',
        kind: 'datatype',
        scheme: null,
        printed: "datatype 'a tree = Empty | Node of 'a tree * 'a * 'a tree",
        dec: 1,
        span: { start: 0, end: 1 },
      }),
    ).toBe("datatype 'a tree = Empty | Node of 'a tree * 'a * 'a tree");
  });
});

describe('complementSpans', () => {
  it('returns the gaps between spans, merging overlaps', () => {
    const s = (start: number, end: number) => ({ start, end });
    expect(complementSpans([s(5, 8), s(2, 4), s(3, 6)], 12)).toEqual([s(0, 2), s(8, 12)]);
    expect(complementSpans([], 3)).toEqual([s(0, 3)]);
    expect(complementSpans([s(0, 3)], 3)).toEqual([]);
  });
});
