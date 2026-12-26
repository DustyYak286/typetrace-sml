import * as halved from '@typetrace/engine/fixtures/halved';
import * as shout from '@typetrace/engine/fixtures/shout-error';
import { check, type CheckResult, type DecTrace } from '@typetrace/engine';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { TypeVarTable } from '../src/components/TypeVarTable';
import { fixParts, placesAndFixes } from '../src/components/Diagnostics';
import { indexProgram } from '../src/model/nodes';
import { clauseSections } from '../src/model/sections';
import { ordinal, replRenaming, typeVarRows, type TypeVarRow } from '../src/model/typevars';

const halvedTrace = halved.result.traces[0] as DecTrace;

/** A row as one readable line: 'a | x, halved's input | int | (6). */
function show(r: TypeVarRow): string {
  const role = r.role?.map((p) => (typeof p === 'string' ? p : `\`${p.code}\``)).join('') ?? '';
  const stands = [r.subject === null ? '' : `\`${r.subject}\``, role].filter(Boolean).join(', ');
  const v = r.value;
  const value = v.kind === 'type' ? v.text : v.kind === 'same' ? `same as ${v.as}` : v.kind;
  return `${r.name} | ${stands} | ${value}${r.learnedAt === null ? '' : ` | (${r.learnedAt})`}`;
}

function traceOf(source: string, title: string): { result: CheckResult; trace: DecTrace } {
  const result = check(source);
  const trace = result.traces.find((t) => t.title === title);
  if (!trace) throw new Error(`no trace ${title}`);
  return { result, trace };
}

