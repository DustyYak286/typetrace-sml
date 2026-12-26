/**
 * Recovery on real programs: delete or replace one token that students often
 * get wrong (an `end`, a `)`, `=>` written as `=`, a missing `else`, `in`,
 * `then`) and check that the parser reports exactly one error and still
 * reads every other declaration of the file unchanged. (Reads: parse then
 * drops those that SML/NJ fails along with the broken one.)
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { lex } from '../../src/parse/lexer.js';
import { parse } from '../../src/parse/index.js';
import { recovered, topDec } from './helpers.js';

const REPO = join(import.meta.dirname, '../../../..');

function smlFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .sort()
    .flatMap((name) => {
      const p = join(dir, name);
      return statSync(p).isDirectory() ? smlFiles(p) : name.endsWith('.sml') ? [p] : [];
    });
}

/** [token kind to edit, replacement text (empty: delete it)]. */
const MUTATIONS: readonly [string, string][] = [
  ['end', ''],
  [')', ''],
  ['=>', '='],
  ['else', ''],
  ['in', ''],
  ['then', ''],
];

const files = [
  ...smlFiles(join(REPO, 'tests/corpus/public')),
  ...smlFiles(join(REPO, 'tests/corpus/private')),
].filter((f) => !parse(readFileSync(f, 'utf8')).diagnostics.some((d) => d.severity === 'error'));

describe('one mistake gives one error and loses no other declaration', () => {
  it.each(files.map((f) => [relative(REPO, f), f]))('%s', (_rel, file) => {
    const src = readFileSync(file, 'utf8');
    const decs = parse(src).program?.decs ?? [];
    const problems: string[] = [];
    for (const [kind, replacement] of MUTATIONS) {
      for (const t of lex(src).tokens.filter((tok) => tok.kind === kind)) {
        const mutated = src.slice(0, t.start) + replacement + src.slice(t.end);
        const r = parse(mutated);
        const errors = r.diagnostics.filter((d) => d.severity === 'error');
        const where = `line ${t.line}, ${replacement ? `${kind} -> ${replacement}` : `no ${kind}`}`;
        if (errors.length !== 1) problems.push(`${where}: ${errors.length} errors`);
        const remaining = new Map<string, number>();
        for (const d of recovered(mutated)) {
          const k = topDec(d);
          remaining.set(k, (remaining.get(k) ?? 0) + 1);
        }
        for (const d of decs) {
          if (d.span.start <= t.start && t.start < d.span.end) continue;
          const k = topDec(d);
          const n = remaining.get(k) ?? 0;
          if (n === 0) problems.push(`${where}: lost ${k.slice(0, 60)}`);
          else remaining.set(k, n - 1);
        }
      }
    }
    expect(problems).toEqual([]);
  });
});
