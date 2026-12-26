/**
 * Rules for the public corpus, checked against the committed SML/NJ snapshots
 * (no SML/NJ needed):
 *
 *  - every program starts with a comment saying what it is about;
 *  - every top-level declaration ends with `;` (except in syntax/);
 *  - programs outside errors/, syntax/ and generated/ compile without errors
 *    (warnings are fine);
 *  - in errors/, syntax/ and generated/ (shrunk random programs, which may or
 *    may not have errors), exactly the declarations marked `(* error *)` fail,
 *    so a typo cannot quietly add or hide an error.
 */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { splitTopLevel } from '../../tools/oracle/chunk.js';
import { corpusFiles, rel, snapshotPath } from '../../tools/oracle/corpus.js';
import { chunkStatus, type OracleResult } from '../../tools/oracle/smlnj.js';

const stripComments = (s: string) => {
  let out = '';
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '(' && s[i + 1] === '*') {
      depth++;
      i++;
    } else if (depth > 0 && s[i] === '*' && s[i + 1] === ')') {
      depth--;
      i++;
    } else if (depth === 0) out += s[i];
  }
  return out;
};

const ERROR_MARK = /\(\*\s*error\b/;

describe('public corpus', () => {
  it('has 150 programs or more', () =>
    expect(corpusFiles('public').length).toBeGreaterThanOrEqual(150));

  for (const file of corpusFiles('public')) {
    const name = rel(file);
    describe(name, () => {
      const src = readFileSync(file, 'utf8');
      const chunks = splitTopLevel(src);

      it('starts with a comment', () => {
        expect(src.trimStart().startsWith('(*')).toBe(true);
      });

      // A syntax error (e.g. a missing `end`) can swallow the rest of the file.
      it.skipIf(name.includes('/syntax/'))('ends every top-level declaration with ;', () => {
        const unterminated = chunks
          .filter(
            (c) => stripComments(c.text).trim() !== '' && src[c.offset + c.text.length] !== ';',
          )
          .map((c) => stripComments(c.text).trim().split('\n')[0]);
        expect(unterminated).toEqual([]);
      });

      it.runIf(existsSync(snapshotPath(file)))('fails exactly where marked', () => {
        const oracle = JSON.parse(readFileSync(snapshotPath(file), 'utf8')) as OracleResult;
        expect(oracle.chunks.length).toBe(chunks.length);
        const failing = chunks.flatMap((c, i) => {
          const s = chunkStatus(oracle, i);
          return s === 'error' || s === 'crash' ? [i] : [];
        });
        const expectsErrors = name.includes('/errors/') || name.includes('/syntax/');
        const marked =
          expectsErrors || name.includes('/generated/')
            ? chunks.flatMap((c, i) => (ERROR_MARK.test(c.text) ? [i] : []))
            : [];
        const show = (ks: number[]) =>
          ks.map(
            (k) =>
              stripComments(chunks[k]?.text ?? '')
                .trim()
                .split('\n')[0],
          );
        expect(show(failing)).toEqual(show(marked));
        if (expectsErrors) expect(marked.length).toBeGreaterThan(0);
      });
    });
  }
});
