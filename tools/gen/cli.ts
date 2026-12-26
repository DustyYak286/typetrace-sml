/**
 * pnpm gen [--count=500] [--seed=1] [--mode=mixed|well|ill] [--batch=200]
 *          [--shrink=5] [--budget=300] [--out=DIR] [--save] [--markdown] [--print]
 *
 * Generate random programs, run them through SML/NJ in batches, compare the
 * engine with SML/NJ on each, and shrink the first disagreements.
 *
 *   --out=DIR   write each shrunk disagreement to DIR as a .sml file
 *   --save      also add them to tests/corpus/generated/ with snapshots
 *               (regression corpus files; commit them with the engine fix)
 *   --markdown  print the report as Markdown (CI step summary)
 *   --print     only print the programs, without running anything
 *
 * Exits 1 if the engine disagreed with SML/NJ on any program.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CORPUS_ROOT, rel, snapshotPath } from '../oracle/corpus.js';
import { chunkStatus, runSmlnj, smlnjAvailable, smlnjVersion } from '../oracle/smlnj.js';
import {
  corpusText,
  describeVerdict,
  disagrees,
  judge,
  outcome,
  runPrograms,
  type EngineVerdict,
  type SmlnjOutcome,
} from './batch.js';
import { generateProgram, type GenMode } from './generate.js';
import { printProgram, type Program } from './ir.js';
import { shrinkProgram } from './shrink.js';

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const opt = (name: string, dflt: string) =>
  args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? dflt;

const count = Number(opt('count', '500'));
const seed = Number(opt('seed', '1'));
const mode = opt('mode', 'mixed') as GenMode;
const batch = Number(opt('batch', '200'));
const maxShrink = Number(opt('shrink', '5'));
const budget = Number(opt('budget', '300'));
const outDir = opt('out', '');
const markdown = flag('markdown');

/** A disagreement's kind, so shrinking keeps the same bug instead of finding another. */
function signature(v: EngineVerdict): string {
  if (v.kind === 'crash') return `crash ${v.message.split(' | ')[0]}`;
  if (v.kind === 'compared') return v.comparison.mismatches[0]?.kind ?? 'agrees';
  return v.kind;
}

const pct = (n: number, d: number) => (d === 0 ? '-' : `${((100 * n) / d).toFixed(1)}%`);

