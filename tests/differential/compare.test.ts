import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Diagnostic } from '../../packages/engine/src/contracts/diagnostics.js';
import * as shout from '../../packages/engine/fixtures/shout-error.js';
import { check } from '../../packages/engine/src/index.js';
import { REPO_ROOT, snapshotPath } from '../../tools/oracle/corpus.js';
import { runSmlnj, smlnjAvailable, type OracleResult } from '../../tools/oracle/smlnj.js';
import { compareWithOracle } from './compare.js';

// The fixture's own program, run through SML/NJ (110.99.3 in CI).
describe.runIf(smlnjAvailable())('compareWithOracle on the reference fixture', () => {
  const oracle = smlnjAvailable() ? runSmlnj(shout.source) : (null as unknown as OracleResult);

  it('accepts the reference error fixture against real SML/NJ output', () => {
    const cmp = compareWithOracle(shout.source, oracle, shout.result);
    expect(cmp.mismatches).toEqual([]);
    expect(cmp.bindingsMatched).toBe(1);
    expect(cmp.chunksMatched).toBe(2);
  });

  it('flags a wrong type and a missing error', () => {
    const wrong = {
      ...shout.result,
      bindings: shout.result.bindings.map((b) => ({ ...b, printed: "'a -> string" })),
      diagnostics: [],
    };
    const kinds = compareWithOracle(shout.source, oracle, wrong).mismatches.map((m) => m.kind);
    expect(kinds).toEqual(['binding-type', 'error-missing']);
  });
});

