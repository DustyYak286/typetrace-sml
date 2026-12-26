import { check } from '@typetrace/engine';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';

it('keeps the error evidence headings in the derivation variable names', async () => {
  const { Diagnostics } = await import('../src/components/Diagnostics');
  const { SourceFile } = await import('@typetrace/engine');
  const source = 'fun f x = x x';
  const result = check(source);
  const html = renderToStaticMarkup(
    createElement(Diagnostics, {
      diagnostics: result.diagnostics,
      traces: result.traces,
      source: new SourceFile(source),
      selected: 0,
      onSelect: () => {},
      onApplyFix: () => {},
      onShowInTrace: () => {},
      onPoint: () => {},
      onReading: () => {},
      canShowInTrace: () => true,
    }),
  );
  expect(html).toContain('Type <code>&#x27;c</code>');
  expect(html).toContain('Would have to equal <code>&#x27;c -&gt; &#x27;d</code>');
});
