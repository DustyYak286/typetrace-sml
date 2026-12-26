import {
  arrow,
  check,
  intType,
  listOf,
  tvar,
  type DecTrace,
  type DerivationRule,
  type TraceLine,
} from '@typetrace/engine';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { TracePanel } from '../src/components/TracePanel';
import { TypeVarTable } from '../src/components/TypeVarTable';
import { typeVarRows } from '../src/model/typevars';
import { validRefs } from '../src/model/trace';
import { clauseSections } from '../src/model/sections';
import { indexProgram } from '../src/model/nodes';

const future = 'context-check' as DerivationRule;
const line = (
  index: number,
  fact: TraceLine['fact'],
  rest: Partial<TraceLine> = {},
): TraceLine => ({
  index,
  fact,
  rule: future,
  from: [],
  focus: [],
  note: 'the types must agree',
  bindings: [],
  constraint: null,
  ...rest,
});
const has = (text: string, type: ReturnType<typeof tvar>, node = 1): TraceLine['fact'] => ({
  kind: 'has-type',
  subject: { node, text },
  type,
});
const trace = (lines: TraceLine[]): DecTrace => ({
  dec: 0,
  title: 'val result',
  lines,
  varNames: {},
});

describe('evolving derivations', () => {
  it('uses the equality flag even without preassigned printed names', () => {
    const v = { ...tvar(10), eq: true };
    const t = trace([
      line(1, has('x', v)),
      line(2, {
        kind: 'has-scheme',
        subject: { node: 1, text: 'x' },
        scheme: { quantified: [10], body: v },
      }),
    ]);
    const html = renderToStaticMarkup(
      createElement(TypeVarTable, { trace: t, step: 2, onStep: () => {}, printed: null }),
    );
    expect(typeVarRows(t, 2)[0]?.name).toBe("''a");
    expect(html).toContain('any equality type: stays polymorphic');
  });
  it('updates the step for a value learned through another variable', () => {
    const t = trace([
      line(1, has('xs', tvar(1))),
      line(2, has('ys', tvar(2))),
      line(
        3,
        { kind: 'equal', left: tvar(1), right: tvar(2) },
        { bindings: [{ var: 1, to: tvar(2), cause: 0, seq: 0 }] },
      ),
      line(
        4,
        { kind: 'equal', left: tvar(2), right: intType },
        { rule: 'overload-default', bindings: [{ var: 2, to: intType, cause: 1, seq: 1 }] },
      ),
    ]);
    expect(typeVarRows(t, 3)[0]).toMatchObject({ value: { kind: 'same', as: "'b" }, learnedAt: 3 });
    expect(typeVarRows(t, 4)[0]).toMatchObject({
      value: { kind: 'type', text: 'int' },
      resolvedAt: 4,
      touched: true,
    });
  });
  it('describes a new polymorphic use under an unfamiliar rule', () => {
    const t = trace([
      line(1, {
        kind: 'has-type',
        subject: { node: 2, text: 'choose' },
        type: arrow(tvar(1), tvar(1)),
      }),
    ]);
    expect(typeVarRows(t, 1)[0]?.role).toEqual(['in this use of ', { code: 'choose' }]);
  });
  it('does not invent a row for a merged written type and constructor definition', () => {
    const t = trace([
      line(
        1,
        { kind: 'has-type', subject: { node: 2, text: '[]' }, type: listOf(intType) },
        { rule: 'annotation', note: 'definition of [] and the written type' },
      ),
    ]);
    expect(typeVarRows(t, 1)).toEqual([]);
  });
  it('links only earlier existing lines, once each', () => {
    const t = trace([
      line(1, has('x', tvar(1))),
      line(2, has('y', tvar(2)), { from: [1, 2, 3, 99, 1] }),
      line(3, has('z', tvar(3))),
    ]);
    expect(validRefs(t.lines[1]!, t)).toEqual([1]);
  });
  it('renders unfamiliar rule names and a single structured citation', () => {
    const t = trace([line(1, has('x', tvar(1))), line(2, has('x', tvar(1)), { from: [1] })]);
    const html = renderToStaticMarkup(
      createElement(TracePanel, {
        trace: t,
        step: 2,
        onStep: () => {},
        showAll: true,
        onShowAll: () => {},
        preview: null,
        onPreview: () => {},
        onOpenDiagnostic: () => {},
        sections: null,
      }),
    );
    expect(html).toContain('context check');
    expect(html.match(/class="tt-refs-from"/g)).toHaveLength(1);
  });
  it('attaches a reordered clause line by its subject when its focus is broad', () => {
    const source = 'fun f [] = 0 | f (x :: xs) = x';
    const r = check(source);
    const t = r.traces[0]!;
    const original = t.lines.find(
      (l) => l.fact.kind === 'has-type' && l.fact.subject.text === 'x',
    )!;
    const changed = {
      ...t,
      lines: [t.lines[0]!, { ...original, index: 2, rule: future, focus: [t.dec] }],
    };
    const sections = clauseSections(
      changed,
      r.parse.program,
      indexProgram(r.parse.program).spans,
      source,
    );
    expect(sections?.[1]?.label).toBe('Clause 2');
  });
});

it('explains written types as checks and polymorphic uses without machinery words', async () => {
  const { DERIVATION_RULES } = await import('@typetrace/engine');
  expect(DERIVATION_RULES.annotation.summary).toContain('must agree');
  expect(DERIVATION_RULES['known-types'].summary).not.toContain('fixed types');
  for (const rule of Object.values(DERIVATION_RULES))
    expect(rule.summary).not.toMatch(/\b(fresh|constraint|unification|instantiate|solver)\b/i);
});