function main(): number {
  const programs = Array.from({ length: count }, (_, i) =>
    generateProgram(seed + i, `g${i}_`, { mode }),
  );
  if (flag('print')) {
    programs.forEach((p, i) => {
      console.log(`(* program ${i}, seed ${seed + i}, ${p.mutated ? 'ill' : 'well'} *)`);
      console.log(printProgram(p));
    });
    return 0;
  }
  if (!smlnjAvailable()) {
    console.error('pnpm gen needs SML/NJ (`sml` on PATH, or SMLNJ_BIN).');
    return 2;
  }

  const started = Date.now();
  const runs = runPrograms(programs, batch);
  const smlnjMs = Date.now() - started;

  const intent = { well: 0, ill: 0 };
  const sml: Record<SmlnjOutcome, number> = { accepted: 0, rejected: 0, runtime: 0, crash: 0 };
  const wellAccepted = { n: 0 };
  const illRejected = { n: 0 };
  const engine = { unavailable: 0, agrees: 0, disagrees: 0, crashed: 0 };
  const odd: string[] = [];
  const bad: { i: number; verdict: EngineVerdict }[] = [];

  /** Which declaration SML/NJ did not accept, and what it said (for the generator notes). */
  const why = (run: (typeof runs)[number]) => {
    const st = run.oracle.chunks.map((_c, j) => chunkStatus(run.oracle, j));
    const k = st.includes('crash') ? st.indexOf('crash') : st.findIndex((s) => s !== 'ok');
    const chunk = run.oracle.chunks[k];
    // No message: show what else SML/NJ printed for the declaration (an internal error, say).
    const said = (
      run.oracle.messages.find((m) => m.chunk === k)?.text.split('\n') ?? chunk?.declarations
    )
      ?.slice(0, 3)
      .join(' / ');
    const line = (run.source.split('\n')[k] ?? '').replaceAll(run.program.prefix, '').slice(0, 160);
    return `declaration ${k + 1} (${chunk?.failure ?? 'no exception'}${said ? `: ${said}` : ', no message'}): \`${line}\``;
  };
  runs.forEach((run, i) => {
    const o = outcome(run.oracle);
    sml[o]++;
    const note = (what: string) => {
      if (odd.length < 10) odd.push(`program ${i} (seed ${seed + i}) ${what}: ${why(run)}`);
    };
    if (run.program.mutated) {
      intent.ill++;
      if (o === 'rejected') illRejected.n++;
      else if (o === 'crash') note('crashed SML/NJ');
    } else {
      intent.well++;
      if (o === 'accepted') wellAccepted.n++;
      else note(`was meant to be well typed but SML/NJ says ${o}`);
    }
    const v = judge(run.source, run.oracle);
    if (v.kind === 'unavailable') engine.unavailable++;
    else if (v.kind === 'crash') engine.crashed++;
    else if (v.comparison.ok) engine.agrees++;
    else engine.disagrees++;
    if (disagrees(v)) bad.push({ i, verdict: v });
  });

  // Shrink the first few disagreements, one SML/NJ run per candidate.
  const shrunk: { i: number; what: string; text: string; tries: number }[] = [];
  for (const { i, verdict } of bad.slice(0, maxShrink)) {
    const want = signature(verdict);
    const run = runs[i] as (typeof runs)[number];
    const { program, tries } = shrinkProgram(
      run.program,
      (c) => {
        const src = printProgram(c);
        const v = judge(src, runSmlnj(src));
        return disagrees(v) && signature(v) === want;
      },
      budget,
    );
    const src = printProgram(program);
    const what = describeVerdict(judge(src, runSmlnj(src)));
    // Positions would refer to the prefixed program, not the corpus file: leave them out.
    const unplaced = what.replace(/ \(chunk \d+\)/, '').replace(/\b\d+\.\d+(?:-\d+\.\d+)? /g, '');
    const header =
      `Generated by pnpm gen (seed ${seed + i}, ${run.program.mutated ? 'ill' : 'well'} mode),\n` +
      `   shrunk from ${run.program.decs.length} declarations. The engine disagreed with SML/NJ:\n` +
      `   ${unplaced.replaceAll('(*', '( *').replaceAll('*)', '* )')}`;
    shrunk.push({ i, what, text: corpusText(program, header), tries });
  }

  if (outDir) {
    mkdirSync(outDir, { recursive: true });
    for (const s of shrunk) writeFileSync(join(outDir, `seed-${seed + s.i}.sml`), s.text);
  }
  if (flag('save')) {
    const dir = join(CORPUS_ROOT, 'generated');
    mkdirSync(dir, { recursive: true });
    for (const s of shrunk) {
      const file = join(dir, `seed-${seed + s.i}.sml`);
      writeFileSync(file, s.text);
      writeFileSync(snapshotPath(file), JSON.stringify(runSmlnj(s.text), null, 2) + '\n');
      console.error(`wrote ${rel(file)} and its snapshot`);
    }
  }

  const rows: [string, string][] = [
    ['programs', `${count} (seeds ${seed}-${seed + count - 1}, mode ${mode})`],
    ['SML/NJ', `${smlnjVersion()}, ${(smlnjMs / 1000).toFixed(1)} s in batches of ${batch}`],
    [
      'meant well typed, SML/NJ accepts',
      `${wellAccepted.n}/${intent.well} (${pct(wellAccepted.n, intent.well)})`,
    ],
    [
      'meant ill typed, SML/NJ rejects',
      `${illRejected.n}/${intent.ill} (${pct(illRejected.n, intent.ill)})`,
    ],
    [
      'SML/NJ outcomes',
      Object.entries(sml)
        .map(([k, n]) => `${k} ${n}`)
        .join(', '),
    ],
    [
      'engine',
      Object.entries(engine)
        .map(([k, n]) => `${k} ${n}`)
        .join(', '),
    ],
  ];
  if (markdown) {
    console.log('## Random programs vs SML/NJ\n');
    console.log('| | |\n| --- | --- |');
    for (const [k, val] of rows) console.log(`| ${k} | ${val} |`);
    if (odd.length) console.log(`\nGenerator notes:\n\n${odd.map((x) => `- ${x}`).join('\n')}`);
    if (bad.length) {
      console.log(`\n### ${bad.length} disagreements\n`);
      for (const { i, verdict } of bad.slice(0, 20))
        console.log(`- seed ${seed + i}: ${describeVerdict(verdict).replaceAll('|', '\\|')}`);
      for (const s of shrunk)
        console.log(
          `\n#### seed ${seed + s.i}, shrunk (${s.tries} tries)\n\n\`\`\`sml\n${s.text}\`\`\``,
        );
    }
  } else {
    for (const [k, val] of rows) console.log(`${k.padEnd(34)} ${val}`);
    for (const x of odd) console.log(`note: ${x}`);
    for (const { i, verdict } of bad.slice(0, 20))
      console.log(`DISAGREES seed ${seed + i}: ${describeVerdict(verdict)}`);
    for (const s of shrunk)
      console.log(`\n--- seed ${seed + s.i}, shrunk (${s.tries} tries)\n${s.text}`);
  }
  return bad.length > 0 ? 1 : 0;
}

process.exitCode = main();
