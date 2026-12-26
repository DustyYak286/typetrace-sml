/**
 * Chunks: where SML/NJ's compilation units start must match the oracle's
 * split of every snapshotted program, and a syntax error drops every
 * declaration of its chunk from the program, as SML/NJ binds none of them.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { chunkAt, chunkStarts } from '../../src/parse/chunks.js';
import { parse } from '../../src/parse/index.js';
import { topDec } from './helpers.js';

const REPO = join(import.meta.dirname, '../../../..');

function snapshots(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .sort()
    .flatMap((name) => {
      const p = join(dir, name);
      return statSync(p).isDirectory() ? snapshots(p) : name.endsWith('.smlnj.json') ? [p] : [];
    });
}

describe('chunks start where the oracle split the program', () => {
  const files = snapshots(join(REPO, 'tests/corpus'));
  it('finds the snapshots', () => expect(files.length).toBeGreaterThan(100));
  it.each(files.map((f) => [relative(REPO, f), f]))('%s', (_rel, snapshot) => {
    const src = readFileSync(snapshot.replace(/\.smlnj\.json$/, '.sml'), 'utf8');
    const oracle = JSON.parse(readFileSync(snapshot, 'utf8')) as { chunks: { offset: number }[] };
    expect(chunkStarts(src)).toEqual(oracle.chunks.map((c) => c.offset));
  });
});

describe('chunkStarts', () => {
  it('cuts at a top-level ; and before a declaration keyword', () => {
    expect(chunkStarts('val x = 1; val y = 2\nfun f x = x')).toEqual([0, 10, 21]);
  });
  it('keeps an expression with what follows it up to the next ;', () => {
    expect(chunkStarts('fun double x = 2 * x;\ndouble 21\nval y = double 5;\nval z = 1')).toEqual([
      0, 21, 49,
    ]);
    expect(chunkStarts('(* note *)\ndouble 21;\nval y = 1')).toEqual([0, 21]);
  });
  it('keeps comments before a declaration with it', () => {
    expect(chunkStarts('(* a *)\nval x = 1\n(* b *)\nval y = 2')).toEqual([0, 26]);
  });
  it('does not cut inside brackets or let ... end', () => {
    expect(chunkStarts('val x = let val y = 1 in (y; y) end\nval z = 3')).toEqual([0, 36]);
  });
  it('does not cut after where, and, or =', () => {
    expect(chunkStarts('datatype t = datatype u')).toEqual([0]);
    expect(chunkStarts('signature S = T where type t = int')).toEqual([0]);
  });
  it('runs on to the end when a bracket is never closed', () => {
    expect(chunkStarts('val x = (1;\nval y = 2;\nval z = 3;')).toEqual([0]);
  });
  it('skips strings and characters', () => {
    expect(chunkStarts('val s = "(; val"; val c = #"("\nval d = 1')).toEqual([0, 17, 31]);
  });
  it('reads string escapes the way the lexer does', () => {
    // \^\ is one escape (a control character); a gap may end right before the quote.
    expect(chunkStarts('val s = "\\^\\"; val y = 1')).toEqual([0, 14]);
    expect(chunkStarts('val c = #"\\^\\"; val y = 1')).toEqual([0, 15]);
    expect(chunkStarts('val s = "a\\  \\"; val y = 1')).toEqual([0, 16]);
    expect(chunkStarts('val s = "a\\ \n\\\\"; val y = 1"; val z = 2')).toEqual([0, 29]);
    expect(chunkStarts('val s = "\\\\"; val y = 1')).toEqual([0, 13]);
  });
  it('maps an offset to its chunk', () => {
    const starts = [0, 10, 21];
    expect([0, 9, 10, 20, 21, 99].map((o) => chunkAt(starts, o))).toEqual([0, 0, 1, 1, 2, 2]);
    expect(chunkAt([5], 0)).toBe(0);
  });
});

const names = (src: string) => (parse(src).program?.decs ?? []).map((d) => topDec(d));
const errors = (src: string) => parse(src).diagnostics.filter((d) => d.severity === 'error').length;

describe('a syntax error drops its whole chunk', () => {
  it('drops a declaration that follows a top-level expression without ;', () => {
    const src = 'fun f x = x;\nf 3\nval y = 1;\nval z = 2';
    expect(errors(src)).toBe(1);
    expect(names(src)).toEqual(names('fun f x = x;\nval z = 2'));
  });

  it('drops the declarations an unclosed ( runs into', () => {
    const src = 'fun f x = (x + 1;\nfun g x = (x + 1);\nval y = g (g 3));\nval z = 4;';
    expect(errors(src)).toBe(2);
    expect(names(src)).toEqual([topDec(parse('val z = 4').program!.decs[0]!)]);
  });

  it('drops everything after a let that never ends', () => {
    const src = 'fun f x = let val y = x in y\nfun g x = x\nval z = 3;\nval w = 4';
    expect(errors(src)).toBe(1);
    expect(names(src)).toEqual([]);
  });

  it('keeps the declarations around a broken one', () => {
    const src = 'val a = 1\nval b = )\nval c = 3';
    expect(errors(src)).toBe(1);
    expect(names(src)).toEqual(names('val a = 1\nval c = 3'));
  });

  it('drops a declaration with a clause error the parser still read', () => {
    expect(names('fun f 0 = 1\n  | g n = n\nval x = 2')).toEqual(names('val x = 2'));
  });

  it('drops a declaration with a lexical error', () => {
    expect(names('val s = #"ab"\nval x = 2')).toEqual(names('val x = 2'));
  });

  it('keeps a declaration whose string ends in an escape', () => {
    const src = 'val s = "\\^\\"; val y = ;';
    expect(errors(src)).toBe(1);
    expect(names(src)).toEqual(['(val (s "\\^\\"))']);
  });
});