describe('type variables table', () => {
  it('starts with what each variable stands for, before anything is known', () => {
    expect(typeVarRows(halvedTrace, 1).map(show)).toEqual([
      "'a | `halved`'s input | unknown",
      "'b | `halved`'s result | unknown",
    ]);
  });

  it('names the code a variable is the type of, and what a step learned', () => {
    const rows = typeVarRows(halvedTrace, 6);
    expect(rows.map(show)).toEqual([
      "'a | `x`, `halved`'s input | int | (6)",
      "'b | `x div 2`, `halved`'s result | unknown",
    ]);
    expect(rows.map((r) => r.touched)).toEqual([true, false]);
    expect(typeVarRows(halvedTrace, 10).map(show)).toEqual([
      "'a | `x`, `halved`'s input | int | (6)",
      "'b | `x div 2`, `halved`'s result | int | (9)",
    ]);
  });

  it('follows variables into the parts of other types, and marks what stays polymorphic', () => {
    const { trace } = traceOf(
      'fun map f [] = []\n  | map f (x :: xs) = f x :: map f xs\n',
      'fun map',
    );
    expect(typeVarRows(trace, trace.lines.length).map(show)).toEqual([
      "'a | `f`, `map`'s 1st input | 'd -> 'e | (14)",
      "'b | `map`'s 2nd input | 'd list | (4)",
      "'c | `map`'s result | 'e list | (6)",
      "'d | `x`, elements of `map`'s 2nd input | polymorphic",
      "'e | elements of `map`'s result | polymorphic",
      "'f | in this use of `::` | same as 'd | (9)",
      "'g | in this use of `::` | same as 'e | (22)",
      "'h | `x`, `f`'s input | same as 'd | (16)",
      "'i | `f x`, `f`'s result | same as 'e | (21)",
    ]);
  });

  it('never calls a value-restricted variable polymorphic', () => {
    const result = check('val r = ref []\n');
    for (const trace of result.traces) {
      const rows = typeVarRows(trace, trace.lines.length);
      expect(rows.some((r) => r.value.kind === 'polymorphic')).toBe(false);
    }
  });

  it('only describes what the steps so far have shown', () => {
    const { trace } = traceOf('fun compose (f, g) x = f (g x)\n', 'fun compose');
    // Line 3 introduces g; nothing yet says it is a function.
    expect(typeVarRows(trace, 3).map(show)).toEqual([
      "'a | `compose`'s 1st input | unknown",
      "'b | `compose`'s 2nd input | unknown",
      "'c | `compose`'s result | unknown",
      "'d | `f` | unknown",
      "'e | `g` | unknown",
    ]);
  });

  it('explains how SML/NJ renames the answer', () => {
    const { result, trace } = traceOf(
      'fun len [] = 0\n  | len (_ :: xs) = 1 + len xs\n',
      'fun len',
    );
    expect(replRenaming(trace, result.bindings[0]!.printed)).toEqual({
      printed: "'a list -> int",
      renames: [{ from: "'c", to: "'a" }],
    });
    // Nothing to rename for a monomorphic answer, or when the printings do not match.
    expect(replRenaming(halvedTrace, 'int -> int')).toBeNull();
    expect(replRenaming(trace, "'b list -> int")).toBeNull();
  });

  it('lists type variables written in the code under their own names', () => {
    const { result, trace } = traceOf("fun app (f : 'a -> 'b) (x : 'a) : 'b = f x\n", 'fun app');
    expect(typeVarRows(trace, 3).map(show)).toEqual([
      "'c | `app`'s 1st input | 'a -> 'b | (3)",
      "'d | `app`'s 2nd input | unknown",
      "'e | `app`'s result | unknown",
      "'a | written in the code | written",
      "'b | written in the code | written",
    ]);
    // At the end the written 'a is still 'a, one row, and stays polymorphic.
    const end = typeVarRows(trace, trace.lines.length).filter((r) => r.name === "'a");
    expect(end.map(show)).toEqual(["'a | `x`, written in the code | polymorphic"]);
    expect(replRenaming(trace, result.bindings[0]?.printed ?? '')).toBeNull();
  });

  it('calls every result of fun ... and ... polymorphic, not only the last', () => {
    const { trace } = traceOf('fun f x = x and g y = y\n', 'fun f and g');
    const end = typeVarRows(trace, trace.lines.length);
    expect(end.filter((r) => r.value.kind === 'polymorphic').map((r) => r.name)).toEqual([
      "'a",
      "'c",
    ]);
  });

  it("says an equality variable ''a stands for any EQUALITY type", () => {
    const { result, trace } = traceOf('fun eq x = x = x\n', 'fun eq');
    const html = renderToStaticMarkup(
      createElement(TypeVarTable, {
        trace,
        step: trace.lines.length,
        onStep: () => {},
        printed: result.bindings[0]?.printed ?? null,
      }),
    );
    expect(html).toContain('any equality type: stays polymorphic');
    expect(html).not.toContain('>any type');
  });

  it('closes a flexible record when a step learns its other fields', () => {
    const { trace } = traceOf('fun f x = (#a x, x = {a=1,b=true})\n', 'fun f');
    const end = typeVarRows(trace, trace.lines.length);
    const input = end.find((r) => r.name === "'a");
    expect(input?.value).toEqual({ kind: 'type', text: '{a:int, b:bool}' });
    // The record's "..." is not listed as a type variable of its own.
    expect(end.some((r) => r.value.kind === 'type' && r.value.text === '{b:bool}')).toBe(false);
  });

  it("names a second, inner 'a as the derivation does ('a2), in one row each", () => {
    const { trace } = traceOf("fun f (x:'a) = let fun 'a g (y:'a) = (x,y) in g end\n", 'fun f');
    const names = typeVarRows(trace, trace.lines.length).map((r) => r.name);
    expect(names.filter((n) => n === "'a")).toHaveLength(1);
    expect(names.filter((n) => n === "'a2")).toHaveLength(1);
  });

  it('writes ordinals', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 101].map(ordinal)).toEqual([
      '1st',
      '2nd',
      '3rd',
      '4th',
      '11th',
      '12th',
      '13th',
      '21st',
      '22nd',
      '101st',
    ]);
  });
});

