# Contributing

Bug reports are welcome, above all programs where TypeTrace and SML/NJ
disagree: include the program and what SML/NJ 110.99.3 prints.

## Ground rules

- **Correctness first.** Every type the tool shows must match SML/NJ. The
  differential tests (`tests/differential/`) are the referee: never weaken or
  skip them, and never edit an `.smlnj.json` snapshot by hand.
- **Only your own code.** Do not put code from assignments, books or other
  projects in a commit, an issue or a pull request. Write your own example that
  shows the same thing.
- **Contracts are shared.** Changes to `packages/engine/src/contracts/` and
  `packages/engine/fixtures/` go in a pull request of their own, titled
  `contract: ...`. Prefer additions that break nothing.
- **Messages are for students.** Plain English, short sentences. State a
  conflict exactly; label a guessed fix "likely" or "possible", never certain.

## Commands

```sh
pnpm install
pnpm test            # vitest: unit, fixture and differential tests
pnpm typecheck
pnpm format          # run before every commit (CI checks it)
pnpm dev             # website at http://localhost:5173
pnpm scoreboard      # how much of the corpus agrees with SML/NJ
pnpm oracle snapshot tests/corpus/public/x.sml   # record SML/NJ's answer for a new corpus file
pnpm oracle verify   # check snapshots are current (CI)
pnpm corpus:sync-private   # your own programs, never committed (tests/corpus/README.md)
pnpm corpus:sync-external  # download other projects' SML code and snapshot it (tests/corpus/README.md)
pnpm ratchet origin/main   # required.json may only grow (CI, on PRs)
```

You need Node 22.12+, pnpm 10 and, for the oracle tests, SML/NJ. The snapshots
come from **110.99.3**, which CI installs. Ubuntu's package
(`sudo apt-get install -y smlnj`) is 110.79: fine for quick checks. On macOS
with SML/NJ in `/usr/local/smlnj`, set `SMLNJ_HOME=/usr/local/smlnj`, or it
cannot load its own libraries (`Io: openIn failed on ...`) and the oracle
tests fail.

## Layout

```
packages/engine/src/contracts/  shared types: AST, types, constraints, trace, diagnostics, env, results
packages/engine/src/types/      type printer (SML/NJ format) and type-string parser
packages/engine/src/parse/      lexer and parser
packages/engine/src/infer/      core inference, constraints, trace lines
packages/engine/src/basis/      initial environment
packages/engine/src/check/      pipeline entry point
packages/engine/src/explain/    error explanation, blame, fixes, warnings
packages/engine/src/modules/    structures, signatures, functors
packages/engine/fixtures/       two hand-written reference results (halved, shout-error)
apps/web/                       the website (React, Vite, CodeMirror 6)
tools/oracle/                   SML/NJ runner and snapshots
tools/gen/                      random program generator
tests/corpus/                   SML programs with SML/NJ's answers
tests/differential/             engine vs SML/NJ comparison, scoreboard
tests/blame/                    how often the explainer finds the real bug
```

Source goes through `parse`, then `check` (inference and modules, which record
constraints and derivation lines), then `explain`, which turns type clashes
into messages. The website shows the resulting `CheckResult`.
`docs/CONTRACTS.md` describes the data formats, and `docs/DERIVATION-STYLE.md`
how derivations read.

## Pull requests

- Before pushing: `pnpm format && pnpm typecheck && pnpm test`.
- When a corpus file starts passing, add it to
  `tests/differential/required.json` in the same pull request. The list only
  grows (`pnpm ratchet origin/main` checks this). If a required file fails
  while a fix is under way, list the exact mismatches in
  `tests/differential/known-failures.json`.
- `docs/ROADMAP.md` lists known gaps, which are good places to start.