describe('compareWithOracle and SML/NJ failures', () => {
  const oracle: OracleResult = {
    smlnjVersion: '110.99.3',
    bindings: [{ chunk: 2, name: 'y', type: 'int', normalized: 'int' }],
    messages: [],
    chunks: [
      { offset: 0, ok: false, failure: 'ExnDuringExecution', declarations: [] },
      { offset: 17, ok: false, failure: 'Error', declarations: [] },
      { offset: 40, ok: true, failure: null, declarations: [] },
    ],
  };
  const binding = (name: string, start: number) => ({
    kind: 'val' as const,
    name,
    printed: 'int',
    span: { start, end: start + 1 },
  });

  it('ignores bindings of chunks that raised at run time and of compiler crashes', () => {
    const result = {
      ...shout.result,
      bindings: [binding('x', 0), binding('z', 20), binding('y', 40)],
      diagnostics: [],
    } as unknown as typeof shout.result;
    const cmp = compareWithOracle('', oracle, result);
    expect(cmp.mismatches).toEqual([]);
    expect(cmp.bindingsMatched).toBe(1);
    expect(cmp.chunksTotal).toBe(2);
  });

  it('skips later chunks that use a name declared by a crashed chunk', () => {
    // SML/NJ crashes on chunk 0, so f stays unbound there: chunk 1 is an
    // "unbound variable" in SML/NJ, while chunk 2 does not use f.
    const source = 'fun f x = f x;\nval y = f 1;\nval z = 2;\n';
    const unbound = 'unbound variable or constructor: f';
    const crashed: OracleResult = {
      smlnjVersion: '110.99.3',
      bindings: [{ chunk: 2, name: 'z', type: 'int', normalized: 'int' }],
      messages: [
        {
          chunk: 1,
          severity: 'error',
          line: 2,
          column: 9,
          endLine: 2,
          endColumn: 10,
          headline: unbound,
          text: unbound,
        },
      ],
      chunks: [
        { offset: 0, ok: false, failure: 'Error', declarations: [] },
        { offset: 15, ok: true, failure: null, declarations: [] },
        { offset: 28, ok: true, failure: null, declarations: [] },
      ],
    };
    const result = (z: string) =>
      ({
        ...shout.result,
        bindings: [binding('f', 4), binding('y', 19), { ...binding('z', 32), printed: z }],
        diagnostics: [],
      }) as unknown as typeof shout.result;
    const cmp = compareWithOracle(source, crashed, result('int'));
    expect(cmp.mismatches).toEqual([]);
    expect(cmp.chunksTotal).toBe(1);
    expect(cmp.bindingsMatched).toBe(1);
    // The chunk that does not use f is still compared.
    const kinds = compareWithOracle(source, crashed, result('bool')).mismatches.map((m) => m.kind);
    expect(kinds).toEqual(['binding-type']);
  });

  it('also skips later uses of a name whose declaration raised', () => {
    const source = 'val x = hd [];\nval y = x + 1;\n';
    const unbound = 'unbound variable or constructor: x';
    const raised: OracleResult = {
      smlnjVersion: '110.99.3',
      bindings: [],
      messages: [
        {
          chunk: 1,
          severity: 'error',
          line: 2,
          column: 9,
          endLine: 2,
          endColumn: 10,
          headline: unbound,
          text: unbound,
        },
      ],
      chunks: [
        { offset: 0, ok: false, failure: 'ExnDuringExecution', declarations: [] },
        { offset: 15, ok: true, failure: null, declarations: [] },
      ],
    };
    const result = {
      ...shout.result,
      bindings: [binding('x', 4), binding('y', 19)],
      diagnostics: [],
    } as unknown as typeof shout.result;
    const cmp = compareWithOracle(source, raised, result);
    expect(cmp.mismatches).toEqual([]);
    expect(cmp.chunksTotal).toBe(1);
  });

  describe('which later chunks a lost name hides', () => {
    const message = (chunk: number, line: number, headline: string) => ({
      chunk,
      severity: 'error' as const,
      line,
      column: 9,
      endLine: line,
      endColumn: 10,
      headline,
      text: headline,
    });
    /** One chunk per line; each line's first `val`/`fun` names its binding (with its printed type). */
    const run = (
      lines: readonly string[],
      statuses: readonly (string | null)[],
      oracleBindings: OracleResult['bindings'],
      messages: OracleResult['messages'],
      printed: readonly string[],
    ) => {
      const source = lines.map((l) => l + '\n').join('');
      const offsets = lines.map((_l, k) => lines.slice(0, k).join('\n').length + (k > 0 ? 1 : 0));
      const oracle: OracleResult = {
        smlnjVersion: '110.99.3',
        bindings: oracleBindings,
        messages,
        chunks: offsets.map((offset, k) => ({
          offset,
          ok: statuses[k] === null,
          failure: statuses[k] ?? null,
          declarations: [],
        })),
      };
      const bindings = lines.map((l, k) => {
        const name = /^(?:val|fun) (\w+)/.exec(l)?.[1] as string;
        return { ...binding(name, (offsets[k] as number) + 4), printed: printed[k] };
      });
      return compareWithOracle(source, oracle, {
        ...shout.result,
        bindings,
        diagnostics: [],
      } as unknown as typeof shout.result);
    };

    it('ignores the name in comments, strings and unrelated chunks', () => {
      const cmp = run(
        ['val x = 1 div 0;', 'val y = 1 (* x *);', 'val s = "x";', 'val z = x + 1;'],
        ['ExnDuringExecution', null, null, null],
        [
          { chunk: 1, name: 'y', type: 'int', normalized: 'int' },
          { chunk: 2, name: 's', type: 'string', normalized: 'string' },
        ],
        [message(3, 4, 'unbound variable or constructor: x')],
        ['int', 'bool', 'string', 'int'],
      );
      // y is compared (and wrong); only the chunk SML/NJ says uses x is skipped.
      expect(cmp.mismatches.map((m) => m.detail)).toEqual(['y: SML/NJ int, engine bool']);
      expect(cmp.chunksTotal).toBe(3);
    });

    it('skips uses of a name whose lost declaration shadowed an older one', () => {
      // SML/NJ still sees x = "s", so y type checks there; the engine's x is an int.
      const cmp = run(
        ['val x = "s";', 'val x = 1 div 0;', 'val y = x ^ "!";', 'val w = 2;'],
        [null, 'ExnDuringExecution', null, null],
        [
          { chunk: 0, name: 'x', type: 'string', normalized: 'string' },
          { chunk: 2, name: 'y', type: 'string', normalized: 'string' },
          { chunk: 3, name: 'w', type: 'int', normalized: 'int' },
        ],
        [],
        ['string', 'int', 'int', 'int'],
      );
      expect(cmp.mismatches).toEqual([]);
      expect(cmp.chunksTotal).toBe(3);
    });

    it('compares a chunk that binds the lost name again, and what follows', () => {
      const cmp = run(
        ['val x = 1 div 0;', 'val x = 2;', 'val w = x;'],
        ['ExnDuringExecution', null, null],
        [
          { chunk: 1, name: 'x', type: 'int', normalized: 'int' },
          { chunk: 2, name: 'w', type: 'int', normalized: 'int' },
        ],
        [],
        ['int', 'int', 'bool'],
      );
      expect(cmp.mismatches.map((m) => m.detail)).toEqual(['w: SML/NJ int, engine bool']);
    });
  });

  it('skips the chunks of a documented oracle quirk, and only those', () => {
    // SML/NJ accepts chunk 1 (a quirk); the engine rejects it. Chunk 2 uses x normally.
    const source = 'val x = 1;\nval y : int = x;\nval z = x;\n';
    const quirky: OracleResult = {
      smlnjVersion: '110.99.3',
      bindings: [
        { chunk: 0, name: 'x', type: 'int', normalized: 'int' },
        { chunk: 1, name: 'y', type: 'int', normalized: 'int' },
        { chunk: 2, name: 'z', type: 'int', normalized: 'int' },
      ],
      messages: [],
      chunks: [0, 11, 28].map((offset) => ({ offset, ok: true, failure: null, declarations: [] })),
    };
    const result = (z: string) =>
      ({
        ...shout.result,
        bindings: [binding('x', 4), { ...binding('z', 32), printed: z }],
        diagnostics: [{ ...shout.result.diagnostics[0]!, span: { start: 25, end: 26 } }],
      }) as unknown as typeof shout.result;
    const kinds = (z: string, quirkChunks?: number[]) =>
      compareWithOracle(source, quirky, result(z), { quirkChunks }).mismatches.map((m) => m.kind);
    expect(kinds('int')).toEqual(['binding-missing', 'binding-missing', 'error-extra']);
    expect(kinds('int', [1])).toEqual([]);
    expect(kinds('bool', [1])).toEqual(['binding-type']);
  });

  it('still requires no error in a chunk that only failed at run time', () => {
    const result = {
      ...shout.result,
      bindings: [binding('y', 40)],
      diagnostics: [{ ...shout.result.diagnostics[0]!, span: { start: 2, end: 5 } }],
    } as unknown as typeof shout.result;
    const kinds = compareWithOracle('', oracle, result).mismatches.map((m) => m.kind);
    expect(kinds).toEqual(['error-extra']);
  });
});

