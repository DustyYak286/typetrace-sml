import { check } from '@typetrace/engine';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { TracePanel } from '../src/components/TracePanel';
import { typeVarRows } from '../src/model/typevars';
import { clauseSections } from '../src/model/sections';
import { indexProgram } from '../src/model/nodes';

describe('real engine name-resolution traces on the website', () => {
  it('renders the undefined name, its explanation, and the later clash', () => {
    const r = check('val x = (1 + true, missing)');
    const trace = r.traces[0]!;
    const html = renderToStaticMarkup(
      createElement(TracePanel, {
        trace,
        step: trace.lines.length,
        showAll: true,
        preview: null,
        sections: null,
        onStep() {},
        onShowAll() {},
        onPreview() {},
        onOpenDiagnostic() {},
      }),
    );
    expect(html).toContain('missing');
    expect(html).toContain('not defined');
    expect(html).toContain('before it checks types');
    expect(html).toContain('≠');
    expect(html.match(/Why\?/g)).toHaveLength(2);
  });
  it.each(['val x = missing', 'fun g (x : int lsit) = x', 'val n = List.lenght [1,2]'])(
    'never gives recovery types a table row: %s',
    (source) => {
      const trace = check(source).traces[0]!;
      expect(typeVarRows(trace, 1)).toEqual([]);
      expect(
        typeVarRows(trace, trace.lines.length).some((r) =>
          ['missing', 'lsit', 'List.lenght'].includes(r.subject ?? ''),
        ),
      ).toBe(false);
    },
  );
  it('does not learn y = int or y = bool from uses of an unknown value', () => {
    const trace = check('val x = let val y = missing in (y + 1, not y) end').traces[0]!;
    expect(typeVarRows(trace, trace.lines.length).filter((r) => r.subject === 'y')).toEqual([]);
  });
  it('keeps name checks separate from clause inputs and results', () => {
    const source = 'fun f 0 = missing | f n = n + 1';
    const r = check(source),
      t = r.traces[0]!;
    const sections = clauseSections(
      t,
      r.parse.program,
      indexProgram(r.parse.program).spans,
      source,
    )!;
    expect(sections[0]?.label).toBe('Check names');
    expect(sections[1]?.label).toBe('Start');
    expect(sections.slice(2).every((s) => s.key !== 'names')).toBe(true);
  });
});
