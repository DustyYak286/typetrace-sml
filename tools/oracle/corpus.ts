/**
 * Corpus discovery shared by the oracle CLI and the differential tests.
 *
 * tests/corpus/public/   committed, hand-written programs (one topic per file)
 * tests/corpus/syntax/   committed programs with syntax errors
 * tests/corpus/generated/ committed shrunk random programs (pnpm gen --save)
 * tests/corpus/private/  gitignored: your own programs, never committed
 * tests/corpus/external/ gitignored: public projects' code (pnpm corpus:sync-external)
 *
 * Each program `x.sml` has a snapshot `x.smlnj.json` (the OracleResult),
 * generated with `pnpm oracle snapshot` and checked in for public files.
 */
import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const CORPUS_ROOT = join(REPO_ROOT, 'tests/corpus');

export function snapshotPath(smlPath: string): string {
  return smlPath.replace(/\.sml$/, '.smlnj.json');
}

function walk(dir: string, out: string[]): void {
  if (!existsSync(dir)) return;
  // Hidden names (CM's .cm folders of compiled files, say) hold no programs.
  const names = readdirSync(dir)
    .filter((n) => !n.startsWith('.'))
    .sort();
  // A folder with a CM description file is a library a program loads (e.g.
  // `CM.make "lib/queue.cm"`), not a set of corpus programs.
  if (names.some((n) => n.endsWith('.cm'))) return;
  for (const name of names) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (name.endsWith('.sml')) out.push(p);
  }
}

/**
 * All corpus programs, optionally limited to "public" or "private". Public
 * programs live in public/; programs with syntax errors (which the parser's
 * "public corpus parses cleanly" test must not see) in syntax/; shrunk random
 * programs (which the website's Examples dialog does not list) in generated/.
 * The external corpus (other projects' code) is not part of "all": it is
 * only checked when asked for.
 */
export function corpusFiles(which: 'public' | 'private' | 'all' | 'external' = 'all'): string[] {
  const out: string[] = [];
  if (which === 'external') {
    walk(join(CORPUS_ROOT, 'external'), out);
    return out;
  }
  if (which !== 'private') {
    walk(join(CORPUS_ROOT, 'public'), out);
    walk(join(CORPUS_ROOT, 'syntax'), out);
    walk(join(CORPUS_ROOT, 'generated'), out);
  }
  if (which !== 'public') walk(join(CORPUS_ROOT, 'private'), out);
  return out;
}

export function rel(p: string): string {
  return relative(REPO_ROOT, p);
}
