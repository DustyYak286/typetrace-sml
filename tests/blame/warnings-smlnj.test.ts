/**
 * C4 against a live SML/NJ: the programs in warnings/ exercise the corners
 * of match checking, polyEqual and the value restriction. Every message of
 * those kinds must appear at the same position with the same text. (The
 * public corpus is compared with its 110.99.3 snapshots in
 * packages/engine/test/explain/warnings.test.ts.)
 *
 * 110.79 never prints "binding not exhaustive" and prints constants by value
 * (0x10 as 16) where 110.99.3 prints them as written, so those are compared
 * only with 110.99.3 (CI).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { asOracle, warningsOf } from '../../packages/engine/test/explain/declarations.js';
import { runSmlnj, smlnjAvailable, smlnjVersion } from '../../tools/oracle/smlnj.js';

const DIR = join(import.meta.dirname, 'warnings');
const KINDS =
  /^(match |binding not|redundant patterns|calling polyEqual|type vars not generalized)/;

describe.runIf(smlnjAvailable())('warnings agree with a live SML/NJ', () => {
  const old = smlnjVersion().startsWith('110.79');
  for (const name of readdirSync(DIR).filter((f) => f.endsWith('.sml'))) {
    it(name, { timeout: 60_000 }, () => {
      const source = readFileSync(join(DIR, name), 'utf8');
      const lines = source.split('\n');
      const kept = (text: string, line: number) =>
        KINDS.test(text) &&
        !(old && (text.startsWith('binding not') || /\b0[xw]/.test(lines[line - 1] ?? '')));
      const want = runSmlnj(source)
        .messages.filter((m) => kept(m.text, m.line))
        .map((m) => `${m.severity} ${m.line}.${m.column}-${m.endLine}.${m.endColumn} ${m.text}`)
        .sort();
      const got = warningsOf(source)
        .filter((d) => d.smlnjMessage !== null)
        .map((d) => asOracle(source, d))
        .filter((s) => {
          const m = /^\S+ (\d+)\.\d+-\S+ ([\s\S]*)$/.exec(s)!;
          return kept(m[2]!, Number(m[1]));
        })
        .sort();
      expect(got).toEqual(want);
      expect(want.length).toBeGreaterThan(5);
    });
  }
});
