/**
 * pnpm scoreboard [--json] [--only=public|private|external]
 *
 * How far the engine agrees with SML/NJ across the whole corpus. Always exits
 * 0; the hard gate is the differential test over required.json.
 */
import { existsSync, readFileSync } from 'node:fs';
import { check, NotImplementedError } from '../../packages/engine/src/index.js';
import { corpusFiles, rel, snapshotPath } from '../../tools/oracle/corpus.js';
import type { OracleResult } from '../../tools/oracle/smlnj.js';
import { compareWithOracle, quirkChunks } from './compare.js';

const args = process.argv.slice(2);
const json = args.includes('--json');
const only = (args.find((a) => a.startsWith('--only='))?.slice(7) ?? 'all') as
  'public' | 'private' | 'external' | 'all';

const rows: {
  file: string;
  status: string;
  bindings: string;
  declarations: string;
  chunks: string;
  first: string;
}[] = [];
let bm = 0;
let bt = 0;
let dm = 0;
let dt = 0;
let cm = 0;
let ct = 0;
let passed = 0;

for (const file of corpusFiles(only)) {
  const snap = snapshotPath(file);
  if (!existsSync(snap)) {
    rows.push({
      file: rel(file),
      status: 'NO SNAPSHOT',
      bindings: '',
      declarations: '',
      chunks: '',
      first: 'run: pnpm oracle snapshot',
    });
    continue;
  }
  const source = readFileSync(file, 'utf8');
  const oracle = JSON.parse(readFileSync(snap, 'utf8')) as OracleResult;
  try {
    const cmp = compareWithOracle(source, oracle, check(source, { trace: false }), {
      quirkChunks: quirkChunks(rel(file)),
    });
    bm += cmp.bindingsMatched;
    bt += cmp.bindingsTotal;
    dm += cmp.declarationsMatched;
    dt += cmp.declarationsTotal;
    cm += cmp.chunksMatched;
    ct += cmp.chunksTotal;
    if (cmp.ok) passed++;
    rows.push({
      file: rel(file),
      status: cmp.ok ? 'PASS' : 'FAIL',
      bindings: `${cmp.bindingsMatched}/${cmp.bindingsTotal}`,
      declarations: `${cmp.declarationsMatched}/${cmp.declarationsTotal}`,
      chunks: `${cmp.chunksMatched}/${cmp.chunksTotal}`,
      first: cmp.mismatches[0] ? `${cmp.mismatches[0].kind}: ${cmp.mismatches[0].detail}` : '',
    });
  } catch (e) {
    const what = e instanceof NotImplementedError ? 'NOT IMPLEMENTED' : 'CRASH';
    rows.push({
      file: rel(file),
      status: what,
      bindings: '',
      declarations: '',
      chunks: '',
      first: String((e as Error).message).split('\n')[0] ?? '',
    });
  }
}

if (json) {
  console.log(
    JSON.stringify(
      {
        passed,
        files: rows.length,
        bindings: [bm, bt],
        declarations: [dm, dt],
        chunks: [cm, ct],
        rows,
      },
      null,
      2,
    ),
  );
} else {
  for (const r of rows)
    console.log(
      `${r.status.padEnd(15)} ${r.file.padEnd(60)} ${r.bindings.padEnd(8)} ${r.declarations.padEnd(8)} ${r.chunks.padEnd(8)} ${r.first}`,
    );
  console.log(
    `\n${passed}/${rows.length} files pass; bindings ${bm}/${bt}; declarations ${dm}/${dt}; ` +
      `error and warning agreement ${cm}/${ct} chunks`,
  );
}
