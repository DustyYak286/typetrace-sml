import { describe, expect, it } from 'vitest';
import { EXTERNAL_SOURCES, exercismProgram, isSafe } from './external-corpus.js';

describe('EXTERNAL_SOURCES', () => {
  it('pins every source to a commit and gives each its own folder', () => {
    for (const s of EXTERNAL_SOURCES) expect(s.commit).toMatch(/^[0-9a-f]{40}$/);
    const names = EXTERNAL_SOURCES.map((s) => s.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it('builds programs from the downloaded files', () => {
    const hamlet = EXTERNAL_SOURCES.find((s) => s.name === 'hamlet');
    const files = new Map([
      ['test/a.sml', 'val a = 1\n'],
      ['test/sub/b.sml', 'val b = 2\n'],
      ['test/c.sml', 'val _ = OS.Process.exit OS.Process.success\n'],
    ]);
    expect(hamlet?.programs(files)).toEqual([{ path: 'a.sml', text: 'val a = 1\n' }]);
    const regression = EXTERNAL_SOURCES.find((s) => s.name === 'mlton-regression');
    const more = new Map([
      ['regression/ok.sml', 'val x = 1\n'],
      ['regression/loop.sml', 'fun f () = f ()\nval _ = f ()\n'],
      ['regression/loop.nonterm', ''],
      ['regression/fail/bad.sml', 'val x : int = ""\n'],
    ]);
    expect(regression?.programs(more).map((p) => p.path)).toEqual(['ok.sml', 'fail/bad.sml']);
  });
});

describe('isSafe', () => {
  it('keeps out code that would end the session or touch the machine', () => {
    expect(isSafe('val x = List.map (fn y => y + 1) [1, 2]')).toBe(true);
    expect(isSafe('val _ = OS.Process.exit OS.Process.failure')).toBe(false);
    expect(isSafe('val f = TextIO.openOut "x"')).toBe(false);
    expect(isSafe('val _ = MLton.GC.collect ()')).toBe(false);
    expect(isSafe('val f = _import "f" : int -> int;')).toBe(false);
  });
});

describe('exercismProgram', () => {
  const testlib =
    'structure Expect = struct fun eq a b = PolyML.makestring a = PolyML.makestring b end\n';
  const example = 'fun double x = 2 * x\n';
  const test =
    'use "testlib.sml";\nuse "double.sml";\n\nval t = Expect.eq (double 1) 2\n\nval _ = Test.run t\n';
  const text = exercismProgram('double', testlib, example, test);

  it('joins library, solution and tests without the use lines or the final run', () => {
    expect(text).toContain('fun double x = 2 * x');
    expect(text).toContain('val t = Expect.eq (double 1) 2');
    expect(text).not.toMatch(/\buse "/);
    expect(text).not.toContain('Test.run');
  });

  it("replaces Poly/ML's makestring, which SML/NJ does not have", () => {
    expect(text).not.toMatch(/PolyML\.makestring [ab]/);
    expect(text).toContain('(fn _ => "(value)") a');
  });
});
