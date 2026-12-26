/**
 * The unifier on its own: bindings are logged with their cause, failures
 * leave nothing bound and say exactly which parts disagree.
 */
import { describe, expect, it } from 'vitest';
import { arrow, tuple } from '../../src/contracts/types.js';
import { Solver } from '../../src/infer/solver.js';
import { printType } from '../../src/types/print.js';
import { boolType, intType, listOf, realType, stringType } from '../../src/types/builtins.js';

const show = (s: Solver, t: Parameters<Solver['resolve']>[0]) => printType(s.resolve(t));

describe('unify', () => {
  it('binds a variable and logs the binding with its cause', () => {
    const s = new Solver();
    const a = s.fresh(1);
    const r = s.unify(a, intType, 7);
    expect(r.ok).toBe(true);
    expect(s.log).toHaveLength(1);
    expect(s.log[0]).toMatchObject({ var: a.id, cause: 7, seq: 0 });
    expect(show(s, a)).toBe('int');
  });

  it('solves both sides of an arrow', () => {
    const s = new Solver();
    const a = s.fresh(1);
    const b = s.fresh(1);
    expect(s.unify(arrow(intType, a), arrow(b, boolType), 0).ok).toBe(true);
    expect(show(s, arrow(a, b))).toBe('bool -> int');
  });

  it('reports the parts that disagree, with their path', () => {
    const s = new Solver();
    const r = s.unify(tuple([intType, stringType]), tuple([intType, intType]), 3);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.clash).toMatchObject({ kind: 'mismatch', constraint: 3, path: ['tuple.2'] });
  });

  it('keeps the bindings a failed unification made before the clash, as SML/NJ does', () => {
    const s = new Solver();
    const a = s.fresh(1);
    const b = s.fresh(1);
    const r = s.unify(tuple([a, intType, b]), tuple([boolType, stringType, realType]), 0);
    expect(r.ok).toBe(false);
    expect(show(s, a)).toBe('bool');
    // Unification stops at the clash: what comes after it is not unified.
    expect(s.isBound(b.id)).toBe(false);
    expect(s.log).toHaveLength(1);
  });

  it('refuses an infinite type (occurs check)', () => {
    const s = new Solver();
    const a = s.fresh(1);
    const r = s.unify(a, listOf(a), 2);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.clash).toMatchObject({ kind: 'circular', constraint: 2, var: a.id });
  });

  it('lets an overloaded variable become only a type constant', () => {
    const s = new Solver();
    const n = s.fresh(1, false, 'num');
    const bad = s.unify(n, listOf(intType), 1);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.clash).toMatchObject({ kind: 'not-in-overload-class', cls: 'num' });
    expect(s.unify(n, realType, 2).ok).toBe(true);
    expect(show(s, n)).toBe('real');
    // Whether the operator is defined at the constant is checked when the declaration ends.
    const m = s.fresh(1, false, 'num');
    expect(s.unify(m, stringType, 3).ok).toBe(true);
  });

  it('narrows two overloading classes to what they share', () => {
    const s = new Solver();
    const a = s.fresh(1, false, 'realint');
    const b = s.fresh(1, false, 'wordint');
    expect(s.unify(a, b, 0).ok).toBe(true);
    // int is the only type in both classes.
    expect(s.unify(a, realType, 1).ok).toBe(false);
    expect(s.unify(b, intType, 2).ok).toBe(true);
  });

  it('requires equality types', () => {
    const s = new Solver();
    expect(s.requireEquality(realType, 0).ok).toBe(false);
    const a = s.fresh(1);
    expect(s.requireEquality(listOf(a), 1).ok).toBe(true);
    // 'a became an equality variable, so it can no longer be a function type.
    expect(s.unify(a, arrow(intType, intType), 2).ok).toBe(false);
    expect(s.unify(a, intType, 3).ok).toBe(true);
  });

  it('a rigid (written) type variable only equals itself', () => {
    const s = new Solver();
    const r = s.freshRigid(1, "'a");
    const bad = s.unify(r, intType, 0);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.clash).toMatchObject({ kind: 'rigid', rigidName: "'a" });
    const v = s.fresh(1);
    expect(s.unify(v, r, 1).ok).toBe(true);
    expect(s.unify(r, v, 2).ok).toBe(true);
  });
});
