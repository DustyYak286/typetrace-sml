# Corpus

SML programs that the engine must agree with SML/NJ on.

```
public/core/      one topic per file; no errors
public/modules/   structures, signatures and functors; no errors
public/errors/    typical mistakes (type and name errors); failing declarations are marked
syntax/           programs with syntax errors, kept out of public/ so the parser's
                  "public corpus parses cleanly" test does not see them
generated/        random programs on which the engine once disagreed with SML/NJ,
                  shrunk by `pnpm gen --save` (regression tests; errors are marked),
                  kept out of public/ so the website does not list them as examples
private/          your own programs (gitignored); see below
external/         other projects' public SML code (gitignored); see below
```

Every `x.sml` has a snapshot `x.smlnj.json`: what SML/NJ 110.99.3 says about
each top-level declaration (bindings with types, errors, warnings). Snapshots
are generated, never edited: write the program, run
`pnpm oracle snapshot tests/corpus/public/<dir>/x.sml` (Ubuntu's 110.79 will do), push, and the Oracle snapshots workflow rewrites it with
110.99.3. See docs/ORACLE-QUIRKS.md.

## Rules (checked by `tests/differential/corpus.test.ts`)

- A program starts with a comment saying what it is about. In `errors/` the
  comment names the mistake ("Mistake: ...").
- Every top-level declaration ends with `;` (except in `syntax/`, where a
  syntax error may swallow the rest of the file).
- Programs in `core/` and `modules/` compile without errors; warnings (value
  restriction, non-exhaustive matches) are fine and intended in some files.
- In `errors/`, `syntax/` and `generated/`, the line before each declaration
  that SML/NJ rejects is `(* error *)`, and no other declaration fails. Most error files also contain
  the corrected declaration, which must compile.
- Avoid top-level declarations that raise at run time (SML/NJ then prints no
  binding and later uses of the name are unbound).

## The differential test

`tests/differential/compare.ts` decides whether the engine agrees with SML/NJ
on a file: the same top-level bindings with the same types (up to renaming
type variables), errors in the same declarations, and in declarations with
type errors the same number of errors, each overlapping the region SML/NJ
reports (syntax errors count by presence only), and the same for warnings. `pnpm scoreboard` shows every
file.

When a corpus file starts passing, add it to
`tests/differential/required.json` in the same PR (the list only grows).
`tests/differential/known-failures.json` lets a required file keep a named
kind of mismatch while a fix is under way; remove the entry when it is fixed
(the test insists).

## The external corpus

Everything above was written for this project, so it
cannot show how the engine copes with code it was not built against. The
external corpus is public SML code from other projects, downloaded at pinned
commits (`tools/oracle/external-corpus.ts` lists the sources and how their
programs are made):

- `exercism/`: the Exercism SML track's example solutions, each with its
  tests (MIT);
- `hamlet/`: HaMLet's tests of the Definition's corner cases (MIT style);
- `mlton-regression/`: MLton's regression programs, including `fail/`
  (programs that must be rejected) and `warn/`;
- `mlton-benchmark/`: MLton's benchmark programs, larger realistic code.

The code is not ours, so it is never committed (`tests/corpus/external/` is
gitignored). Programs that would end the SML/NJ session or touch the machine
(processes, files, sockets) and MLton-only extensions are left out.

```sh
export SMLNJ_HOME=/usr/local/smlnj        # on a Mac
pnpm corpus:sync-external                  # download, build the programs, record SML/NJ snapshots
pnpm scoreboard --only=external            # compare the engine with SML/NJ
```

SML/NJ runs each program's top-level code, as `use` does. A program that does
not finish within 30 seconds is left out and listed in
`tests/corpus/external/SOURCES.md`. The external corpus is not part of
`pnpm test`; when it shows an engine bug, write a small program of our own
that shows it, put it in `public/` (or `generated/`), and require it as usual.

## The private corpus

Programs you want to test but not publish go in `private/`, which git ignores.
Copy them there from another folder, with SML/NJ's answers, like this:

```sh
TYPETRACE_PRIVATE_CORPUS="/path/to/folder" pnpm corpus:sync-private
pnpm scoreboard --only=private
```

To make `pnpm test` insist on some of these files, list their paths in
`private/required.json` (also ignored by git), in the form of
`tests/differential/required.json`.
