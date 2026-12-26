# Random programs

`pnpm gen` writes random core-SML programs, runs them through SML/NJ in
batches (one SML/NJ process per 200 programs), and checks the engine against
SML/NJ on each with the same comparison as the differential test
(`tests/differential/compare.ts`). The first disagreements are shrunk to a
small program that still shows the same kind of disagreement.

```sh
pnpm gen                          # 500 programs from seed 1
pnpm gen --count=10000 --seed=7   # programs use seeds 7 .. 10006
pnpm gen --count=1 --seed=1234    # one program, e.g. from a nightly report
pnpm gen --print --count=3        # just show programs
pnpm gen --save                   # add shrunk disagreements to tests/corpus/generated/
```

- `generate.ts`: type-directed generation. Half the programs are meant to be
  well typed. The other half have one deliberate error, placed where the
  context fixes the type (the declaration holding it is fully annotated).
  On 10,000 programs, SML/NJ accepted 100% of the first kind and rejected
  99.9% of the second. Top-level values only call functions that cannot
  loop, and every top-level name has a per-program prefix, so many programs
  can share one SML/NJ session.
- `batch.ts`: batch runs, split back into per-program results identical to
  running each program alone (tested).
- `shrink.ts`: greedy shrinking on the program tree (drop declarations,
  replace an expression by a part of it or a literal); each candidate is
  checked with SML/NJ and the engine.
- `cli.ts`: the command; exits 1 if the engine disagreed on any program.

CI runs `tools/gen/gen.test.ts` (generator properties, and 120 programs
through SML/NJ). The **Nightly random programs** workflow
(`.github/workflows/nightly.yml`) runs 10,000 programs on SML/NJ 110.99.3
when started by hand from the Actions tab, with new seeds each day. It lists disagreements in its summary and uploads
the shrunk repros.

The summary's "Generator notes" list programs SML/NJ did not treat as
intended: meant well typed but rejected, or a declaration on which SML/NJ
failed without an error message, with what SML/NJ printed. About 1 program
in 1,000 hits a 110.99.3 code generator failure on a function that can never
return (docs/ORACLE-QUIRKS.md); the harness skips that declaration.
