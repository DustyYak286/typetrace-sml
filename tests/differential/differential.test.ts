/**
 * Differential test: the engine must agree with SML/NJ on every corpus file
 * listed in required.json. The list is a ratchet: when a file passes, add it,
 * and it can never silently regress (CI checks on every pull request that
 * the base branch's list is a subset of the new one: `pnpm ratchet`). Run
 * `pnpm scoreboard` to see the rest.
 *
 * known-failures.json names, for some required files, the mismatches (see
 * compare.ts) they are allowed to have while a fix is under way, e.g. after
 * the comparison became stricter. Each entry is one mismatch: its kind, its
 * chunk and its exact detail, so an entry cannot hide anything else. Entries
 * for private files leave the detail out, because it quotes their
 * code. The list only shrinks: an entry that no longer occurs fails the test
 * until it is removed.
 *
 * oracle-quirks.json is different: it names chunks where SML/NJ itself is
 * wrong and the engine deliberately differs (each quirk documented in
 * docs/ORACLE-QUIRKS.md under its id). Those chunks are not compared, and
 * each listed chunk must still disagree when compared, so the list stays
 * narrow.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { check, NotImplementedError } from '../../packages/engine/src/index.js';
import { REPO_ROOT, snapshotPath } from '../../tools/oracle/corpus.js';
import type { OracleResult } from '../../tools/oracle/smlnj.js';
import { compareWithOracle, ORACLE_QUIRKS, quirkChunks, type Mismatch } from './compare.js';
import knownFailures from './known-failures.json';
import publicRequired from './required.json';

/** Private files are listed next to them, outside git. See tests/corpus/README.md. */
const PRIVATE_REQUIRED = join(REPO_ROOT, 'tests/corpus/private/required.json');
const required: string[] = [
  ...publicRequired,
  ...(existsSync(PRIVATE_REQUIRED)
    ? (JSON.parse(readFileSync(PRIVATE_REQUIRED, 'utf8')) as string[])
    : []),
];

interface KnownFailure {
  readonly kind: Mismatch['kind'];
  readonly chunk: number;
  readonly detail?: string;
}

const known = knownFailures as Record<string, KnownFailure[]>;

const covers = (k: KnownFailure, m: Mismatch) =>
  k.kind === m.kind && k.chunk === m.chunk && (k.detail === undefined || k.detail === m.detail);

const show = (k: KnownFailure) => `${k.kind} in chunk ${k.chunk}${k.detail ? `: ${k.detail}` : ''}`;

function engineAvailable(): boolean {
  try {
    check('val x = 1');
    return true;
  } catch (e) {
    return !(e instanceof NotImplementedError);
  }
}

describe.runIf(engineAvailable())('engine agrees with SML/NJ', () => {
  for (const relPath of required) {
    const file = join(REPO_ROOT, relPath);
    it.runIf(existsSync(file))(relPath, () => {
      const source = readFileSync(file, 'utf8');
      const oracle = JSON.parse(readFileSync(snapshotPath(file), 'utf8')) as OracleResult;
      const cmp = compareWithOracle(source, oracle, check(source, { trace: false }), {
        quirkChunks: quirkChunks(relPath),
      });
      const allowed = known[relPath] ?? [];
      expect(cmp.mismatches.filter((m) => !allowed.some((k) => covers(k, m)))).toEqual([]);
      for (const k of allowed)
        expect(
          cmp.mismatches.some((m) => covers(k, m)),
          `${relPath} no longer has this mismatch, remove it from known-failures.json: ${show(k)}`,
        ).toBe(true);
    });
  }
});

it('required.json lists only corpus files that exist, and no private ones', () => {
  for (const relPath of publicRequired) {
    expect(relPath.startsWith('tests/corpus/private/'), relPath).toBe(false);
    expect(existsSync(join(REPO_ROOT, relPath)), relPath).toBe(true);
  }
});

it('known-failures.json only names required files, each mismatch once', () => {
  for (const [relPath, entries] of Object.entries(known)) {
    expect(required.includes(relPath), relPath).toBe(true);
    expect(entries.length, relPath).toBeGreaterThan(0);
    const keys = entries.map(show);
    expect(new Set(keys).size, relPath).toBe(keys.length);
  }
});

it('known-failures.json quotes the detail of public mismatches and never of private ones', () => {
  for (const [relPath, entries] of Object.entries(known))
    for (const k of entries)
      expect(k.detail === undefined, `${relPath}: ${show(k)}`).toBe(
        relPath.startsWith('tests/corpus/private/'),
      );
});

describe('oracle-quirks.json', () => {
  it('names quirks documented in docs/ORACLE-QUIRKS.md, in required files', () => {
    const doc = readFileSync(join(REPO_ROOT, 'docs/ORACLE-QUIRKS.md'), 'utf8');
    for (const [relPath, quirks] of Object.entries(ORACLE_QUIRKS)) {
      expect(required.includes(relPath), relPath).toBe(true);
      for (const q of quirks) expect(doc.includes(`\`${q.quirk}\``), q.quirk).toBe(true);
    }
  });

  describe.runIf(engineAvailable())('lists only chunks that disagree with SML/NJ', () => {
    for (const relPath of Object.keys(ORACLE_QUIRKS)) {
      const file = join(REPO_ROOT, relPath);
      it.runIf(existsSync(file))(relPath, () => {
        const source = readFileSync(file, 'utf8');
        const oracle = JSON.parse(readFileSync(snapshotPath(file), 'utf8')) as OracleResult;
        const result = check(source, { trace: false });
        const listed = quirkChunks(relPath);
        for (const chunk of listed) {
          const others = listed.filter((c) => c !== chunk);
          const cmp = compareWithOracle(source, oracle, result, { quirkChunks: others });
          expect(cmp.ok, `chunk ${chunk} agrees with SML/NJ: remove it`).toBe(false);
        }
      });
    }
  });
});