describe('clause sections', () => {
  it('splits a fun with several clauses into start, clauses and result', () => {
    const source = 'fun map f [] = []\n  | map f (x :: xs) = f x :: map f xs\n';
    const { result, trace } = traceOf(source, 'fun map');
    const index = indexProgram(result.parse.program);
    const sections = clauseSections(trace, result.parse.program, index.spans, source);
    expect(sections).not.toBeNull();
    const keys = sections!.map((s) => s.label);
    expect(keys[0]).toBe('Start');
    expect(keys[1]).toBe('Clause 1');
    expect(keys.at(-1)).toBe('Result');
    expect(keys.slice(1, -1).every((k) => k === 'Clause 1' || k === 'Clause 2')).toBe(true);
    // Clause 1's lines come before clause 2's.
    expect(keys.lastIndexOf('Clause 1')).toBeLessThan(keys.indexOf('Clause 2'));
    expect(sections!.find((s) => s.label === 'Clause 2')?.code).toBe(
      'map f (x :: xs) = f x :: map f xs',
    );
  });

  it('puts every starting line of fun ... and ... under Start, every result under Result', () => {
    const src = 'fun f [] = 0 | f (_ :: t) = f t\nand g y = y\n';
    const { result, trace } = traceOf(src, 'fun f and g');
    const index = indexProgram(result.parse.program);
    const labels = clauseSections(trace, result.parse.program, index.spans, src)?.map(
      (s) => s.label,
    );
    expect(labels?.slice(0, 2)).toEqual(['Start', 'Start']);
    expect(labels?.slice(-2)).toEqual(['Result', 'Result']);
  });

  it('adds nothing to a single clause or a val', () => {
    const index = indexProgram(halved.result.parse.program);
    expect(
      clauseSections(halvedTrace, halved.result.parse.program, index.spans, halved.source),
    ).toBeNull();
    const shoutIndex = indexProgram(shout.result.parse.program);
    const valN = shout.result.traces[1] as DecTrace;
    expect(
      clauseSections(valN, shout.result.parse.program, shoutIndex.spans, shout.source),
    ).toBeNull();
  });
});

describe('error card', () => {
  it('puts each fix under the suspect it changes', () => {
    const d = shout.result.diagnostics[0]!;
    const { places, others } = placesAndFixes(d);
    expect(places.map((p) => p.fixes.length)).toEqual([2, 0]);
    expect(others).toEqual([]);
  });

  it('lists fixes that belong to no suspect on their own', () => {
    const d = shout.result.diagnostics[0]!;
    const { others } = placesAndFixes({
      ...d,
      fixes: d.fixes.map(({ suspect: _drop, ...f }) => f),
    });
    expect(others).toHaveLength(2);
  });

  it('puts a fix under the suspect the engine names, not the first one it touches', () => {
    const r = check('val x = [1] :: [2]\n');
    const d = r.diagnostics[0]!;
    const { places } = placesAndFixes(d);
    const front = places.find((p) =>
      p.fixes.some((f) => f.title.includes('Put the element itself in front')),
    );
    expect(front?.suspect).toBe(
      d.suspects[d.fixes.find((f) => f.title.includes('itself in front'))!.suspect!],
    );
    expect(front?.suspect.span).not.toEqual(d.span);
  });

  it('splits a fix into its action and its code, even when the code has a colon', () => {
    const r = check('val y = (1 : int) ^ "a"\n');
    const fix = r.diagnostics[0]!.fixes.find((f) => f.action?.startsWith('Turn'))!;
    expect(fixParts(fix, null)).toEqual({
      what: 'Turn 1 : int into a string',
      code: fix.title.slice('Turn 1 : int into a string: '.length),
    });
  });

  it('drops what to do from a fix when its suspect already says it', () => {
    const fix = {
      title: 'Turn n into a string: (Int.toString n)',
      action: 'Turn n into a string',
      edits: [],
      verified: true,
      confidence: 'possible' as const,
    };
    expect(fixParts(fix, 'Turn n into a string.')).toEqual({
      what: null,
      code: '(Int.toString n)',
    });
    expect(fixParts(fix, 'Something else.')).toEqual({
      what: 'Turn n into a string',
      code: '(Int.toString n)',
    });
    expect(fixParts({ ...fix, title: 'Delete the clause for []' }, null)).toEqual({
      what: 'Delete the clause for []',
      code: null,
    });
  });
});
