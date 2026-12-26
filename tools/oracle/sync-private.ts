/**
 * pnpm corpus:sync-private [--no-snapshot]
 *
 * Copy the programs in the folder TYPETRACE_PRIVATE_CORPUS names to
 * tests/corpus/private/ (gitignored) and record SML/NJ snapshots for them.
 * Programs copied earlier are not deleted; to start afresh, delete
 * tests/corpus/private/ first. See tests/corpus/README.md.
 */
import { cpSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { CORPUS_ROOT, corpusFiles, rel, snapshotPath } from './corpus.js';
import { runSmlnj, smlnjAvailable } from './smlnj.js';

const SOURCE = process.env.TYPETRACE_PRIVATE_CORPUS ?? '';
const TARGET = join(CORPUS_ROOT, 'private');

/** CM's folders of compiled files and archives are not corpus material. */
const wanted = (p: string) => basename(p) !== '.cm' && !p.endsWith('.zip');

function smlFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (!wanted(p)) continue;
    if (statSync(p).isDirectory()) smlFiles(p, out);
    else if (name.endsWith('.sml')) out.push(p);
  }
  return out;
}

function main(argv: string[]): number {
  if (!existsSync(SOURCE)) {
    console.error(
      SOURCE === ''
        ? 'set TYPETRACE_PRIVATE_CORPUS to the folder that holds the programs'
        : `folder not found: ${SOURCE}`,
    );
    return 2;
  }
  // Copy everything (libraries too), then snapshot the programs.
  cpSync(SOURCE, TARGET, { recursive: true, filter: wanted });
  const sources = new Set(smlFiles(SOURCE).map((s) => join(TARGET, relative(SOURCE, s))));
  const copied = corpusFiles('private').filter((f) => sources.has(f));
  console.log(`copied ${copied.length} programs into ${rel(TARGET)}`);
  if (argv.includes('--no-snapshot')) return 0;
  if (!smlnjAvailable()) {
    console.error('SML/NJ is not available; skipping snapshots');
    return 1;
  }
  for (const f of copied) {
    writeFileSync(
      snapshotPath(f),
      JSON.stringify(runSmlnj(readFileSync(f, 'utf8'), { cwd: dirname(f) }), null, 2) + '\n',
    );
    console.log(`wrote ${rel(snapshotPath(f))}`);
  }
  return 0;
}

process.exitCode = main(process.argv.slice(2));
