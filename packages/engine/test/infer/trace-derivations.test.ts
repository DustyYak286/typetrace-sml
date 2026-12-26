/**
 * Derivations read as docs/DERIVATION-STYLE.md says: every line true, every
 * justification complete (a line cites every earlier line it needs, the
 * equations included), no type variable from nowhere, nothing stated twice.
 */
import { describe, expect, it } from 'vitest';
import { DERIVATION_RULES } from '../../src/contracts/trace.js';
import { check } from '../../src/index.js';
import { factText, pipelineAvailable } from './helpers.js';
import { derivationProblems } from './trace-check.js';

interface Line {
  readonly n: number;
  readonly fact: string;
  readonly rule: string;
  readonly from: readonly number[];
  readonly note: string;
}

function derivation(src: string, title?: string) {
  const r = check(`${src}\n`);
  const t = title ? r.traces.find((x) => x.title === title) : r.traces[r.traces.length - 1];
  if (!t) throw new Error(`no trace ${title ?? ''}`);
  const lines: Line[] = t.lines.map((l) => ({
    n: l.index,
    fact: factText(t, l),
    rule: l.rule,
    from: l.from,
    note: l.note,
  }));
  const find = (fact: string) => {
    const l = lines.find((x) => x.fact === fact);
    if (!l) throw new Error(`no line "${fact}" in\n${lines.map((x) => x.fact).join('\n')}`);
    return l;
  };
  return {
    trace: t,
    lines,
    facts: lines.map((l) => l.fact),
    find,
    problems: derivationProblems(t),
  };
}

