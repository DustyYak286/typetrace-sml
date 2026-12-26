import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { positionedChunk, smlStringLiteral, splitTopLevel } from './chunk.js';
import {
  chunkStatus,
  parseOutput,
  runSmlnj,
  runSmlnjAsync,
  smlnjAvailable,
  type OracleMessage,
  type OracleResult,
} from './smlnj.js';

describe('splitTopLevel', () => {
  const texts = (src: string) => splitTopLevel(src).map((c) => c.text.trim());

  it('splits at top-level semicolons and declaration keywords', () => {
    expect(texts('val x = 1; val y = 2\nfun f z = z')).toEqual([
      'val x = 1',
      'val y = 2',
      'fun f z = z',
    ]);
  });

  it('does not split inside let, parentheses, strings or comments', () => {
    const src =
      'val a = let val b = 1; val c = 2 in (b; c) end\n(* val no = 1; *)\nval s = "val; fun"';
    expect(texts(src)).toEqual([
      'val a = let val b = 1; val c = 2 in (b; c) end\n(* val no = 1; *)',
      'val s = "val; fun"',
    ]);
  });

  it('reads string escapes as the lexer does (\\^C is three characters)', () => {
    expect(texts('val s = "\\^\\"; val y = 1\nval c = #"\\^\\"')).toEqual([
      'val s = "\\^\\"',
      'val y = 1',
      'val c = #"\\^\\"',
    ]);
  });

  it('keeps structures, where type and and-chains together', () => {
    const src =
      'structure S = struct val x = 1 fun g y = y end\nsignature T = SIG where type t = int and type u = bool\nfun f x = x and g y = y';
    expect(texts(src)).toEqual([
      'structure S = struct val x = 1 fun g y = y end',
      'signature T = SIG where type t = int and type u = bool',
      'fun f x = x and g y = y',
    ]);
  });

  it('keeps datatype replication in one chunk', () => {
    expect(texts('datatype t = datatype order; val x = 1')).toEqual([
      'datatype t = datatype order',
      'val x = 1',
    ]);
  });

  it('keeps an expression with what follows it up to the next ;', () => {
    // SML/NJ rejects the first program ("syntax error found at VAL"), so the
    // oracle must see `double 21` and `val y = ...` together.
    expect(texts('fun double x = 2 * x;\ndouble 21\nval y = double 5;\nval z = 1')).toEqual([
      'fun double x = 2 * x',
      'double 21\nval y = double 5',
      'val z = 1',
    ]);
    expect(texts('(* note *)\ndouble 21;\nval y = 1')).toEqual([
      '(* note *)\ndouble 21',
      'val y = 1',
    ]);
  });

  it('keeps comments before a declaration with that declaration', () => {
    expect(
      texts('(* header *)\nval x = 1;\n(* about y *)\nval y = 2\n(* about f *)\nfun f z = z'),
    ).toEqual([
      '(* header *)\nval x = 1',
      '(* about y *)\nval y = 2\n(* about f *)',
      'fun f z = z',
    ]);
  });

  it('positions chunks at their original line and column', () => {
    const src = 'val x = 1;\n  val y = 2';
    const [, second] = splitTopLevel(src);
    expect(positionedChunk(src, second!)).toBe(' '.repeat(10) + '\n  val y = 2');
  });

  it('escapes SML string literals', () => {
    expect(smlStringLiteral('a"b\\c\nd\té')).toBe('"a\\"b\\\\c\\nd\\t\\195\\169"');
  });
});

