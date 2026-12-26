import { describe, expect, it } from 'vitest';
import { diffOracleResults } from './diff.js';
import { chunkStatus, type OracleResult } from './smlnj.js';

// A 110.79 result: `don't agree`, run-time exceptions as ExnDuringExecution, a compiler Match.
const base: OracleResult = {
  smlnjVersion: '110.79',
  bindings: [{ chunk: 0, name: 'id', type: "'a -> 'a", normalized: "'a -> 'a" }],
  messages: [
    {
      chunk: 1,
      severity: 'error',
      line: 2,
      column: 1,
      endLine: 2,
      endColumn: 9,
      headline: "operator and operand don't agree [tycon mismatch]",
      text: "operator and operand don't agree [tycon mismatch]\n  operator domain: int",
    },
  ],
  chunks: [
    { offset: 0, ok: true, failure: null, declarations: [] },
    { offset: 15, ok: false, failure: 'Error', declarations: [] },
    { offset: 30, ok: false, failure: 'ExnDuringExecution', declarations: [] },
    { offset: 45, ok: false, failure: 'Match', declarations: [] },
  ],
};

describe('chunkStatus', () => {
  it('tells compile errors, runtime exceptions and compiler crashes apart', () => {
    expect([0, 1, 2, 3].map((k) => chunkStatus(base, k))).toEqual([
      'ok',
      'error',
      'runtime',
      'crash',
    ]);
  });

  it('counts any failure with an error message as a compile error', () => {
    const r = {
      ...base,
      chunks: base.chunks.map((c, i) => (i === 1 ? { ...c, failure: 'Compile' } : c)),
    };
    expect(chunkStatus(r, 1)).toBe('error');
  });
});

describe('diffOracleResults', () => {
  it('finds nothing when only type variable names differ', () => {
    const renamed = {
      ...base,
      bindings: [{ chunk: 0, name: 'id', type: "'b -> 'b", normalized: "'a -> 'a" }],
    };
    expect(diffOracleResults(base, renamed).filter((d) => d.level === 'semantic')).toEqual([]);
  });

  it('reports a changed status, a changed type and a moved error', () => {
    const other: OracleResult = {
      ...base,
      bindings: [{ chunk: 0, name: 'id', type: 'int -> int', normalized: 'int -> int' }],
      messages: [{ ...base.messages[0]!, column: 3 }],
      chunks: base.chunks.map((c, i) => (i === 3 ? { ...c, failure: null, ok: true } : c)),
    };
    const what = diffOracleResults(base, other, ['a', 'b']).map((d) => `${d.chunk} ${d.what}`);
    expect(what).toEqual([
      "0 bindings: a id : 'a -> 'a; b id : int -> int",
      "1 only in a: error 2.1-2.9 operator and operand don't agree [tycon mismatch]",
      "1 only in b: error 2.3-2.9 operator and operand don't agree [tycon mismatch]",
      '3 status: a crash, b ok',
    ]);
  });
});
