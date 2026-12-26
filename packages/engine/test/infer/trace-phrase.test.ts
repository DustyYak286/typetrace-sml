/**
 * Derivations after a failed declaration in the same phrase, and overloaded
 * operators meeting literals: no variable may appear without a line that
 * introduces or explains it.
 */
import { describe, expect, it } from 'vitest';
import { check } from '../../src/index.js';
import { factText, pipelineAvailable } from './helpers.js';

const trace = (src: string, title: string) => {
  const t = check(`${src}\n`).traces.find((x) => x.title === title);
  if (!t) throw new Error(`no trace ${title}`);
  return t.lines.map((l) => ({ fact: factText(t, l), note: l.note }));
};

describe.runIf(pipelineAvailable())('derivations across a failed declaration', () => {
  it('says a name comes from a declaration that failed earlier in the phrase', () => {
    const lines = trace('fun f x = x + true\nval y = f 1', 'val y');
    const use = lines.find((l) => l.fact.startsWith('f :'));
    expect(use?.note).toBe(
      "f's declaration failed, so SML goes on with the type it had found for it",
    );
  });

  it('joins + and a literal without a third variable', () => {
    const lines = trace('fun g x = x + 1', 'fun g');
    const equations = lines.filter((l) => /^'\w+ = '\w+$/.test(l.fact)).map((l) => l.fact);
    const introduced = new Set(
      lines.filter((l) => !/^'\w+ = /.test(l.fact)).flatMap((l) => l.fact.match(/'\w+/g) ?? []),
    );
    for (const e of equations)
      for (const v of e.match(/'\w+/g) ?? []) expect(introduced.has(v)).toBe(true);
  });
});