describe('compareWithOracle and phrases split into chunks', () => {
  // SML/NJ compiles `val x = 1 + true val y = x ^ "a"` (no `;` between) as
  // one phrase and reports only 1 + true; the oracle compiles the two chunks
  // separately and also says x is unbound.
  const message = (chunk: number, line: number, column: number, headline: string) => ({
    chunk,
    severity: 'error' as const,
    line,
    column,
    endLine: line,
    endColumn: column + 1,
    headline,
    text: headline,
  });
  const mismatch = 'operator and operand do not agree [overload - bad instantiation]';
  const oracleFor = (source: string, messages: OracleResult['messages']): OracleResult => ({
    smlnjVersion: '110.99.3',
    bindings: [],
    messages,
    chunks: source
      .split(/(?=val )/)
      .reduce<{ offset: number; ok: boolean; failure: null; declarations: [] }[]>(
        (acc, piece, i, all) => [
          ...acc,
          {
            offset: all.slice(0, i).join('').length,
            ok: !messages.some((m) => m.chunk === i),
            failure: null,
            declarations: [],
          },
        ],
        [],
      ),
  });

  it('drops "unbound" for a name whose declaration failed earlier in the phrase', () => {
    const source = 'val x = 1 + true\nval y = x ^ "a";\nval z = y;\n';
    const oracle = oracleFor(source, [
      message(0, 1, 9, mismatch),
      message(1, 2, 9, 'unbound variable or constructor: x'),
      message(2, 3, 9, 'unbound variable or constructor: y'),
    ]);
    const cmp = compareWithOracle(source, oracle, check(source));
    expect(cmp.mismatches).toEqual([]);
    // y's chunk binds nothing in SML/NJ, so z's chunk (y unbound) is skipped.
    expect(cmp.chunksTotal).toBe(2);
  });

  it('keeps it after a `;`, where SML/NJ also says the name is unbound', () => {
    const source = 'val x = 1 + true;\nval y = x ^ "a";\n';
    const oracle = oracleFor(source, [
      message(0, 1, 9, mismatch),
      message(1, 2, 9, 'unbound variable or constructor: x'),
    ]);
    expect(compareWithOracle(source, oracle, check(source)).mismatches).toEqual([]);
    const silent = { ...check(source), diagnostics: check(source).diagnostics.slice(0, 1) };
    expect(compareWithOracle(source, oracle, silent).mismatches.map((m) => m.kind)).toEqual([
      'error-missing',
    ]);
  });

  it('keeps the other errors of the chunk', () => {
    const source = 'val x = 1 + true\nval y = (x, 2 + "a");\n';
    const oracle = oracleFor(source, [
      message(0, 1, 9, mismatch),
      message(1, 2, 9, 'unbound variable or constructor: x'),
      message(1, 2, 13, mismatch),
    ]);
    expect(compareWithOracle(source, oracle, check(source)).mismatches).toEqual([]);
  });
});

