/**
 * Trace lines name types as the REPL does after the declaration: a datatype
 * that a later one shadowed is ?.t, a structure's type is S.t (the website
 * prints facts with the engine's printer, so the names must be in the data).
 */
import { describe, expect, it } from 'vitest';
import { check } from '../../src/index.js';
import { factText, pipelineAvailable } from './helpers.js';

function facts(src: string, title: string): string[] {
  const r = check(`${src}\n`);
  const t = r.traces.find((x) => x.title === title);
  if (!t) throw new Error(`no trace ${title}`);
  return t.lines.map((l) => factText(t, l));
}

describe.runIf(pipelineAvailable())('type names in the trace', () => {
  it('shows a shadowed datatype as ?.t', () => {
    const lines = facts('datatype t = A\nval x = A\ndatatype t = B\nval y = x', 'val y');
    expect(lines).toContain('x : ?.t');
    expect(lines[lines.length - 1]).toBe('y : ?.t');
    expect(lines.join('\n')).not.toMatch(/(^|[^.])\bt\b/);
  });

  it('shows a type that is still in scope by its name', () => {
    const lines = facts('datatype t = A\nval x = A', 'val x');
    expect(lines[lines.length - 1]).toBe('x : t');
  });

  it('shows a datatype declared in local as ?.t', () => {
    const lines = facts(
      'local datatype t = A in val x = A end',
      'local datatype t = A in val x = A end',
    );
    expect(lines[lines.length - 1]).toBe('x : ?.t');
  });

  it('names the types in the substitution too', () => {
    const r = check('datatype t = A\nval x = A\ndatatype t = B\nval y = (fn z => z) x\n');
    const t = r.traces.find((x) => x.title === 'val y')!;
    const to = t.lines.flatMap((l) => l.bindings.map((b) => b.to));
    expect(to.some((u) => u.tag === 'con' && u.con.name === 't' && u.con.path[0] === '?')).toBe(
      true,
    );
  });
});
