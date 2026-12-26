/**
 * Libraries loaded with CM.make: what the program sees of a
 * library's signatures and its opaquely ascribed structures.
 */
import { describe, expect, it } from 'vitest';
import { initialEnv } from '../../src/basis/initial.js';
import { check } from '../../src/check/index.js';
import type { CheckResult } from '../../src/contracts/result.js';
import { parse } from '../../src/parse/index.js';
import { afterCmMake, cmMakePath, loadLibrary, type Library } from '../../src/modules/library.js';
import { counterSupply } from '../../src/modules/supply.js';

const QUEUE: Library = {
  signatures: `signature QUEUE =
sig
  type 'a queue
  type 'a cmp = 'a * 'a -> order
  datatype 'a view = NIL | CONS of 'a * 'a queue
  exception Empty
  val empty : unit -> 'a queue
  val push : 'a * 'a queue -> 'a queue
  val view : 'a queue -> 'a view
  val sort : 'a cmp -> 'a queue -> 'a queue
end`,
  structures: [{ name: 'Q', sig: 'QUEUE' }],
};

// Stamps far from the program's own, as the checker's supply would give.
const withQueue = () => loadLibrary(QUEUE, initialEnv(), counterSupply(1_000_000, 1_000_000));

const collapse = (s: string) => s.replace(/\s+/g, ' ').trim();

function printed(r: CheckResult, name: string): string {
  const b = r.bindings.find((x) => x.name === name);
  if (!b) throw new Error(`no binding ${name}`);
  return collapse(b.printed);
}

const errors = (r: CheckResult) =>
  r.diagnostics.filter((d) => d.severity === 'error').map((d) => d.smlnjMessage);

describe('cmMakePath', () => {
  const pathOf = (src: string) => {
    const dec = parse(src).program?.decs[0]?.dec;
    if (!dec || dec.kind === 'SignatureDec' || dec.kind === 'FunctorDec') return null;
    return cmMakePath(dec);
  };

  it('finds the library a top-level CM.make loads', () => {
    expect(pathOf('val _ = CM.make "lib/queue.cm"')).toBe('lib/queue.cm');
    expect(pathOf('CM.make "lib/sources.cm";')).toBe('lib/sources.cm');
    expect(pathOf('val ok = CM.make "a.cm"')).toBe('a.cm');
  });

  it('ignores anything else', () => {
    expect(pathOf('val _ = make "a.cm"')).toBeNull();
    expect(pathOf('val _ = CM.make s')).toBeNull();
    expect(pathOf('val _ = Other.make "a.cm"')).toBeNull();
    expect(pathOf('fun f () = CM.make "a.cm"')).toBeNull();
    expect(pathOf('val a = 1 and b = CM.make "a.cm"')).toBeNull();
  });
});

describe('loadLibrary', () => {
  it('binds the signatures and the structures', () => {
    const env = withQueue();
    expect(env.signatures.has('QUEUE')).toBe(true);
    expect(env.structures.has('Q')).toBe(true);
    expect(initialEnv().structures.has('Q')).toBe(false);
  });

  it('gives the structure abstract types named by its path', () => {
    const r = check(
      `val q = Q.push (1, Q.empty ())
fun pop q = case Q.view q of Q.NIL => NONE | Q.CONS (x, rest) => SOME (x, rest)
val s = Q.sort Int.compare q`,
      { env: withQueue() },
    );
    expect(errors(r)).toEqual([]);
    expect(printed(r, 'q')).toBe('int Q.queue');
    expect(printed(r, 'pop')).toBe("'a Q.queue -> ('a * 'a Q.queue) option");
    expect(printed(r, 's')).toBe('int Q.queue');
  });

  it('keeps the abstract type abstract', () => {
    const r = check('val l : int list = Q.empty ()', { env: withQueue() });
    expect(errors(r).length).toBe(1);
  });

  it('lets a program match its own structure against the library signature', () => {
    const r = check(
      `structure L :> QUEUE = struct
  type 'a queue = 'a list
  type 'a cmp = 'a * 'a -> order
  datatype 'a view = NIL | CONS of 'a * 'a queue
  exception Empty
  fun empty () = []
  fun push (x, q) = q @ [x]
  fun view [] = NIL | view (x :: q) = CONS (x, q)
  fun sort _ q = q
end`,
      { env: withQueue() },
    );
    expect(errors(r)).toEqual([]);
  });

  it('reports a mismatch with the library signature against the program, not the library', () => {
    const r = check("structure L : QUEUE = struct type 'a queue = 'a list end", {
      env: withQueue(),
    });
    expect(errors(r).length).toBeGreaterThan(0);
    for (const d of r.diagnostics) expect(d.span.end).toBeLessThanOrEqual(56);
  });
});

