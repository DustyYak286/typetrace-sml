/**
 * pnpm exec tsx tests/blame/run.ts [--smlnj] [--heldout] [--verbose] [name-filter]
 *
 * Prints the blame benchmark: top-1 and top-3 accuracy of the suspects, how
 * often the intended fix is among the verified fixes, and each miss.
 */
import { HELDOUT_DIR, loadCases } from './cases.js';
import { engineAvailable, runBenchmark, type Mode } from './benchmark.js';

const args = process.argv.slice(2);
const mode: Mode = args.includes('--smlnj') || !engineAvailable() ? 'smlnj' : 'engine';
const verbose = args.includes('--verbose');
const filter = args.find((a) => !a.startsWith('--'));
const cases = loadCases(args.includes('--heldout') ? HELDOUT_DIR : undefined).filter(
  (c) => !filter || c.name.includes(filter),
);
const t0 = Date.now();
const s = runBenchmark(cases, mode);
for (const r of s.results) {
  if (!verbose && r.top1) continue;
  const mark = r.top1 ? 'ok  ' : r.top3 ? 'top3' : 'MISS';
  const sus = r.suspects
    .map((x) => `${JSON.stringify(x.text)}${x.hit ? '*' : ''} ${x.score}`)
    .join(', ');
  console.log(
    `${mark} ${r.name.padEnd(30)} bug ${JSON.stringify(r.bugText).padEnd(24)} ${r.code ?? ''} -> ${sus || '(no suspects)'}${r.error ? ` [${r.error}]` : ''}`,
  );
  if (verbose && r.fixes.length)
    console.log(
      `       fixes: ${r.fixes.join(' | ')}${r.intendedFix ? '  (intended fix found)' : ''}`,
    );
}
console.log(
  `\n${s.mode} mode, ${s.cases} cases in ${((Date.now() - t0) / 1000).toFixed(1)}s: top-1 ${s.top1}%, top-3 ${s.top3}%, intended fix offered ${s.intendedFix}%, OTHER codes ${s.other}`,
);
