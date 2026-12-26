/**
 * pnpm corpus:sync-external [--no-snapshot] [--force] [--jobs=N] [--only=name,...]
 *
 * Build the external corpus (public SML projects, never committed) in
 * tests/corpus/external/ (gitignored) and record SML/NJ snapshots for it. The
 * sources and how their programs are made are in external-corpus.ts; each is
 * downloaded once, at its pinned commit, into tests/corpus/external/.cache/.
 *
 *   --no-snapshot  build the programs only
 *   --force        rewrite snapshots that exist already
 *   --jobs=N       SML/NJ processes at once (default 4)
 *   --only=a,b     just these sources
 *   --retry-dropped  try again the programs SML/NJ could not finish before
 *
 * A program SML/NJ cannot finish within 30 seconds (a long computation at top
 * level) is left out from then on (tests/corpus/external/dropped.json) and
 * listed in tests/corpus/external/SOURCES.md.
 */
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { EXTERNAL_SOURCES, type ExternalSource } from './external-corpus.js';
import { CORPUS_ROOT, rel, snapshotPath } from './corpus.js';
import { runSmlnjAsync, smlnjAvailable, smlnjVersion } from './smlnj.js';

const TARGET = join(CORPUS_ROOT, 'external');
const CACHE = join(TARGET, '.cache');
const TIMEOUT_MS = 30_000;
const DROPPED = join(TARGET, 'dropped.json');

/** Download the source's folders at its commit (once) and read them. */
function download(src: ExternalSource): Map<string, string> {
  const repoName = src.repo.split('/')[1] as string;
  const top = `${repoName}-${src.commit}`;
  const root = join(CACHE, top);
  const missing = src.folders.filter((f) => !existsSync(join(root, f)));
  if (missing.length > 0) {
    mkdirSync(CACHE, { recursive: true });
    const tarball = join(CACHE, `${top}.tar.gz`);
    if (!existsSync(tarball)) {
      const url = `https://codeload.github.com/${src.repo}/tar.gz/${src.commit}`;
      console.log(`downloading ${url}`);
      // curl, not fetch: it follows the machine's proxy settings.
      const r = spawnSync('curl', ['-fsSL', '--retry', '2', '-o', `${tarball}.part`, url], {
        encoding: 'utf8',
      });
      if (r.status !== 0) throw new Error(`${url}: ${r.stderr || r.error?.message}`);
      renameSync(`${tarball}.part`, tarball);
    }
    const r = spawnSync(
      'tar',
      ['-xzf', tarball, '-C', CACHE, ...missing.map((f) => `${top}/${f}`)],
      {
        encoding: 'utf8',
      },
    );
    if (r.status !== 0) throw new Error(`tar failed for ${src.name}: ${r.stderr}`);
  }
  const files = new Map<string, string>();
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else
        files.set(relative(root, p), /\.(sml|sig|fun)$/.test(name) ? readFileSync(p, 'utf8') : '');
    }
  };
  for (const f of src.folders) walk(join(root, f));
  return files;
}

/** Program files already in a source's folder (not the cache). */
function existingPrograms(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) existingPrograms(p, out);
    else if (name.endsWith('.sml')) out.push(p);
  }
  return out;
}

/** Write the source's programs; a changed program loses its snapshot. Returns their paths. */
async function stage(src: ExternalSource, skip: Record<string, string>): Promise<string[]> {
  const dir = join(TARGET, src.name);
  const programs = src
    .programs(await download(src))
    .filter((p) => skip[relative(TARGET, join(dir, p.path))] === undefined);
  const wanted = new Set(programs.map((p) => join(dir, p.path)));
  for (const old of existingPrograms(dir))
    if (!wanted.has(old)) {
      rmSync(old);
      rmSync(snapshotPath(old), { force: true });
    }
  for (const p of programs) {
    const file = join(dir, p.path);
    if (existsSync(file) && readFileSync(file, 'utf8') === p.text) continue;
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, p.text);
    rmSync(snapshotPath(file), { force: true });
  }
  console.log(`${src.name}: ${programs.length} programs`);
  return [...wanted];
}

