/**
 * pnpm oracle run <file.sml>          print what SML/NJ says, as JSON
 * pnpm oracle snapshot [files...]     (re)write .smlnj.json snapshots (default: whole corpus)
 * pnpm oracle verify [files...]       fail if any snapshot is stale or missing (used in CI)
 * pnpm oracle diff [files...]         how this SML/NJ differs from the snapshots (informational)
 *
 * Options: --public / --private / --external limit the default file set; --markdown makes
 * `diff` print a Markdown report (for the CI step summary).
 *
 * The snapshots of record come from SML/NJ 110.99.3
 * (CI installs it; set SMLNJ_BIN to use a particular `sml`). Snapshots written
 * by another release are rewritten by the "Oracle snapshots" workflow.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { corpusFiles, rel, snapshotPath } from './corpus.js';
import { diffOracleResults } from './diff.js';
import { runSmlnj, smlnjAvailable, smlnjBin, smlnjVersion, type OracleResult } from './smlnj.js';

const ORACLE_OF_RECORD = '110.99.3';

function serialize(r: OracleResult): string {
  return JSON.stringify(r, null, 2) + '\n';
}

function main(argv: string[]): number {
  const flags = new Set(argv.filter((a) => a.startsWith('--')));
  const [cmd, ...args] = argv.filter((a) => !a.startsWith('--'));
  if (!smlnjAvailable()) {
    console.error(
      `SML/NJ (\`${smlnjBin()}\`) is not available. Install it: sudo apt-get install -y smlnj`,
    );
    return 2;
  }
  const which = flags.has('--public')
    ? 'public'
    : flags.has('--private')
      ? 'private'
      : flags.has('--external')
        ? 'external'
        : 'all';
  const files = args.length > 0 ? args.map((a) => resolve(a)) : corpusFiles(which);
  const version = smlnjVersion();

  switch (cmd) {
    case 'run': {
      for (const f of files)
        console.log(
          JSON.stringify(runSmlnj(readFileSync(f, 'utf8'), { cwd: dirname(f) }), null, 2),
        );
      return 0;
    }
    case 'snapshot': {
      if (version !== ORACLE_OF_RECORD)
        console.error(
          `note: SML/NJ ${version} is not the oracle of record (${ORACLE_OF_RECORD}); ` +
            'CI rewrites public snapshots with it after you push.',
        );
      for (const f of files) {
        writeFileSync(
          snapshotPath(f),
          serialize(runSmlnj(readFileSync(f, 'utf8'), { cwd: dirname(f) })),
        );
        console.log(`wrote ${rel(snapshotPath(f))}`);
      }
      return 0;
    }
    case 'verify': {
      let stale = 0;
      for (const f of files) {
        const snap = snapshotPath(f);
        const fresh = serialize(runSmlnj(readFileSync(f, 'utf8'), { cwd: dirname(f) }));
        if (!existsSync(snap)) {
          console.error(`missing snapshot: ${rel(snap)}`);
          stale++;
        } else if (readFileSync(snap, 'utf8') !== fresh) {
          console.error(`stale snapshot: ${rel(snap)} (run: pnpm oracle snapshot ${rel(f)})`);
          stale++;
        }
      }
      console.log(
        `${files.length - stale}/${files.length} snapshots up to date (SML/NJ ${version})`,
      );
      return stale === 0 ? 0 : 1;
    }
    case 'diff': {
      const md = flags.has('--markdown');
      const lines: string[] = [];
      let semantic = 0;
      let cosmetic = 0;
      let compared = 0;
      for (const f of files) {
        const snap = snapshotPath(f);
        if (!existsSync(snap)) continue;
        const old = JSON.parse(readFileSync(snap, 'utf8')) as OracleResult;
        const label = `SML/NJ ${version}`;
        const diffs = diffOracleResults(
          old,
          runSmlnj(readFileSync(f, 'utf8'), { cwd: dirname(f) }),
          [`snapshot (${old.smlnjVersion ?? 'unknown'})`, label],
        );
        compared++;
        if (diffs.length === 0) continue;
        lines.push(md ? `\n#### \`${rel(f)}\`\n` : `\n${rel(f)}`);
        for (const d of diffs) {
          if (d.level === 'semantic') semantic++;
          else cosmetic++;
          lines.push(`${md ? '- ' : '  '}[${d.level}] chunk ${d.chunk}: ${d.what}`);
        }
      }
      const summary = `${compared} files compared with SML/NJ ${version}: ${semantic} semantic and ${cosmetic} cosmetic differences`;
      console.log(
        md
          ? `### Oracle differences\n\n${summary}\n${lines.join('\n')}`
          : `${summary}${lines.join('\n')}`,
      );
      return 0;
    }
    default:
      console.error(
        'usage: pnpm oracle <run|snapshot|verify|diff> [--public|--private] [files...]',
      );
      return 2;
  }
}

// exitCode rather than process.exit(): exiting at once would cut off large JSON written to a pipe.
process.exitCode = main(process.argv.slice(2));