describe.runIf(smlnjAvailable())('runSmlnj (needs SML/NJ)', () => {
  it('reports every declaration, even after an error', () => {
    const r = runSmlnj(
      'fun halved x = x div 2;\nfun f x = x + 1\n  | f x = x ^ "!";\nval y = halved 3;\nval r = ref [];\n',
    );
    expect(r.bindings.map((b) => [b.name, b.type])).toEqual([
      ['halved', 'int -> int'],
      ['y', 'int'],
      ['r', '?.X1 list ref'],
    ]);
    const err = r.messages.find((m) => m.severity === 'error');
    expect(err?.line).toBe(3);
    expect(err?.headline).toMatch(/operator and operand do(n't| not) agree/); // 110.79 | 110.99.3
    expect(r.messages.some((m) => m.severity === 'warning' && m.line === 5)).toBe(true);
  });

  it('still sees every declaration when the program rebinds print', () => {
    // MLton's benchmarks start with `fun print _ = ()`.
    const r = runSmlnj('fun print (_ : string) = ();\nval x = 1;\nval y = "a";\n');
    expect(r.bindings.map((b) => b.name)).toEqual(['print', 'x', 'y']);
  });

  it('runs without blocking, and gives up on a program that runs too long', async () => {
    const r = await runSmlnjAsync('val x = 1;\nval y = x + 1;\n');
    expect(r.bindings.map((b) => [b.name, b.type])).toEqual([
      ['x', 'int'],
      ['y', 'int'],
    ]);
    await expect(
      runSmlnjAsync('fun loop () = loop ();\nval _ = loop ();\n', { timeoutMs: 3000 }),
    ).rejects.toThrow(/did not finish within 3 s/);
  });

  it("removes the compiled files CM.make leaves next to a library's sources", () => {
    const dir = mkdtempSync(join(tmpdir(), 'tt-cm-'));
    try {
      mkdirSync(join(dir, 'lib'));
      writeFileSync(join(dir, 'lib/lib.cm'), 'Library structure L is $/basis.cm l.sml\n');
      writeFileSync(join(dir, 'lib/l.sml'), 'structure L = struct fun twice x = 2 * x end\n');
      mkdirSync(join(dir, '.cm')); // someone else's: left alone
      const r = runSmlnj('CM.make "lib/lib.cm";\nval y = L.twice 3;\n', { cwd: dir });
      expect(r.bindings.map((b) => [b.name, b.type])).toEqual([
        ['it', 'bool'], // CM.make succeeded
        ['y', 'int'],
      ]);
      expect(existsSync(join(dir, 'lib/.cm'))).toBe(false);
      expect(existsSync(join(dir, '.cm'))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('tells run-time exceptions from compile errors and compiler failures', () => {
    const r = runSmlnj(
      [
        'val a = 1 div 0;',
        'exception Mine of int;',
        'val b : int = raise Mine 3;',
        'val (c :: _) = [] : int list;',
        'val d : int = "x";',
        'val e = #"ab";',
        // 110.99.3's code generator fails on this one (docs/ORACLE-QUIRKS.md); 110.79 accepts it.
        'fun f x y = (f "" (fn _ => x) ^ f "hi" y) ^ "a";',
        'val g = 2;',
      ].join('\n'),
    );
    const statuses = r.chunks.map((_c, k) => chunkStatus(r, k));
    expect(statuses.slice(0, 6)).toEqual(['runtime', 'ok', 'runtime', 'runtime', 'error', 'error']);
    expect(statuses[6]).toBe(r.smlnjVersion.startsWith('110.79') ? 'ok' : 'crash');
    expect(statuses[7]).toBe('ok');
  });

  it('records datatypes and structures as declarations', () => {
    const r = runSmlnj(
      "datatype 'a tree = Empty | Node of 'a tree * 'a * 'a tree\nstructure S = struct fun g y = y end",
    );
    expect(r.chunks[0]?.declarations[0]).toBe(
      "datatype 'a tree = Empty | Node of 'a tree * 'a * 'a tree",
    );
    expect(r.chunks[1]?.declarations[0]).toContain('structure S :');
  });
});

describe('chunkStatus', () => {
  const result = (version: string, failure: string | null, messages: OracleMessage[] = []) =>
    ({
      smlnjVersion: version,
      bindings: [],
      messages,
      chunks: [{ offset: 0, ok: failure === null, failure, declarations: [] }],
    }) as OracleResult;
  const error = { chunk: 0, severity: 'error', line: 1, column: 5 } as OracleMessage;

  it('110.99.3: the exception a program raises is a run-time failure', () => {
    for (const exn of ['Div', 'Bind', 'Match', 'Overflow', 'Subscript', 'Empty', 'Option', 'Fail'])
      expect(chunkStatus(result('110.99.3', exn), 0), exn).toBe('runtime');
    expect(chunkStatus(result('110.99.3', 'MyOwnException'), 0)).toBe('runtime');
  });

  it("110.99.3: the compiler's own failures, without a message, are crashes", () => {
    expect(chunkStatus(result('110.99.3', 'Error'), 0)).toBe('crash');
    expect(chunkStatus(result('110.99.3', 'Compile'), 0)).toBe('crash');
  });

  it('a chunk with an error message is an error, whatever was raised', () => {
    expect(chunkStatus(result('110.99.3', null, [error]), 0)).toBe('error');
    expect(chunkStatus(result('110.99.3', 'Bind', [error]), 0)).toBe('error');
    expect(chunkStatus(result('110.99.3', 'Compile', [error]), 0)).toBe('error');
    expect(chunkStatus(result('110.79', 'Error', [error]), 0)).toBe('error');
  });

  it('110.79 wraps run-time exceptions; anything else raised there is a compiler bug', () => {
    expect(chunkStatus(result('110.79', 'ExnDuringExecution'), 0)).toBe('runtime');
    expect(chunkStatus(result('110.79', 'Match'), 0)).toBe('crash');
  });

  it('ok when nothing was raised', () => {
    expect(chunkStatus(result('110.99.3', null), 0)).toBe('ok');
  });
});

describe('parseOutput', () => {
  it('fails loudly when the driver itself broke instead of recording nothing', () => {
    const out = 'Standard ML of New Jersey\nstdIn:4.1 Error: unbound variable\n';
    expect(() => parseOutput(out, [0, 10], '110.99.3')).toThrow(/driver failed at chunk 0/);
  });

  it('reads messages located in the chunk files the driver loads', () => {
    const out = [
      'banner',
      '@@TT-CHUNK@@',
      '[opening /tmp/tt-oracle-x/chunk0.sml]',
      '/tmp/tt-oracle-x/chunk0.sml:2.9-2.16 Error: operator and operand do not agree [tycon mismatch]',
      '  operator domain: string',
      '@@TT-FAILED Error@@',
      '@@TT-CHUNK@@',
      '',
    ].join('\n');
    const r = parseOutput(out, [0], '110.99.3');
    expect(r.messages.map((m) => [m.line, m.column, m.endColumn, m.headline])).toEqual([
      [2, 9, 16, 'operator and operand do not agree [tycon mismatch]'],
    ]);
    expect(r.chunks[0]?.failure).toBe('Error');
  });

  it('keeps a multi-line declaration whole, up to its last end', () => {
    // 110.99.3 prints one specification per line, with `end` back at the margin.
    const out = [
      'banner',
      '@@TT-CHUNK@@',
      'signature ELEM = sig',
      '  type t',
      '  val le : t * t -> bool',
      'end',
      '@@TT-OK@@',
      '@@TT-CHUNK@@',
      'functor F(X: sig',
      '  type t',
      'end) : sig',
      '  val y : X.t -> X.t',
      'end',
      'datatype t = A',
      '@@TT-OK@@',
      '@@TT-CHUNK@@',
      '',
    ].join('\n');
    const r = parseOutput(out, [0, 10], '110.99.3');
    expect(r.chunks.map((c) => c.declarations)).toEqual([
      ['signature ELEM = sig\n  type t\n  val le : t * t -> bool\nend'],
      ['functor F(X: sig\n  type t\nend) : sig\n  val y : X.t -> X.t\nend', 'datatype t = A'],
    ]);
  });
});
