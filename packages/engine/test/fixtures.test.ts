/**
 * The reference fixtures are the target output. Until `check` exists these
 * tests only validate the fixtures themselves; once inference lands, the
 * "engine matches" tests run automatically.
 */
import { describe, expect, it } from 'vitest';
import * as halved from '../fixtures/halved.js';
import * as shout from '../fixtures/shout-error.js';
import { check, NotImplementedError, printScheme, type CheckResult } from '../src/index.js';

const fixtures = { halved, shout };

function engineAvailable(): boolean {
  try {
    check('val x = 1');
    return true;
  } catch (e) {
    if (e instanceof NotImplementedError) return false;
    return true;
  }
}

describe.each(Object.entries(fixtures))('fixture %s', (_name, fx) => {
  const r: CheckResult = fx.result;

  it('numbers trace lines 1..n and only refers back', () => {
    for (const t of r.traces) {
      t.lines.forEach((line, i) => {
        expect(line.index).toBe(i + 1);
        for (const f of line.from) expect(f).toBeLessThan(line.index);
      });
    }
  });

  it('points only at nodes that exist, with spans inside the source', () => {
    const count = r.parse.nodeCount;
    for (const t of r.traces)
      for (const l of t.lines) for (const n of l.focus) expect(n).toBeLessThan(count);
    for (const c of r.constraints) {
      expect(c.prov.span.end).toBeLessThanOrEqual(fx.source.length);
    }
  });

  it('prints its bindings consistently', () => {
    for (const b of r.bindings) if (b.scheme) expect(printScheme(b.scheme)).toBe(b.printed);
  });

  it.runIf(engineAvailable())('engine output matches the fixture', () => {
    const actual = check(fx.source);
    expect(actual.bindings.map((b) => [b.name, b.printed])).toEqual(
      r.bindings.map((b) => [b.name, b.printed]),
    );
    expect(actual.diagnostics.map((d) => d.code)).toEqual(r.diagnostics.map((d) => d.code));
    expect(actual.traces.map((t) => t.lines.length)).toEqual(r.traces.map((t) => t.lines.length));
  });
});