/** Snapshot the files, `jobs` at a time; returns the files SML/NJ could not finish. */
async function snapshot(files: string[], jobs: number): Promise<{ file: string; why: string }[]> {
  const version = smlnjVersion();
  const dropped: { file: string; why: string }[] = [];
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < files.length) {
      const file = files[next++] as string;
      try {
        const r = await runSmlnjAsync(readFileSync(file, 'utf8'), {
          cwd: dirname(file),
          timeoutMs: TIMEOUT_MS,
          version,
        });
        writeFileSync(snapshotPath(file), JSON.stringify(r, null, 2) + '\n');
      } catch (e) {
        dropped.push({ file, why: String((e as Error).message).split('\n')[0] ?? '' });
      }
      if (++done % 25 === 0 || done === files.length)
        console.log(`snapshots: ${done}/${files.length}`);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, jobs) }, worker));
  return dropped;
}

/** Programs SML/NJ could not finish, by path under tests/corpus/external/, with why. */
function readDropped(): Record<string, string> {
  return existsSync(DROPPED)
    ? (JSON.parse(readFileSync(DROPPED, 'utf8')) as Record<string, string>)
    : {};
}

function writeSourcesNote(sources: readonly ExternalSource[], dropped: Record<string, string>) {
  const lines = [
    '# External corpus (generated by `pnpm corpus:sync-external`; not committed)',
    '',
    'Public SML code, downloaded at a pinned commit, to test the engine on code it was not written against.',
    '',
    '| Folder | Project | Commit | Licence | What |',
    '| --- | --- | --- | --- | --- |',
    ...sources.map(
      (s) =>
        `| ${s.name}/ | https://github.com/${s.repo} | ${s.commit.slice(0, 12)} | ${s.license} | ${s.about} |`,
    ),
  ];
  const drops = Object.entries(dropped).sort(([a], [b]) => a.localeCompare(b));
  if (drops.length > 0)
    lines.push(
      '',
      'Left out because SML/NJ could not finish them (dropped.json; `--retry-dropped` tries again):',
      '',
      ...drops.map(([file, why]) => `- ${file}: ${why}`),
    );
  writeFileSync(join(TARGET, 'SOURCES.md'), lines.join('\n') + '\n');
}

async function main(argv: string[]): Promise<number> {
  const flag = (name: string) => argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
  const only = flag('only')?.split(',');
  const jobs = Number(flag('jobs') ?? 4);
  const sources = EXTERNAL_SOURCES.filter((s) => !only || only.includes(s.name));
  if (sources.length === 0) {
    console.error(
      `no such source; the sources are: ${EXTERNAL_SOURCES.map((s) => s.name).join(', ')}`,
    );
    return 2;
  }
  const dropped = argv.includes('--retry-dropped') ? {} : readDropped();
  const files: string[] = [];
  for (const s of sources) files.push(...(await stage(s, dropped)));
  if (argv.includes('--no-snapshot')) {
    writeSourcesNote(EXTERNAL_SOURCES, dropped);
    return 0;
  }
  if (!smlnjAvailable()) {
    console.error('SML/NJ is not available; skipping snapshots (set SMLNJ_HOME, or install smlnj)');
    return 1;
  }
  const todo = files.filter((f) => argv.includes('--force') || !existsSync(snapshotPath(f)));
  console.log(`${todo.length} snapshots to record with SML/NJ ${smlnjVersion()}`);
  for (const d of await snapshot(todo, jobs)) {
    rmSync(d.file);
    dropped[relative(TARGET, d.file)] = d.why;
    console.log(`dropped ${rel(d.file)}: ${d.why}`);
  }
  writeFileSync(DROPPED, JSON.stringify(dropped, null, 2) + '\n');
  writeSourcesNote(EXTERNAL_SOURCES, dropped);
  return 0;
}

process.exitCode = await main(process.argv.slice(2));
