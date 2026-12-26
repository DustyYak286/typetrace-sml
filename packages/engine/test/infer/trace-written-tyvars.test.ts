/**
 * How a derivation names type variables: those written in the code keep
 * their names, and fresh ones never reuse them.
 */
import { describe, expect, it } from 'vitest';
import { check } from '../../src/index.js';
import { factText, pipelineAvailable } from './helpers.js';

const lines = (src: string, dec = 0) => {
  const t = check(`${src}\n`).traces[dec];
  if (!t) throw new Error('no trace');
  return t.lines.map((l) => ({ fact: factText(t, l), note: l.note }));
};

describe.runIf(pipelineAvailable())('derivation names', () => {
  const app = lines("fun app (f : 'a -> 'b) (x : 'a) : 'b = f x");

  it("gives fresh variables names the code does not use ('c = 'a -> 'b, not 'a = 'a -> 'b)", () => {
    expect(app[0]?.fact).toBe("app : 'c -> 'd -> 'e");
    expect(app.map((l) => l.fact)).toContain("'c = 'a -> 'b");
  });

  it('ends on the written names, as SML/NJ prints them', () => {
    expect(app[app.length - 1]?.fact).toBe("app : ('a -> 'b) -> 'a -> 'b");
  });

  it('states a written type once (f : T, not f : T : T)', () => {
    expect(app[1]?.fact).toBe("f : 'a -> 'b");
  });

  it('leaves "from (1)" of a recursive call to the reference list', () => {
    const len = lines('fun len [] = 0 | len (_ :: t) = 1 + len t');
    const rec = len.find((l) => l.note.startsWith('recursive call'));
    expect(rec?.note).toBe('recursive call: len keeps its type');
  });
});
