import { check, type CheckResult } from '@typetrace/engine';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Bindings, STOP_NOTE } from '../src/components/Bindings';
import { hasSemicolon, whereSmlnjStops } from '../src/model/phrases';

const names = (r: CheckResult, decs: ReadonlySet<number>) =>
  r.bindings.filter((b) => decs.has(b.dec)).map((b) => b.name);

describe('where SML/NJ stops', () => {
  it('stops at the phrase holding the first error: nothing from it or after it is bound', () => {
    const src = 'val a = 0;\nval x = 1 + true\nval k = 2\nval z = 3;\nval w = 4;\n';
    const r = check(src);
    const stop = whereSmlnjStops(r.parse.program, src, r.diagnostics);
    expect(stop?.line).toBe(2);
    expect(names(r, stop?.decs ?? new Set())).toEqual(['k', 'z', 'w']);
    expect(r.bindings.map((b) => b.name)).toContain('a');
  });

  it('counts declarations before the error in the same phrase as not bound', () => {
    const src = 'val a = 0\nval x = 1 + true\n';
    const r = check(src);
    expect(
      names(r, whereSmlnjStops(r.parse.program, src, r.diagnostics)?.decs ?? new Set()),
    ).toEqual(['a']);
  });

  it('says nothing for a program without errors (warnings do not stop it)', () => {
    const src = 'val r = ref []\nval y = 1\n';
    const r = check(src);
    expect(whereSmlnjStops(r.parse.program, src, r.diagnostics)).toBeNull();
  });

  it('ignores a ; inside a comment', () => {
    expect(hasSemicolon(' (* a; b *) ', 0, 12)).toBe(false);
    expect(hasSemicolon(' ; ', 0, 3)).toBe(true);
  });

  it('labels those types in the Types box, once, and keeps them', () => {
    const src = 'val x = 1 + true\nval k = 2\n';
    const r = check(src);
    const stop = whereSmlnjStops(r.parse.program, src, r.diagnostics);
    const html = renderToStaticMarkup(
      createElement(Bindings, {
        bindings: r.bindings,
        onShow: () => {},
        isRevealed: () => true,
        onReveal: () => {},
        stopped: stop?.decs,
      }),
    );
    expect(html.split(STOP_NOTE.slice(0, 30)).length - 1).toBe(1);
    expect(html).toContain('val k : int');
  });
});