describe('compareWithOracle compares declarations', () => {
  const source = [
    "type ('k, 'v) table = ('k * 'v) list;",
    'signature S = sig type t end;',
    "datatype 'k box = Box of 'k;",
    'open Int;',
    '',
  ].join('\n');
  const at = (text: string) => source.indexOf(text);
  const oracle: OracleResult = {
    smlnjVersion: '110.99.3',
    bindings: [],
    messages: [],
    chunks: [
      { offset: 0, declarations: ["type ('a,'b) table = ('a * 'b) list"] },
      { offset: at('signature'), declarations: ['signature S = sig\n  type t\nend'] },
      { offset: at('datatype'), declarations: ["datatype 'a box = Box of 'a"] },
      // Not declarations of a name: what `open` shows, fixity, program output.
      { offset: at('open'), declarations: ['opening Int\n  val x : int', 'infix 5 ++', 'hello'] },
    ].map((c) => ({ ...c, ok: true, failure: null })),
  };
  const decl = (kind: string, name: string, printed: string) => ({
    kind,
    name,
    printed,
    span: { start: at(name), end: at(name) + name.length },
  });
  const engine = [
    decl('type', 'table', "type ('k,'v) table = ('k * 'v) list"),
    decl('signature', 'S', 'signature S =\n  sig\n    type t\n  end'),
    decl('datatype', 'box', "datatype 'k box = Box of 'k"),
  ];
  const run = (bindings: ReturnType<typeof decl>[]) =>
    compareWithOracle(source, oracle, {
      ...shout.result,
      bindings,
      diagnostics: [],
    } as unknown as typeof shout.result);

  it('accepts the same declarations up to layout and type variable names', () => {
    const cmp = run(engine);
    expect(cmp.mismatches).toEqual([]);
    expect([cmp.declarationsMatched, cmp.declarationsTotal]).toEqual([3, 3]);
  });

  it('flags a declaration printed differently', () => {
    // The parameters are 'k and 'v, but the body uses other variables.
    const wrong = [
      decl('type', 'table', "type ('k,'v) table = ('a * 'b) list"),
      ...engine.slice(1),
    ];
    expect(run(wrong).mismatches).toEqual([
      {
        kind: 'declaration',
        chunk: 0,
        detail:
          "SML/NJ type ('a,'b) table = ('a * 'b) list; engine type ('k,'v) table = ('a * 'b) list",
      },
    ]);
  });

  it('flags missing and extra declarations', () => {
    expect(run([]).mismatches.map((m) => [m.kind, m.chunk])).toEqual([
      ['declaration-missing', 0],
      ['declaration-missing', 1],
      ['declaration-missing', 2],
    ]);
    const extra = [...engine, decl('structure', 'Int', 'structure Int : sig end')];
    expect(run(extra).mismatches.map((m) => [m.kind, m.chunk])).toEqual([['declaration-extra', 3]]);
  });
});

it('notices when the engine drops every declaration of a corpus program', () => {
  const file = join(REPO_ROOT, 'tests/corpus/public/modules/functor-datatypes.sml');
  const source = readFileSync(file, 'utf8');
  const oracle = JSON.parse(readFileSync(snapshotPath(file), 'utf8')) as OracleResult;
  const result = check(source, { trace: false });
  const valsOnly = { ...result, bindings: result.bindings.filter((b) => b.kind === 'val') };
  const missing = compareWithOracle(source, oracle, valsOnly).mismatches.filter(
    (m) => m.kind === 'declaration-missing',
  );
  // The signature, the functor and the structure.
  expect(missing.map((m) => m.chunk)).toEqual([0, 1, 2]);
});

