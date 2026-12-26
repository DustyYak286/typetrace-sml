# Roadmap

What TypeTrace still gets wrong or does not do yet. The figures are from
November 2026. Most important first within each section.

## Where things stand

| Check                                                     | Result                                                                               |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Public and generated corpus (`pnpm scoreboard`)           | every required file passes; `errors/type-arity.sml` has one known wording difference |
| External corpus (`pnpm scoreboard --only=external`)       | 407 of 487 programs agree completely with SML/NJ                                     |
| Random programs (`pnpm gen`, 5,000 programs, fresh seeds) | 31 disagree (0.6%), all on SML/NJ's bracketed error tag                              |

The external corpus is public SML code from other projects (Exercism's SML
track, HaMLet's tests, MLton's regression and benchmark programs),
downloaded by `pnpm corpus:sync-external`; see `tests/corpus/README.md`. The file
names below are paths under `tests/corpus/external/`.

## 1. Make the nightly random-program check green

The daily run in `.github/workflows/nightly.yml` is off until this is fixed.
Every known disagreement is in the tag SML/NJ puts after a type error's headline,
`[overload - bad instantiation]` versus `[tycon mismatch]`, or in which
headline it picks ("operator and operand do not agree" versus
"right-hand-side of clause does not agree with function result type").
Types and the error/no-error decision agree.

- SML/NJ chooses the tag from the order in which it unifies and from which
  overloaded literal's type variable gets instantiated. The engine now
  follows that order in more places, which halved the rate, but not all.
  Examples to start from: seeds 311040156, 311040268, 311040550 and
  311040818 (`pnpm gen --count=1 --seed=<seed>`), and `hamlet/withtype.sml`,
  `mlton-regression/withtype3.sml` to `withtype5.sml` and `fail/2.sml`.
- Students see this tag only in the "What SML/NJ says" line. The fix
  matters for the nightly check, not for the explanation.

## 2. Wrong or missing answers students could meet

- **Integer literals that become IntInf.int in a later declaration.**
  SML/NJ resolves `val l = [1, 2]` together with a later use as
  `IntInf.int` in some layouts, and the engine does not
  (`mlton-regression/int-inf.compare.sml`, `conversion.sml`).
- **Flexible records** (`{x, ...}` patterns whose fields are never known).
  SML/NJ reports one error with the headline "unresolved flex record (need
  to know the names of ALL the fields"; the engine sometimes reports two,
  or a follow-on error (`exercism/alphametics.sml`,
  `exercism/circular-buffer.sml`, `hamlet/flexrecord2.sml`,
  `mlton-regression/flexrecord.sml`, `flexrecord.2.sml`, `dfa-gen.sml`).
- **Recovering after a failed binding.** `mlton-regression/ref-flatten.2.sml`
  and `fail/pat.sml`: the engine binds names that SML/NJ does not, so it
  misses later "unbound" errors. `mlton-regression/pat.sml` shows one
  follow-on error too many.
- **Error counts:** duplicate record labels (`fail/pat.2.sml`,
  `fail/pat.3.sml`: SML/NJ also reports the type error) and a datatype with
  a free type variable (`datatype-with-free-tyvars.sml`: SML/NJ reports the
  later uses as well).
- **A written type on part of a cons pattern**, `fun f (x::r: run) ...`: the
  engine shows the argument as `run`, SML/NJ as the list type it stands for
  (the written type applies to `r` only). Same type, different name.
- Older items, still open: `val {a, a = y}` should give two errors; reals
  too small to represent are cut off at a slightly different point; some
  error texts say `?.intinf` where a student wrote `IntInf.int`; vector
  error wording.
- **Long operator chains.** `1 + 1 + ... + 1` with several hundred operands
  is reported as too long to check, because the checker recurses over the
  chain. A loop there would remove the limit.

## 3. The parser

SML/NJ gives specific errors the engine does not:

- "infix operator "&&" used without "op" in fun dec", "infix operator
  required, or delete parentheses" and "can't find function arguments in
  clause", with SML/NJ's counts (`mlton-regression/fail/infix.1.sml` to
  `infix.6.sml`, `fail/dec.sml`). These are typical student mistakes once
  they declare their own operators, so they are worth doing first.
- `where type ... and ...` is a syntax error in SML/NJ (`hamlet/where-and.sml`).
- Rebinding `=` (a warning in SML/NJ) and `val = : unit` in a signature
  (`fail/equal.sml`, `fail/special-ids.2.sml`).