describe('CM.make', () => {
  const libraries = new Map([['queue.cm', QUEUE]]);
  const load = (src: string) => {
    const dec = parse(src).program?.decs[0]?.dec;
    if (!dec || dec.kind === 'SignatureDec' || dec.kind === 'FunctorDec') throw new Error('parse');
    return afterCmMake(dec, initialEnv(), counterSupply(1_000_000, 1_000_000), libraries);
  };

  it('binds what the library exports, whatever folder it is in', () => {
    for (const path of ['queue.cm', 'lib/queue.cm']) {
      const env = load(`val _ = CM.make "${path}"`);
      expect(env.signatures.has('QUEUE')).toBe(true);
      expect(env.structures.has('Q')).toBe(true);
    }
  });

  it('other libraries and other declarations bind nothing', () => {
    expect(load('val _ = CM.make "lib/other.cm"').structures.has('Q')).toBe(false);
    expect(load('val x = 1').structures.has('Q')).toBe(false);
  });

  it('without libraries, nothing is bound', () => {
    const r = check('CM.make "queue.cm";\nval f = Q.push;');
    expect(r.diagnostics.map((d) => d.code)).toEqual(['UNBOUND_STRUCTURE']);
  });

  it("only the Basis's CM loads a library", () => {
    // SML/NJ: "unbound structure: Q in path Q.push".
    const r = check(
      `structure CM = struct fun make (_ : string) = true end;
val _ = CM.make "queue.cm";
val f = Q.push;`,
      { libraries },
    );
    expect(r.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code)).toEqual([
      'UNBOUND_STRUCTURE',
    ]);
    // The Basis's CM under its own name still does.
    const s = check(
      `structure CM = CM;
val _ = CM.make "queue.cm";
val f = Q.push;`,
      { libraries },
    );
    expect(errors(s)).toEqual([]);
    expect(printed(s, 'f')).toBe("'a * 'a Q.queue -> 'a Q.queue");
  });

  it('abstract library types are not equality types', () => {
    const r = check('CM.make "queue.cm";\nval same = Q.empty () = Q.empty ()', { libraries });
    expect(errors(r).length).toBe(1);
  });

  it('loading the library again binds the same structures (CM reuses an unchanged library)', () => {
    const r = check(
      `CM.make "lib/queue.cm";
val x : int Q.queue = Q.empty ();
structure Q = struct end;
signature QUEUE = sig end;
CM.make "lib/queue.cm";
val y : int Q.queue = x;
structure S2 : QUEUE = Q;`,
      { libraries },
    );
    expect(errors(r)).toEqual([]);
    expect(printed(r, 'y')).toBe('int Q.queue');
    expect(printed(r, 'S2')).toBe('structure S2 : QUEUE');
  });

  it("is elaborated on its own: the program's types do not change it", () => {
    const r = check(
      `datatype order = Mine;
CM.make "queue.cm";
val s = Q.sort Int.compare (Q.push (1, Q.empty ()));`,
      { libraries },
    );
    expect(errors(r)).toEqual([]);
    expect(printed(r, 's')).toBe('int Q.queue');
  });
});
