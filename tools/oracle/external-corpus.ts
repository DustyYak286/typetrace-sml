/**
 * The external corpus: SML programs from public projects, to see how the
 * engine does on code it was not written against (the private corpus and our
 * own programs are what it was built on). The code is not ours, so it is
 * never committed: `pnpm corpus:sync-external` downloads each project at a
 * pinned commit into tests/corpus/external/ (gitignored), builds the programs
 * listed here and records SML/NJ snapshots for them. Then
 * `pnpm scoreboard --only=external` compares the engine with SML/NJ.
 *
 * Every source is under a permissive licence (MIT or BSD style).
 */

export interface ExternalProgram {
  /** Path under tests/corpus/external/<source>/. */
  readonly path: string;
  readonly text: string;
}

export interface ExternalSource {
  /** Folder under tests/corpus/external/. */
  readonly name: string;
  /** GitHub owner/name. */
  readonly repo: string;
  readonly commit: string;
  readonly license: string;
  readonly about: string;
  /** Folders of the repository to download, relative to its root. */
  readonly folders: readonly string[];
  /** The programs, from the downloaded files (path relative to the repository root, and text). */
  readonly programs: (files: ReadonlyMap<string, string>) => ExternalProgram[];
}

/**
 * Code that must not run in the oracle's SML/NJ session: it would end the
 * session (OS.Process.exit), touch the machine (files, processes, signals,
 * sockets), or needs MLton's own extensions (SML/NJ only reports them unbound,
 * which says nothing about the engine).
 */
const UNSAFE =
  /\b(OS\.Process|Posix|Unix\b|Socket|INetSock|OS\.FileSys|OS\.IO|openOut|openAppend|BinIO|MLton|Thread|Signals?\b)|\b_(import|export|prim|address|symbol|build_const|command_line_const|overload)\b/;

export function isSafe(text: string): boolean {
  return !UNSAFE.test(text);
}

/** Files of `files` in `folder` (not in its subfolders) with the extension, sorted. */
function filesIn(files: ReadonlyMap<string, string>, folder: string, ext: string): string[] {
  const prefix = folder.endsWith('/') ? folder : `${folder}/`;
  return [...files.keys()]
    .filter((p) => p.startsWith(prefix) && !p.slice(prefix.length).includes('/') && p.endsWith(ext))
    .sort();
}

const base = (p: string) => p.slice(p.lastIndexOf('/') + 1);

/**
 * An Exercism exercise as one program: its test library, the example
 * solution, then the tests, with the `use` lines that loaded the other two
 * removed. The last line, `val _ = Test.run testsuite`, is dropped: it exits
 * SML/NJ. The test library is written for Poly/ML: its one use of Poly/ML's
 * own `PolyML.makestring` (show any value) becomes a function that ignores
 * the value, so the library compiles in SML/NJ with the same types.
 */
export function exercismProgram(name: string, testlib: string, example: string, test: string) {
  const lib = testlib.replace(/\bPolyML\.makestring\b/g, '(fn _ => "(value)")');
  const tests = test
    .split('\n')
    .filter(
      (l) => !/^\s*use\s+"[^"]*"\s*;?\s*$/.test(l) && !/^\s*val\s+_\s*=\s*Test\.run\b/.test(l),
    )
    .join('\n');
  return (
    `(* Exercism SML track, exercise ${name}: test library, example solution and tests (MIT licence). *)\n\n` +
    `(* ---- testlib.sml (PolyML.makestring replaced) ---- *)\n${lib.trimEnd()}\n\n` +
    `(* ---- example.sml ---- *)\n${example.trimEnd()}\n\n` +
    `(* ---- test.sml ---- *)\n${tests.trimEnd()}\n`
  );
}

export const EXTERNAL_SOURCES: readonly ExternalSource[] = [
  {
    name: 'exercism',
    repo: 'exercism/sml',
    commit: 'bcc97f3aa9a5d2326781520ae029f71334816d88',
    license: 'MIT',
    about: 'Exercism SML track: an example solution and its tests for each exercise',
    folders: ['exercises/practice'],
    programs(files) {
      const out: ExternalProgram[] = [];
      const exercises = new Set(
        [...files.keys()]
          .map((p) => /^exercises\/practice\/([^/]+)\//.exec(p)?.[1])
          .filter((x): x is string => x !== undefined),
      );
      for (const ex of [...exercises].sort()) {
        const dir = `exercises/practice/${ex}`;
        const example = files.get(`${dir}/.meta/example.sml`);
        const test = files.get(`${dir}/test.sml`);
        const testlib = files.get(`${dir}/testlib.sml`);
        if (example === undefined || test === undefined || testlib === undefined) continue;
        // The test library only defines a function that exits; the solution must not exit itself.
        if (/\bOS\.Process\.exit\b/.test(example)) continue;
        out.push({ path: `${ex}.sml`, text: exercismProgram(ex, testlib, example, test) });
      }
      return out;
    },
  },
  {
    name: 'hamlet',
    repo: 'rossberg/hamlet',
    commit: '37275b954b9bbd53192457bf95f5e2a819aadb0e',
    license: 'MIT-style (doc/LICENSE.txt)',
    about: "HaMLet's tests of the Definition's corner cases",
    folders: ['test'],
    programs: (files) =>
      filesIn(files, 'test', '.sml')
        .map((p) => ({ path: base(p), text: files.get(p) ?? '' }))
        .filter((p) => isSafe(p.text)),
  },
  {
    name: 'mlton-regression',
    repo: 'mlton/mlton',
    commit: '5fe943391e539a502699327a6266b6e8e97939e1',
    license: 'HPND (MLton licence, BSD style)',
    about: "MLton's regression programs: regression/ (well typed), fail/ (rejected), warn/",
    folders: ['regression'],
    programs(files) {
      const out: ExternalProgram[] = [];
      for (const [folder, prefix] of [
        ['regression', ''],
        ['regression/fail', 'fail/'],
        ['regression/warn', 'warn/'],
      ] as const)
        for (const p of filesIn(files, folder, '.sml')) {
          const text = files.get(p) ?? '';
          // A program that never ends (regression/x.nonterm marks it) would hang SML/NJ.
          if (files.has(p.replace(/\.sml$/, '.nonterm')) || !isSafe(text)) continue;
          out.push({ path: prefix + base(p), text });
        }
      return out;
    },
  },
  {
    name: 'mlton-benchmark',
    repo: 'mlton/mlton',
    commit: '5fe943391e539a502699327a6266b6e8e97939e1',
    license: 'HPND (MLton licence, BSD style)',
    about: "MLton's benchmark programs: larger, realistic code (each defines Main.doit, not run)",
    folders: ['benchmark/tests'],
    programs: (files) =>
      filesIn(files, 'benchmark/tests', '.sml')
        .map((p) => ({ path: base(p), text: files.get(p) ?? '' }))
        .filter((p) => isSafe(p.text)),
  },
];
