/**
 * `parse` must never throw and never break its structural invariants, on any
 * input: random token soup, mutated corpus programs, random characters and
 * pathological nesting. Seeded, so failures reproduce.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { lex } from '../../src/parse/lexer.js';
import { parse } from '../../src/parse/index.js';
import { invariantViolations } from './helpers.js';

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const VOCAB = [
  ...'val fun fn case of if then else let in end local and andalso orelse handle raise datatype type exception op rec as while do structure struct signature sig functor where include sharing eqtype open infix infixr nonfix withtype abstype with'.split(
    ' ',
  ),
  ...'( ) [ ] { } , ; : :> | = => -> # ... _ * + - :: @ ^ o := ! ~ < > <= <> ++'.split(' '),
  'x',
  'y',
  'f',
  'SOME',
  'NONE',
  'Node',
  'List.map',
  'Int.+',
  "'a",
  "''b",
  'int',
  'list',
  '0',
  '1',
  '~2',
  '3.5',
  '0w7',
  '"s"',
  '#"c"',
  '#1',
  '#name',
];

function check(src: string): void {
  let r;
  try {
    r = parse(src);
  } catch (e) {
    throw new Error(`parse threw on ${JSON.stringify(src)}: ${String(e)}`);
  }
  const internal = r.diagnostics.find((d) => d.message.includes('internal parser error'));
  if (internal) throw new Error(`internal error on ${JSON.stringify(src)}: ${internal.detail}`);
  const bad = invariantViolations(src, r);
  if (bad.length > 0)
    throw new Error(`invariants broken on ${JSON.stringify(src)}:\n${bad.join('\n')}`);
}

const corpusDir = join(import.meta.dirname, '../../../../tests/corpus/public');
const corpus = readdirSync(corpusDir).flatMap((d) =>
  readdirSync(join(corpusDir, d))
    .filter((f) => f.endsWith('.sml'))
    .map((f) => readFileSync(join(corpusDir, d, f), 'utf8')),
);

describe('parse never throws', () => {
  it('on random token streams', () => {
    const r = rng(1);
    for (let i = 0; i < 3000; i++) {
      const n = 1 + Math.floor(r() * 40);
      const toks: string[] = [];
      for (let k = 0; k < n; k++) toks.push(VOCAB[Math.floor(r() * VOCAB.length)] as string);
      check(toks.join(' '));
    }
  });

  it('on mutated corpus programs', () => {
    const r = rng(2);
    for (let i = 0; i < 1500; i++) {
      const src = corpus[Math.floor(r() * corpus.length)] as string;
      const toks = lex(src).tokens.filter((t) => t.kind !== 'EOF');
      const pieces = toks.map((t) => t.text);
      const edits = 1 + Math.floor(r() * 3);
      for (let e = 0; e < edits; e++) {
        const at = Math.floor(r() * pieces.length);
        const what = r();
        if (what < 0.4) pieces.splice(at, 1);
        else if (what < 0.7) pieces.splice(at, 0, VOCAB[Math.floor(r() * VOCAB.length)] as string);
        else {
          const other = Math.floor(r() * pieces.length);
          const tmp = pieces[at] as string;
          pieces[at] = pieces[other] as string;
          pieces[other] = tmp;
        }
      }
      check(pieces.join(' '));
    }
  });

  it('on random characters', () => {
    const r = rng(3);
    const chars = 'ab(*)[]{}"\\#\'~.,;:=|-><0123456789 \n\tSé`$%&';
    for (let i = 0; i < 2000; i++) {
      const n = Math.floor(r() * 50);
      let s = '';
      for (let k = 0; k < n; k++) s += chars[Math.floor(r() * chars.length)];
      check(s);
    }
  });

  it('on every prefix of a corpus program', () => {
    const src = corpus.find((s) => s.includes('datatype')) as string;
    for (let k = 0; k <= src.length; k++) check(src.slice(0, k));
  });

  it('on very deep nesting', () => {
    for (const src of [
      '('.repeat(5000),
      'val x = ' + '('.repeat(5000) + '1' + ')'.repeat(5000),
      'val x = ' + '['.repeat(3000),
      'val x = ' + 'let val y = '.repeat(2000),
      'val x = ' + 'if a then b else '.repeat(3000) + 'c',
      'val x = ' + 'fn x => '.repeat(3000) + 'x',
      'val x = ' + '1 + '.repeat(5000) + '1',
      'val x = ' + '1 :: '.repeat(5000) + 'nil',
      'type t = ' + 'int -> '.repeat(3000) + 'int',
      'val ' + '('.repeat(3000) + 'x',
      'structure S = ' + 'struct structure T = '.repeat(1000),
    ]) {
      check(src);
    }
  });

  it('reports deep nesting instead of crashing, but handles long flat code', () => {
    expect(parse('val x = ' + '1 + '.repeat(5000) + '1').diagnostics).toEqual([]);
    expect(parse('val x = ' + '('.repeat(5000) + '1' + ')'.repeat(5000)).diagnostics[0]?.code).toBe(
      'PARSE_OTHER',
    );
  });
});
