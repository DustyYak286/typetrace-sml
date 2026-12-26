/**
 * The engine reproduces the reference fixtures line for line: the ten-line
 * derivation of halved (rules, "from" references, focus, notes) and the shout
 * type error, with the same constraints and solver log.
 */
import { describe, expect, it } from 'vitest';
import * as halved from '../../fixtures/halved.js';
import * as shout from '../../fixtures/shout-error.js';
import { check, type CheckResult } from '../../src/index.js';
import { printType } from '../../src/types/print.js';
import { factText, pipelineAvailable } from './helpers.js';

const fixtures = { halved, shout };

function lines(r: CheckResult) {
  return r.traces.map((t) => ({
    title: t.title,
    lines: t.lines.map((l) => ({
      fact: factText(t, l),
      rule: l.rule,
      from: l.from,
      focus: l.focus,
      note: l.note,
      constraint: l.constraint,
    })),
  }));
}

function constraints(r: CheckResult) {
  return r.constraints.map((c) => ({
    id: c.id,
    kind: c.kind,
    reason: c.prov.reason,
    node: c.prov.node,
    span: c.prov.span,
    traceLine: c.prov.traceLine,
    types: c.kind === 'equal' ? [printType(c.expected), printType(c.actual)] : [printType(c.type)],
  }));
}

describe.runIf(pipelineAvailable()).each(Object.entries(fixtures))(
  'engine on fixture %s',
  (_name, fx) => {
    const r = fx.result;
    const actual = check(fx.source);

    it('writes the same derivation', () => {
      expect(lines(actual)).toEqual(lines(r));
    });

    // After a clash the engine keeps going so later code still gets types; the
    // fixtures stop at the clash, so compare what they record.
    it('records the same constraints and solver log', () => {
      expect(constraints(actual).slice(0, r.constraints.length)).toEqual(constraints(r));
      const log = (x: CheckResult) => x.solverLog.map((b) => [b.var, printType(b.to), b.cause]);
      expect(log(actual).slice(0, r.solverLog.length)).toEqual(log(r));
    });

    it('finds the same clashes and bindings', () => {
      expect(actual.clashes).toEqual(r.clashes);
      expect(actual.bindings).toEqual(r.bindings);
    });
  },
);