describe('compareWithOracle compares types as printed', () => {
  // A later `type t` must not change what an earlier one meant.
  const source = 'type t = int;\nval x : t = 1;\ntype t = string;\nval y : t = "";\n';
  const at = (text: string) => source.indexOf(text);
  const oracle: OracleResult = {
    smlnjVersion: '110.99.3',
    bindings: [
      { chunk: 1, name: 'x', type: 't', normalized: 't' },
      { chunk: 3, name: 'y', type: 't', normalized: 't' },
    ],
    messages: [],
    chunks: [
      { offset: 0, declarations: ['type t = int'] },
      { offset: at('val x'), declarations: [] },
      { offset: at('type t = string'), declarations: ['type t = string'] },
      { offset: at('val y'), declarations: [] },
    ].map((c) => ({ ...c, ok: true, failure: null })),
  };
  const run = (x: string, y: string) =>
    compareWithOracle(source, oracle, {
      ...shout.result,
      bindings: [
        { kind: 'type', name: 't', printed: 'type t = int', span: { start: 5, end: 6 } },
        { kind: 'val', name: 'x', printed: x, span: { start: at('x :'), end: at('x :') + 1 } },
        {
          kind: 'type',
          name: 't',
          printed: 'type t = string',
          span: { start: at('t = string'), end: at('t = string') + 1 },
        },
        { kind: 'val', name: 'y', printed: y, span: { start: at('y :'), end: at('y :') + 1 } },
      ],
      diagnostics: [],
    } as unknown as typeof shout.result).mismatches.map((m) => m.detail);

  it('accepts the abbreviation SML/NJ prints', () => expect(run('t', 't')).toEqual([]));

  it('does not expand abbreviations: the engine must print them as SML/NJ does', () => {
    expect(run('string', 't')).toEqual(['x: SML/NJ t, engine string']);
    expect(run('int', 't')).toEqual(['x: SML/NJ t, engine int']);
  });
});