describe.runIf(pipelineAvailable())('derivations, line by line', () => {
  describe('a written type is stated once (TRACE-11)', () => {
    it('val x : int list = [] starts from x : int list', () => {
      const d = derivation('val x : int list = [];');
      expect(d.facts[0]).toBe('x : int list');
      expect(d.problems).toEqual([]);
    });

    it('(x : int, 42 : int) states each written type once', () => {
      const d = derivation('fun f x = (x:int, 42 : int)');
      expect(d.facts.filter((f) => f === 'x : int')).toHaveLength(1);
      expect(d.facts.filter((f) => f === '42 : int')).toHaveLength(1);
      // The written type of x meets x's own type: one equation, citing both.
      const eq = d.find("'a = int");
      expect(eq.from).toEqual([2, d.find('x : int').n]);
      expect(eq.note).toBe('x cannot have two different types');
      expect(d.problems).toEqual([]);
    });

    it('a written result type is not stated again as the body', () => {
      const d = derivation('fun f (x : int) : int = 0');
      expect(d.facts.filter((f) => f === '0 : int')).toHaveLength(1);
      expect(d.problems).toEqual([]);
    });

    it('an annotated pattern (0 : int) or (iEmpty : iTree) is stated once', () => {
      const d = derivation('fun f (0 : int) : int = 1 | f (n : int) : int = n');
      expect(d.facts.filter((f) => f === '0 : int')).toHaveLength(1);
      expect(d.problems).toEqual([]);
      const e = derivation(
        'datatype iTree = iEmpty | iNode of iTree * int * iTree\nfun size (iEmpty : iTree) : int = 0 | size (iNode (l, _, r)) = 1 + size l + size r',
        'fun size',
      );
      expect(e.facts.filter((f) => f === 'iEmpty : iTree')).toHaveLength(1);
      expect(e.problems).toEqual([]);
    });
  });

  describe('no type variable from nowhere (TRACE-05)', () => {
    it('[] is first an any-type list, then the equation', () => {
      const d = derivation('val x : int list = [];');
      expect(d.facts).toEqual(['x : int list', "[] : 'a list", "'a = int", 'x : int list']);
      expect(d.find("'a = int").from).toEqual([1, 2]);
    });

    it('(x:int, y:int) as the input needs no hidden variables', () => {
      const d = derivation('fun f (x:int,y:int) = x;');
      expect(d.problems).toEqual([]);
      expect(d.facts).toContain("'a = int * int");
    });
  });

  describe('lines cite every line they need (TRACE-03)', () => {
    it('SOME x : the equation that specialized SOME is cited', () => {
      const d = derivation('fun f x = SOME x;');
      const eq = d.find("'c = 'a");
      const res = d.find("SOME x : 'a option");
      expect(res.from).toEqual([d.find("SOME : 'c -> 'c option").n, eq.n]);
    });

    it('x :: [] : the infix result cites the equation', () => {
      const d = derivation('fun f x = x :: [];');
      const res = d.find("x :: [] : 'a list");
      const op = d.find(":: : 'c * 'c list -> 'c list");
      expect(res.from[0]).toBe(op.n);
      expect(res.from).toContain(d.find("'c = 'a").n);
    });

    it('a recursive call cites the equations learned so far', () => {
      const d = derivation('fun len [] = 0 | len (_ :: t) = 1 + len t');
      const rec = d.lines.find((l) => l.rule === 'recursive-call');
      expect(rec?.fact).toBe("len : 'c list -> int");
      expect(rec?.from).toEqual([1, d.find("'a = 'c list").n, d.find("'b = int").n]);
    });

    it('a later clause cites what the earlier ones fixed', () => {
      const d = derivation('fun f 0 = 1 | f n = n');
      const n = d.lines.filter((l) => l.fact === 'n : int')[0];
      expect(n?.from).toEqual([1, d.find("'a = int").n]);
    });
  });

  describe('true reasons (TRACE-09, TRACE-02)', () => {
    it('a recursive call has its own rule', () => {
      const d = derivation('fun f x = f (x+1);');
      const rec = d.lines.find((l) => l.n > 1 && l.fact === "f : 'a -> 'b");
      expect(rec?.rule).toBe('recursive-call');
      expect(rec?.note).toBe('recursive call: f keeps its type');
      expect(DERIVATION_RULES['recursive-call'].title).toBe('Recursive call');
    });

    it('list elements agree by their own rule', () => {
      const d = derivation('fun f x = [x, 1];');
      expect(d.find("'a = int").rule).toBe('list-elements');
      expect(d.find('[x, 1] : int list').rule).toBe('list-elements');
    });

    it('a tuple has the types of its components', () => {
      const d = derivation('val p = (1, true);');
      expect(d.find('(1, true) : int * bool').rule).toBe('tuples');
    });

    it('nested constructors: the argument matches the inner pattern', () => {
      const d = derivation('fun f (SOME (SOME x)) = x;');
      expect(d.find("'c = 'd option").note).toBe("the outer SOME's argument matches SOME x");
      const e = derivation('fun f (x::y::zs) = x;');
      expect(e.find("'d = 'c").note).toBe('the tail of the list matches y::zs');
      expect(e.lines.some((l) => l.note.startsWith(':: cannot'))).toBe(false);
    });

    it('the same name bound twice is two variables, not one', () => {
      const d = derivation('fun f x = fn x => x + 1;');
      // The inner x (line 5) meets its use; the outer x (line 2) stays 'a.
      expect(d.find("'c = int")).toMatchObject({
        from: [5, 8],
        note: 'x cannot have two different types',
      });
      expect(d.facts[d.facts.length - 1]).toBe("f : 'a -> int -> int");
      const shadow = derivation('fun f (x : int) = fn (x : bool) => x;');
      expect(shadow.lines.some((l) => l.from.includes(2) && l.from.includes(6))).toBe(false);
    });
  });

  describe('declarations (TRACE-06)', () => {
    it('type pair = int * int names pair as declared', () => {
      expect(derivation('type pair = int * int;').lines[0]).toMatchObject({
        fact: 'pair = int * int',
        rule: 'type-abbreviation',
      });
      expect(derivation("type 'a p = 'a * 'a;").facts[0]).toBe("'a p = 'a * 'a");
    });

    it('an exception declaration is not a datatype', () => {
      expect(derivation('exception Oops of int;').lines[0]?.rule).toBe('exception');
    });
  });

  describe('generalization says exactly what becomes polymorphic (TRACE-10)', () => {
    it('a variable shared with the enclosing function stays', () => {
      const d = derivation('fun f x = let fun g y = x in g end;');
      const gen = d.lines.find((l) => l.rule === 'generalize');
      expect(gen?.fact).toBe("g : 'c -> 'a");
      expect(gen?.note).toBe(
        "g is polymorphic in 'c: each use can give it a different type. 'a stays: the code around g uses it",
      );
      const use = d.lines.find((l) => l.rule === 'instantiate');
      expect(use?.note).toBe("g is polymorphic in 'c: this use has its own 'e in its place");
    });

    it('the rule summary is true', () => {
      const s = DERIVATION_RULES.generalize.summary;
      expect(s).not.toMatch(/let/);
      expect(s).toMatch(/value restriction/);
    });
  });

  describe('records (TRACE-04)', () => {
    it('shows the flexible record becoming closed', () => {
      const d = derivation('fun f x = (#a x, x = {a=1,b=true});');
      const close = d.find('{a:int, ...} = {a:int, b:bool}');
      const line = d.trace.lines[close.n - 1]!;
      expect(line.bindings).toHaveLength(1);
      expect(line.bindings[0]?.to.tag).toBe('record');
      expect(d.facts[d.facts.length - 1]).toBe('f : {a:int, b:bool} -> int * bool');
      expect(d.lines[d.lines.length - 1]?.from).toContain(close.n);
      expect(d.problems).toEqual([]);
    });
  });

  describe('scoped written type variables (TRACE-01)', () => {
    it("tells an inner fun 'a g apart from the outer 'a", () => {
      const d = derivation("fun f (x:'a) = let fun 'a g (y:'a) = (x,y) in g end;");
      expect(d.facts).toContain("(x,y) : 'a * 'a2");
      expect(d.find("g : 'a2 -> 'a * 'a2").rule).toBe('generalize');
      expect(d.facts.some((f) => /'a \* 'a\b(?!2)/.test(f))).toBe(false);
      expect(d.find("y : 'a2").note).toMatch(/'a2/);
      // The website prints with the trace's names: the renaming is in them.
      expect(Object.values(d.trace.varNames)).toContain("'a2");
    });
  });

  describe('read as a teacher would', () => {
    it('applying an unknown function starts it as general as a function can be', () => {
      const d = derivation('fun twice f x = f (f x)');
      const shape = d.find("'a = 'd -> 'e");
      expect(shape.rule).toBe('start-general');
      expect(shape.note).toMatch(/so it is a function/);
      // x's expected type comes from f's type as that equation made it.
      expect(d.find("x : 'd").from).toContain(shape.n);
      expect(d.find("f x : 'e").from).toContain(shape.n);
      expect(d.problems).toEqual([]);
    });

    it('a _ brings in its own type variable, and says so', () => {
      const d = derivation('fun fst3 (x, _, _) = x');
      expect(d.find("'a = 'c * 'd * 'e").note).toBe(
        'the input is the tuple (x, _, _), with a new type variable for each _',
      );
      const c = derivation('fun f n = case n of _ => 1 | 0 => 2');
      expect(c.find("_ : 'c")).toMatchObject({ rule: 'start-general' });
      expect(c.problems).toEqual([]);
    });

    it('val bindings have their own rule and name the parts plainly', () => {
      const d = derivation('val (a, b) = (1, 2)');
      expect(d.lines.find((l) => l.fact === 'a : int')).toMatchObject({
        rule: 'val-binding',
        note: 'a is the first component of (1, 2)',
      });
      expect(derivation('val n = 1 + 2').lines[1]?.rule).toBe('val-binding');
      expect(derivation('val n : int = 3').lines.at(-1)?.note).toBe('nothing to substitute');
    });

    it('stops at an unbound name, as at a clash', () => {
      const d = derivation('fun f x = y + x');
      expect(d.lines.some((l) => l.rule === 'overload-default')).toBe(false);
      expect(d.problems).toEqual([]);
    });

    it('leaves comments out of the code it shows', () => {
      const d = derivation('fun f x = x (* plus one *) + 1');
      expect(d.facts).toContain('x + 1 : int');
    });

    it('a later clause whose result is known is worked out, not announced', () => {
      const d = derivation('fun fact 0 = 1 | fact n = n * fact (n - 1)');
      expect(d.facts.filter((f) => f === 'n * fact (n - 1) : int')).toHaveLength(1);
      expect(d.find('fact : int -> int').from).toEqual([1, 3, 6]);
    });

    it('the value restriction is named only where it keeps a variable', () => {
      const kept = derivation('fun f () = let val r = ref [] in r end');
      expect(kept.find("r : 'e list ref").rule).toBe('value-restriction');
      const shared = derivation('fun g l = let val p = rev l in p end');
      expect(shared.lines.some((l) => l.rule === 'value-restriction')).toBe(false);
      expect(shared.lines.find((l) => l.n === 11)).toMatchObject({
        fact: "p : 'd list",
        note: 'substitute into the start',
      });
    });

    it('an overloaded operator says what its type variable may be', () => {
      const d = derivation('fun add (x, y) = x + y');
      expect(d.find("+ : 'e * 'e -> 'e").note).toBe(
        "+ works on int, word or real: 'e is one of them",
      );
      // The other sizes of int and word only when the program uses one.
      const wide = derivation('val big = IntInf.fromInt 3\nfun add (x, y) = x + y', 'fun add');
      expect(wide.find("+ : 'e * 'e -> 'e").note).toBe(
        "+ works on int, word or real (or another size of int or word): 'e is one of them",
      );
    });

    it('a result is said in words', () => {
      const d = derivation('fun f x = let val id = fn y => y in id x end');
      expect(d.find("id x : 'a").note).toBe("id returns a value of type 'a");
    });
  });
});
