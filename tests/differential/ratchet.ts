/**
 * pnpm ratchet <base-ref>
 *
 * required.json is append-only: once a corpus file is required, it stays
 * required. CI runs this on pull requests with the PR's base branch
 * (`origin/main`): every file the base branch's required.json lists must
 * still be listed. Exits 1, naming the dropped files, if any is not.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REPO_ROOT } from '../../tools/oracle/corpus.js';

const REQUIRED = 'tests/differential/required.json';

/** The files `base` requires that `current` does not. */
export function droppedFromRequired(base: readonly string[], current: readonly string[]): string[] {
  const now = new Set(current);
  return base.filter((f) => !now.has(f));
}

function main(argv: string[]): number {
  const ref = argv[0];
  if (ref === undefined) {
    console.error('usage: pnpm ratchet <base-ref>   (e.g. origin/main)');
    return 2;
  }
  const base = JSON.parse(
    execFileSync('git', ['show', `${ref}:${REQUIRED}`], { cwd: REPO_ROOT, encoding: 'utf8' }),
  ) as string[];
  const current = JSON.parse(readFileSync(join(REPO_ROOT, REQUIRED), 'utf8')) as string[];
  const dropped = droppedFromRequired(base, current);
  if (dropped.length > 0) {
    console.error(
      `${REQUIRED} is append-only, but this change drops ${dropped.length} file(s) that ${ref} requires:\n` +
        dropped.map((f) => `  ${f}`).join('\n') +
        '\nPut them back; if one fails now, that is a regression to fix (or, while a fix is under ' +
        'way, an entry in known-failures.json).',
    );
    return 1;
  }
  console.log(`${REQUIRED}: all ${base.length} files ${ref} requires are still required`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  process.exitCode = main(process.argv.slice(2));