describe('compareWithOracle counts and places errors', () => {
  // Line 1: `val a = 1 + "x"` (chunk 0), line 2: `val b = "y" ^ 2` (chunk 1).
  const source = 'val a = 1 + "x"\nval b = "y" ^ 2\n';
  const message = (
    chunk: number,
    line: number,
    column: number,
    endColumn: number,
    headline: string,
  ) => ({
    chunk,
    severity: 'error' as const,
    line,
    column,
    endLine: line,
    endColumn,
    headline,
    text: headline,
  });
  const oracle = (messages: OracleResult['messages']): OracleResult => ({
    smlnjVersion: '110.99.3',
    bindings: [],
    messages,
    chunks: [
      { offset: 0, ok: false, failure: null, declarations: [] },
      { offset: 15, ok: false, failure: null, declarations: [] },
    ],
  });
  // By default each error says what SML/NJ says at its place in `typeErrors`.
  const error = (start: number, end: number, smlnjMessage = headlineAt(start)) => ({
    ...shout.result.diagnostics[0]!,
    span: { start, end },
    smlnjMessage,
  });
  const headlineAt = (start: number) =>
    start < 15 ? 'operator and operand do not agree' : 'overloaded variable not defined at type';
  const run = (o: OracleResult, diagnostics: ReturnType<typeof error>[]) =>
    compareWithOracle(source, o, {
      ...shout.result,
      bindings: [],
      diagnostics,
    } as unknown as typeof shout.result).mismatches.map((m) => m.kind);
  const typeErrors = oracle([
    message(0, 1, 5, 16, 'operator and operand do not agree'),
    message(1, 2, 13, 13, 'overloaded variable not defined at type'),
  ]);

  it('accepts errors that overlap SML/NJ regions, even a single point', () => {
    // `1 + "x"` inside `a = 1 + "x"`; `"y" ^ 2` covers the `^` at 2.13.
    expect(run(typeErrors, [error(8, 15), error(24, 31)])).toEqual([]);
  });

  it('flags an error somewhere else in the declaration', () => {
    // 2.9-2.11 is `"y"`, which does not reach the `^` at 2.13.
    expect(run(typeErrors, [error(8, 15), error(24, 27)])).toEqual(['error-location']);
  });

  it('pairs errors one to one by overlap, in any order', () => {
    // SML/NJ: the whole declaration (1.1-1.16) and the `1` (1.9). The engine:
    // the `1`, and the `"x"`, which only the whole declaration covers.
    const nested = oracle([
      message(0, 1, 1, 16, 'types of rules do not agree'),
      message(0, 1, 9, 10, 'operator and operand do not agree'),
    ]);
    const rules = 'types of rules do not agree';
    expect(run(nested, [error(8, 9), error(12, 15, rules)])).toEqual([]);
    // Neither engine error is on the `1`.
    expect(run(nested, [error(4, 5, rules), error(12, 15, rules)])).toEqual(['error-location']);
  });

  it("checks that each error's first line of what SML/NJ says is SML/NJ's headline", () => {
    const nonsense = 'the moon is made of cheese\n  details';
    expect(run(typeErrors, [error(8, 15, nonsense), error(24, 31)])).toEqual(['message-headline']);
    // Only the first line counts; a missing message is flagged too.
    const withDetails = 'operator and operand do not agree\n  operator domain: int * int';
    expect(run(typeErrors, [error(8, 15, withDetails), error(24, 31)])).toEqual([]);
    const none = error(24, 31, null as unknown as string);
    expect(run(typeErrors, [error(8, 15), none])).toEqual(['message-headline']);
    const detail = compareWithOracle(source, typeErrors, {
      ...shout.result,
      bindings: [],
      diagnostics: [error(8, 15, nonsense), error(24, 31)],
    } as unknown as typeof shout.result).mismatches[0]?.detail;
    expect(detail).toBe(
      'SML/NJ 1.5-1.16 "operator and operand do not agree"; engine "the moon is made of cheese"',
    );
  });

  it('pairs errors that cover the same code by their headlines', () => {
    // Two SML/NJ errors over the whole declaration; either engine error overlaps both.
    const same = oracle([
      message(0, 1, 1, 16, 'types of rules do not agree'),
      message(0, 1, 1, 16, 'operator and operand do not agree'),
    ]);
    const ours = (first: string, second: string) => [error(8, 9, first), error(12, 15, second)];
    const rules = 'types of rules do not agree';
    const operator = 'operator and operand do not agree';
    expect(run(same, ours(rules, operator))).toEqual([]);
    expect(run(same, ours(operator, rules))).toEqual([]);
  });

  it('flags a second report of the same error', () => {
    expect(run(typeErrors, [error(8, 15), error(8, 15), error(24, 31)])).toEqual(['error-count']);
  });

  it('compares syntax errors by presence only', () => {
    const syntax = oracle([
      message(0, 1, 9, 9, 'syntax error: inserting  LPAREN'),
      message(0, 1, 15, 15, 'syntax error found at EOF'),
    ]);
    expect(run(syntax, [error(4, 5)])).toEqual([]);
  });

  describe('warnings', () => {
    const warn = (
      start: number,
      end: number,
      code: Diagnostic['code'] = 'POLY_EQUAL',
      smlnjMessage = 'binding not exhaustive\n  x :: _ = ...',
    ) => ({
      ...error(start, end, smlnjMessage),
      severity: 'warning' as const,
      code,
    });
    const warned = (version: string) => ({
      ...oracle([
        { ...message(1, 2, 5, 16, 'binding not exhaustive'), severity: 'warning' as const },
      ]),
      smlnjVersion: version,
    });
    const noErrors = oracle([]);

    it('must match SML/NJ chunk by chunk', () => {
      expect(run(warned('110.99.3'), [warn(20, 31, 'NONEXHAUSTIVE_BINDING')])).toEqual([]);
      expect(run(warned('110.99.3'), [])).toEqual(['warning-missing']);
      expect(run(noErrors, [warn(8, 15)])).toEqual(['warning-extra']);
      expect(run(warned('110.99.3'), [warn(20, 31), warn(24, 31)])).toEqual(['warning-count']);
      // A warning in the wrong declaration: extra in chunk 0, missing in chunk 1.
      expect(run(warned('110.99.3'), [warn(4, 6)])).toEqual(['warning-extra', 'warning-missing']);
    });

    it("checks each warning's first line of what SML/NJ says, too", () => {
      const said = 'match nonexhaustive';
      expect(run(warned('110.99.3'), [warn(20, 31, 'NONEXHAUSTIVE_BINDING', said)])).toEqual([
        'message-headline',
      ]);
    });

    it('ignores the engine\'s "binding not exhaustive" against 110.79, which never says it', () => {
      expect(
        run({ ...noErrors, smlnjVersion: '110.79' }, [warn(20, 31, 'NONEXHAUSTIVE_BINDING')]),
      ).toEqual([]);
      expect(run({ ...noErrors, smlnjVersion: '110.79' }, [warn(20, 31)])).toEqual([
        'warning-extra',
      ]);
    });
  });
});
