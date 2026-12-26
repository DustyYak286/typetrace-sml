import { describe, expect, it } from 'vitest';
import { check } from '../../src/index.js';
import { factText } from './helpers.js';
import { derivationProblems } from './trace-check.js';

function derivation(source: string) {
  const result = check(source + '\n');
  const trace = result.traces.at(-1)!;
  const lines = trace.lines.map((l) => ({
    fact: factText(trace, l),
    rule: l.rule,
    from: l.from,
    note: l.note,
  }));
  return { result, trace, lines, facts: lines.map((l) => l.fact) };
}

describe('expression evidence and evaluation order', () => {
  it('shows the condition own type, both branches, then the boolean check', () => {
    const d = derivation('fun choose x = if x then 1 else 0');
    expect(d.lines).toEqual([
      {
        fact: "choose : 'a -> 'b",
        rule: 'start-general',
        from: [],
        note: 'start with the most general type',
      },
      { fact: "x : 'a", rule: 'inputs-outputs', from: [1], note: 'x is the input' },
      {
        fact: "if x then 1 else 0 : 'b",
        rule: 'inputs-outputs',
        from: [1],
        note: 'the body is the result',
      },
      { fact: "x : 'a", rule: 'environment', from: [2], note: 'the condition of if' },
      { fact: '1 : int', rule: 'literals', from: [], note: '1 is an int' },
      { fact: '0 : int', rule: 'literals', from: [], note: '0 is an int' },
      {
        fact: 'x : bool',
        rule: 'boolean-context',
        from: [4],
        note: 'the condition of if must be a bool',
      },
      { fact: "'a = bool", rule: 'unify', from: [4, 7], note: 'x cannot have two different types' },
      {
        fact: 'if x then 1 else 0 : int',
        rule: 'if-branches',
        from: [5, 6],
        note: 'an if has the type of its branches',
      },
      {
        fact: "'b = int",
        rule: 'unify',
        from: [3, 9],
        note: 'the body cannot have two different types',
      },
      {
        fact: 'choose : bool -> int',
        rule: 'substitute',
        from: [1, 8, 10],
        note: 'substitute into the start',
      },
    ]);
    expect(derivationProblems(d.trace)).toEqual([]);
    const bad = derivation('fun bad x = if x then x + 1 else 0');
    expect(bad.result.diagnostics.find((d) => d.severity === 'error')?.code).toBe(
      'IF_CONDITION_NOT_BOOL',
    );
    expect(bad.facts.at(-1)).toBe('CLASH bool ~ int');
  });
  it('boolean operators cite both checked operands', () => {
    for (const op of ['andalso', 'orelse']) {
      const d = derivation(`fun both (x,y) = x ${op} y`);
      const result = d.lines.find((l) => l.fact === `x ${op} y : bool`)!;
      expect(result.from.length).toBeGreaterThanOrEqual(2);
      for (const name of ['x', 'y']) {
        const line = d.lines.findIndex((l) => l.fact === `${name} : bool`) + 1;
        expect(line).toBeGreaterThan(0);
        expect(result.from).toContain(line);
      }
      expect(derivationProblems(d.trace)).toEqual([]);
    }
  });
  it('case results cite the scrutinee and every arm, even when no equation is needed', () => {
    const d = derivation('fun select x = case x of true => 1 | false => 2');
    const last = d.lines.find((l) => l.fact === 'case x of true => 1 | false => 2 : int')!;
    expect(last.rule).toBe('case-arms');
    for (const fact of ['1 : int', '2 : int']) {
      expect(last.from).toContain(d.facts.indexOf(fact) + 1);
    }
    expect(derivationProblems(d.trace)).toEqual([]);
  });

  it('shows a whole function-type equation when a function is passed as an argument', () => {
    const d = derivation('fun sum xs = foldl (fn (x,acc) => x + acc) 0 xs');
    const eq = d.lines.find((l) => l.fact.includes(' -> ') && l.fact.includes(' = '));
    expect(eq).toBeDefined();
    expect(eq!.note).toBe('the first argument of foldl must have its input type');
    expect(eq!.from.length).toBeGreaterThanOrEqual(2);
    expect(
      d.lines.filter((l) => l.note.includes('second argument of foldl')).length,
    ).toBeGreaterThan(0);
    expect(derivationProblems(d.trace)).toEqual([]);
  });
  it('introduces both nested arithmetic operators generally when operands need working out', () => {
    const d = derivation('fun size n = size n + 1 + size n');
    const plus = d.lines.filter((l) => l.fact.startsWith('+ :'));
    expect(plus).toHaveLength(2);
    expect(plus.every((l) => !l.fact.includes('int'))).toBe(true);
    const halved = derivation('fun halved x = x div 2');
    expect(halved.lines).toHaveLength(10);
    expect(halved.facts[3]).toBe('div : int * int -> int');
  });
  it('decomposes a whole function equation by citing it', () => {
    const d = derivation('fun sum xs = foldl (fn (x,acc) => x + acc) 0 xs');
    const i = d.lines.findIndex((l) => l.fact.includes(' -> ') && l.fact.includes(' = '));
    expect(d.lines[i + 1]!.from).toEqual([i + 1]);
    expect(d.lines[i + 2]!.from).toEqual([i + 1]);
    expect(
      d.lines.filter((l) => l.note.includes('returns') && l.note.includes('fn (')),
    ).toHaveLength(0);
  });
  it('shows defaulting after the equations that connected the operands', () => {
    const d = derivation('fun add (x,y) = x + y');
    const def = d.lines.find((l) => l.rule === 'overload-default')!;
    expect(def.note).toContain('defaults to int');
    expect(def.from.length).toBeGreaterThan(0);
    expect(d.facts.at(-1)).toBe('add : int * int -> int');
  });

  it('states a left operand requirement before working out a compound right operand', () => {
    const d = derivation('fun f x = x + (x div 2)');
    const op = d.lines.findIndex((l) => l.fact.startsWith('div :'));
    const use = d.lines.findIndex((l) => l.note === 'x is the left operand of +');
    expect(use).toBeGreaterThan(0);
    expect(use).toBeLessThan(op);
    expect(derivationProblems(d.trace)).toEqual([]);
  });
  it('blames the operand + cannot work on, not the number', () => {
    // SML/NJ reports operator domain bool * bool here; the same two types at
    // the same place, but "+ needs a bool" would mislead: + never takes bools.
    const d = derivation('val bad = true + 1');
    expect(d.facts).toContain('+ : int * int -> int');
    expect(d.facts.at(-1)).toBe('CLASH int ~ bool');
    expect(d.result.diagnostics.find((d) => d.severity === 'error')?.message).toBe(
      'The left operand of + must be an int, but true is a bool',
    );
  });

  it('uses the same boolean rule for while', () => {
    const loop = derivation('fun loop x = while x do ()');
    expect(loop.lines.find((l) => l.fact === 'x : bool')?.rule).toBe('boolean-context');
  });
  it('states a raised function body before checking the exception', () => {
    const raised = derivation('fun fail x = raise Fail "bad"');
    expect(
      raised.lines.some((l) => l.rule === 'inputs-outputs' && l.fact.startsWith('raise ')),
    ).toBe(true);
    expect(derivationProblems(raised.trace)).toEqual([]);
  });
  it('cites the literal when a wider integer literal defaults', () => {
    const d = derivation('val x = (1, IntInf.fromInt)');
    const literal = d.lines.findIndex((l) => l.fact.startsWith('1 :')) + 1;
    expect(d.lines.find((l) => l.rule === 'overload-default')?.from).toEqual([literal]);
  });
  it('shows the case object-to-pattern link when it teaches something, never as t = t', () => {
    // Already the same type on both sides (bool and bool): nothing to learn, no line,
    // as for an operand that already has the operator's type.
    const same = derivation('val x = case true of true => 1 | false => 2');
    expect(same.lines.find((l) => l.note === 'true is matched against the patterns')).toBe(
      undefined,
    );
    expect(same.facts.some((f) => /^(\S+) = \1$/.test(f))).toBe(false);
    expect(derivationProblems(same.trace)).toEqual([]);
    // The patterns teach the value's type: the link is shown and cited.
    const d = derivation('fun f xs = case xs of [] => 0 | y :: _ => y');
    const link = d.lines.find((l) => l.note === 'xs is matched against the patterns');
    expect(link?.fact).toBe("'a = int list");
    expect(link!.from.length).toBeGreaterThanOrEqual(2);
    expect(
      d.lines.find((l) => l.fact === 'case xs of [] => 0 | y :: _ => y : int')?.from,
    ).toContain(d.lines.indexOf(link!) + 1);
    expect(derivationProblems(d.trace)).toEqual([]);
  });
});

describe('handlers', () => {
  it('a lone wildcard handler states its pattern before the exn check', () => {
    // SML/NJ types the handler's rules first, then checks the domain is exn.
    const d = derivation('val x = 1 handle _ => 2');
    expect(d.facts).toEqual([
      "x : 'a",
      "1 handle _ => 2 : 'a",
      '1 : int',
      "_ : 'b",
      '2 : int',
      "'b = exn",
      "'a = int",
      'x : int',
    ]);
    expect(d.lines[5]!.from).toEqual([4]);
    expect(derivationProblems(d.trace)).toEqual([]);
  });
});