## 4. Modules

- **Printing**, so the Types box matches the REPL:
  - `datatype t = ...` in a structure's signature (`5.sml`,
    `mlton-benchmark/peek.sml`, `fail/modules.17.sml`).
  - `<resultStr>` / `<returnStr>` in functor results (`opaque.sml`,
    `functor.sml`).
  - sharing constraints and `type t = Z.u` in printed signatures
    (`sharing.sml`, `modules.sml`).
  - a type known under a local name (`cobol.sml`'s `svalue`).
  - functor parameters with long basis signatures (`fixed-integer.sml`,
    `nextAfter.sml`, `real.sml`, `word-all.sml`).
- **Errors:**
  - `where type` with the wrong arity: SML/NJ reports two errors
    (`fail/modules.10.sml`, `13`, `14`).
  - which type "type definition spec inside of sharing" names (`modules.4`,
    `6`, `40`, `sigs.sml`).
  - "implied type sharing violation" (`modules.49`) and "type u must be a
    datatype" (`modules.16`).
  - `sharing T = T`, which SML/NJ accepts (`fail/sharing.sml`).
- **Not built yet:**
  - functor specs inside signatures, `funsig`, `functor G = F`, functors
    that take functors, and signatures inside a top-level `local`. These
    need a syntax-tree contract change first.
  - module derivations still repeat signature-matching lines and read less
    clearly than core ones.

## 5. Warnings

- The value restriction inside a functor body: SML/NJ warns "type vars not
  generalized" (`hamlet/functor-poly.sml`, `functor-poly2.sml`).
- SML/NJ gives both "type vars not generalized" and "binding not
  exhaustive" on one binding; the engine gives one (`warn/warning.sml`).
- Non-exhaustive warnings the engine gives and SML/NJ does not:
  `val NONE = ...` in `val rec`, `val nil = ...`, a `case` on word
  constants up to `0w32` (`warn/val-rec-constructor.sml`, `fail/exp.6.sml`,
  `weird-word2.sml`).
- An extra `val it = () : unit` binding after some top-level expressions
  (`17.sml`, `18.sml`, `19.sml`).

## 6. Basis library

Recently added: OS, Time, Date, the monomorphic vectors and arrays, the
slices, Array2, CommandLine, Byte, the Pack structures, FixedInt and SysWord.
Still missing:

- `Real64Array` and the other monomorphic real arrays and vectors
  (`mlton-benchmark/tensor.sml`, `zern.sml`).
- `SMLofNJ` (`SMLofNJ.Cont.callcc` and friends). It is SML/NJ-specific, but
  some continuation examples use it (`callcc2.sml`, `once.sml`).
- Smaller gaps noted earlier: `ListPair.unzipMap` / `find`, `Math.tau`,
  more of `TextIO`.

## 7. Speed

A 392-line program now takes 0.2 s (it took 13 s), and the pathological
`exponential.sml` 0.75 s. Still slow: `mlton-benchmark/zern.sml` (5.8 s) and
`md5.sml` (4 s). When a program has an error, the search for its likely
cause re-checks the program many times. Re-checking only the declaration with the
error would help. (The website runs the checker in a worker and stops it
after a time limit, so the page never freezes.)

## 8. Derivations

- A written type on a constructor that works for many types
  (`(Empty: 'a tree)`) should read as one step.
- Make module derivations as readable as core ones.

## 9. Testing

- Run the external corpus in CI: a weekly job that runs
  `pnpm corpus:sync-external` and `pnpm scoreboard --only=external` and
  posts the result. It should report, not fail, until the lists above are
  done.
- More external code:
  - SML/NJ's own library (`smlnj-lib`, big module code).
  - Rosetta Code's SML solutions.
  - the examples in Harper's _Programming in Standard ML_ and Ullman's book.
    These are copyrighted, so they belong in the private corpus.
- Extend the random program generator to structures, signatures and
  functors, and to checking derivations (every line follows from the lines
  it cites).
- Each external disagreement that gets fixed should leave a small program of
  our own in `tests/corpus/public/`.

## 10. Beyond correctness

- Put the site online (GitHub Pages or any static host) and collect feedback.
- A practice mode: the student predicts the next line of a derivation
  before it is revealed.
- Exercise sets with checking.
- Interactive explanations of the value restriction and equality types,
  the two topics students most often find confusing.
