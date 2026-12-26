# Blame benchmark

How often does the explainer point at the real bug? Each file in `cases/`
is a small program with one typical type error, and a header naming
the bug and the intended fix:

```sml
(* @bug "xs :: x" @fix "xs @ [x]"
   @mistake "adds an element at the end with ::" *)
fun rev [] = []
  | rev (x :: xs) = rev xs :: x;
```

- `@bug` is the buggy code: its first occurrence after the header (or the
  n-th with `@nth n`; comments and string literals do not count), or an
  SML/NJ-style span `L.C-L.C`.
- `@fix` replaces the bug's text in the intended correct program.
- `@mistake` says what the student did, in words.

`cases.test.ts` checks every case: the header names real code, the program
parses, SML/NJ rejects it, and SML/NJ accepts it with the fix applied.

## Metrics

- **top-1 / top-3**: the first (or one of the first three) suspects hits the
  bug. A suspect hits when it lies inside the bug's span, or when the two
  spans overlap by at least half of their union.
- **intended fix offered**: a verified fix produces exactly the intended
  program (ignoring spaces and parentheses).
- **OTHER codes**: diagnostics that got no specific code (should stay 0).

## Running

```sh
pnpm exec tsx tests/blame/run.ts            # engine mode once check() exists
pnpm exec tsx tests/blame/run.ts --smlnj    # SML/NJ locates errors and re-checks edits
pnpm exec tsx tests/blame/run.ts --heldout  # the held-out set
pnpm exec tsx tests/blame/run.ts --verbose rev   # every case matching "rev", with fixes
```

In `--smlnj` mode only the counterfactual part of blame runs (holes and the
catalog fixes that need no types); evidence and type-directed fixes need the
engine's constraints.

## Held-out set

`heldout/` holds 35 cases written after the ranking was tuned on `cases/`,
and never used for tuning. Report both numbers; if they drift apart, the
heuristics are overfitting the benchmark.

## Results

| Date       | Mode   | Set       | Cases | Top-1 | Top-3 | Intended fix |
| ---------- | ------ | --------- | ----- | ----- | ----- | ------------ |
| 2026-10-29 | smlnj  | benchmark | 111   | 82.9% | 99.1% | 44.1%        |
| 2026-10-29 | smlnj  | held-out  | 35    | 94.3% | 100%  | 28.6%        |
| 2026-10-30 | engine | benchmark | 111   | 89.2% | 100%  | 67.6%        |
| 2026-10-30 | engine | held-out  | 35    | 94.3% | 100%  | 71.4%        |
| 2026-10-30 | smlnj  | benchmark | 111   | 83.8% | 100%  | 44.1%        |
| 2026-10-30 | smlnj  | held-out  | 35    | 94.3% | 100%  | 28.6%        |
| 2026-10-30 | engine | benchmark | 111   | 89.2% | 100%  | 68.5%        |
| 2026-10-30 | engine | held-out  | 35    | 94.3% | 100%  | 74.3%        |
| 2026-10-30 | engine | benchmark | 111   | 89.2% | 100%  | 69.4%        |
| 2026-10-30 | engine | benchmark | 111   | 91.0% | 100%  | 84.7%        |
| 2026-10-30 | engine | held-out  | 35    | 100%  | 100%  | 82.9%        |
| 2026-10-30 | smlnj  | benchmark | 111   | 84.7% | 100%  | 48.6%        |
| 2026-10-30 | smlnj  | held-out  | 35    | 97.1% | 100%  | 31.4%        |

Engine mode is the real thing (what the website shows); `benchmark.test.ts`
keeps its numbers from dropping. SML/NJ mode is the check that blame does not
depend on the engine's own constraints.

The last four rows are the first with re-checks cut down to the declarations
an edit can matter to (`src/explain/reduce.ts`); all four numbers were the
same without the cut.

The cases were written by us, modelled on mistakes students make;
they are not real student submissions.
