# SML/NJ oracle quirks

Things SML/NJ does that the differential harness must account for.
Add an entry whenever a mismatch turns out to be the oracle's fault.

## Which SML/NJ

The oracle of record is **SML/NJ 110.99.3**.
Every committed `.smlnj.json` snapshot records the release that wrote it in
`smlnjVersion`.

- Ubuntu's package is **110.79** (`sudo apt-get install
-y smlnj`). Use it to write snapshots for new corpus
  files and for quick checks.
- When a branch with corpus changes is pushed, the **Oracle snapshots**
  workflow (`.github/workflows/snapshots.yml`) rebuilds every public snapshot
  with 110.99.3, commits the result to the branch as
  `oracle: refresh snapshots with SML/NJ 110.99.3`, and starts CI on that
  commit. **Pull before you push again.** It can also be started by hand from
  the Actions tab for any branch.
- CI's `test` job verifies the snapshots against 110.99.3; the first CI run on
  a push that adds 110.79 snapshots fails at "Oracle snapshots are up to date"
  until the refresh commit lands.
- CI's `oracle-versions` job runs `pnpm oracle diff --public` with 110.79 and
  lists every difference from the 110.99.3 snapshots in its step summary.
  Semantic ones (status, types, error positions) go in the table below.
- `SMLNJ_BIN=/path/to/sml` picks the SML/NJ the oracle runs.
- The private corpus never reaches CI, so its snapshots come from the
  local SML/NJ (`pnpm corpus:sync-private`).

## Quirks

| Quirk                                                                                       | Example                                                                                                                                                                                                                                                                      | Handling                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The REPL discards the rest of piped input after the first error                             | `sml < file.sml` stops at the first type error                                                                                                                                                                                                                               | The oracle splits the file into top-level chunks (`tools/oracle/chunk.ts`) and loads each from its own file with `use`                                                                                                                                                                                                                                                                        |
| Annotated values print with the abbreviation's name                                         | `val t : itree = ...` prints `t : itree`                                                                                                                                                                                                                                     | The engine prints the abbreviation exactly where SML/NJ does; `compare.ts` compares printed types as they are, up to renaming of type variables                                                                                                                                                                                                                                               |
| Values of a structure's type print with the structure path                                  | `val m = IntMax.max (3, 4)` prints `m : IntOrd.t`                                                                                                                                                                                                                            | The engine prints the same path, also through `:` and `:>`; `compare.ts` needs nothing                                                                                                                                                                                                                                                                                                        |
| 110.79 crashes on some inputs                                                               | `fun id (x : 'a) : 'a = x + 1` raises `Match` inside the compiler                                                                                                                                                                                                            | The chunk records `failure: "Match"` with no error message; `chunkStatus` calls it `crash` and the harness skips the chunk                                                                                                                                                                                                                                                                    |
| 110.99.3's code generator fails on some functions that can never return                     | `fun f x y = (f "" (fn _ => x) ^ f "hi" y) ^ "a"` (every path calls `f` again) prints a register-allocator dump (`=========== K=12 ===========`) and `use` raises `Error`, with no error message. 9 of the 10,000 generated programs of 30 Oct 2026; 110.79 accepts them all | Type checking had already succeeded, so this is not a type error. `chunkStatus` calls it `crash` and the harness skips the chunk; `pnpm gen` notes the program with SML/NJ's output. The name stays unbound, so a later use of it is an SML/NJ error that the engine rightly does not report: `compare.ts` also skips the later chunks where SML/NJ says that name is unbound                 |
| A chunk that type checks but raises when run prints no bindings                             | `val x = 3 div 0`: 110.99.3 records the exception the program raised (`failure: "Div"`; also `Bind`, `Match`, `Fail`, its own exceptions, ...), 110.79 records `"ExnDuringExecution"`                                                                                        | `chunkStatus` calls it `runtime`; the engine's bindings in that chunk are not compared, but it must report no error there. In 110.99.3 the compiler's own failures raise `Error` (or `Compile`), so a program that raises an exception of its own with one of those names counts as a crash                                                                                                   |
| A name whose declaration raised stays unbound afterwards                                    | `val x = hd []` then `val y = x + 1` is an unbound-name error                                                                                                                                                                                                                | `compare.ts` skips later chunks where SML/NJ says the name is unbound; if the lost declaration shadowed an older one, SML/NJ uses the older binding silently, so chunks that use the name (identifier tokens) are skipped too                                                                                                                                                                 |
| Lexical errors fail with `Compile`; type errors with `Error` (110.79) or nothing (110.99.3) | `#"aaa"` (character constant not length 1)                                                                                                                                                                                                                                   | Any failed chunk with an error message counts as an error chunk, whatever the exception                                                                                                                                                                                                                                                                                                       |
| One phrase is compiled together, the oracle's chunks one by one                             | `val x = 1 + true val y = x ^ "a"` (no `;` between): the REPL and `use` report only `1 + true`, since in the phrase x keeps its (error) type; the oracle, compiling `val y = x ^ "a"` as a chunk of its own, also says `unbound variable or constructor: x`                  | The engine follows SML/NJ: in the rest of the phrase a failed declaration's names keep their types, after the `;` they are unbound. `compare.ts` drops an "unbound" message for a name whose declaration failed in an earlier chunk of the same phrase, and treats a chunk that failed only because of such messages like one that raised (its bindings are not compared, its names are lost) |
| Programs may load libraries by relative path                                                | `CM.make "lib/queue.cm"`                                                                                                                                                                                                                                                     | The oracle runs SML/NJ in the program's folder; folders holding a `.cm` file are libraries, not corpus programs                                                                                                                                                                                                                                                                               |
| Signatures and structure types end at the margin (110.99.3)                                 | `signature S = sig` … `end`, and a functor's `end) : sig`                                                                                                                                                                                                                    | `parseOutput` keeps a declaration together through its indented lines and the lines that start with `end`                                                                                                                                                                                                                                                                                     |
| `pnpm oracle run` output was cut off when piped                                             | large files gave invalid JSON                                                                                                                                                                                                                                                | The CLI sets `process.exitCode` instead of calling `process.exit`                                                                                                                                                                                                                                                                                                                             |
| Multi-argument type applications print without a space                                      | `('a,'b) forkTree`                                                                                                                                                                                                                                                           | Our printer matches it                                                                                                                                                                                                                                                                                                                                                                        |
| Value-restricted variables print as dummy types                                             | `val r = ref []` prints `?.X1 list ref`                                                                                                                                                                                                                                      | `normalizeTypeString` renumbers `?.Xn`; the engine prints dummies via `printScheme(..., { dummies })`                                                                                                                                                                                                                                                                                         |
| Columns on the first line of a file are one too high (110.79)                               | `val x : int = "a"` on line 1 is reported at 1.6, on line 2 at 2.5                                                                                                                                                                                                           | Every chunk file starts with a blank line, and `runSmlnj` subtracts it from the reported lines                                                                                                                                                                                                                                                                                                |
| One error can be reported over a whole declaration                                          | `val n = shout 5` is an error at `n = shout 5` (4.5-4.16)                                                                                                                                                                                                                    | `compare.ts` asks that the engine's error overlap SML/NJ's region, not that it start at the same column                                                                                                                                                                                                                                                                                       |
| A rule mismatch is reported over the whole `case`                                           | `types of rules do not agree` covers the `case` from `case` to its last rule, where the engine points at the arm that disagrees; a second error inside the `case` then comes first by position                                                                               | `compare.ts` pairs SML/NJ's errors with the engine's one to one by overlap, in any order (not k-th with k-th)                                                                                                                                                                                                                                                                                 |
| 110.79 never warns `binding not exhaustive`                                                 | `val (x :: _) = [1, 2]` warns in 110.99.3 only                                                                                                                                                                                                                               | Against a 110.79 snapshot (the private corpus) `compare.ts` ignores the engine's NONEXHAUSTIVE_BINDING warnings                                                                                                                                                                                                                                                                               |
| A mismatch can be followed by an overloading error inside it                                | `Counter.inc Counter.zero + 1` (`errors/opaque-type-leak.sml`): `operator and operand do not agree` at 17.5-17.39, then `overloaded variable not defined at type` at 17.36                                                                                                   | Deliberate difference: the engine reports the mistake once, and `compare.ts` does not count an overloading error that lies inside another error of its chunk                                                                                                                                                                                                                                  |

## SML/NJ bugs the engine does not copy

Where SML/NJ disagrees with the Definition of Standard ML and the project
has decided to follow the Definition, the affected chunks are listed in
`tests/differential/oracle-quirks.json` under the quirk's id, and the
harness does not compare them. The test checks that every id is documented
here and that every listed chunk really disagrees, so the list cannot grow
into a way to hide engine bugs. Engine bugs go in `known-failures.json`
instead.

### `opaque-functor-results-leak`

**Opaque functor results leak in 110.99.3.** A functor whose result is
ascribed with `:>` must give each structure it makes new abstract types:
in the Definition, the types the result signature leaves abstract are made
afresh at each application. 110.99.3 lets the functor body's types show
through instead:

```sml
signature TABLE = sig type key type t val empty : t val insert : key * t -> t end;
functor MkTable (K : sig type t end) :> TABLE where type key = K.t =
  struct type key = K.t type t = K.t list val empty = [] fun insert (k, d) = k :: d end;
structure D = MkTable (struct type t = int end);   (* structure D : TABLE? *)
val bad : int list = D.empty;                     (* accepted *)

functor F (X : sig end) :> sig type t val x : t end = struct type t = int val x = 1 end;
structure A = F (struct end);  (* structure A : sig type t = int val x : t end *)
val y : int = A.x;             (* accepted *)
```

Decision (30 Oct 2026): the engine keeps the Definition's
behaviour, so it rejects `bad` and `y` (`D.t` and `A.t` are abstract) and
does not print `type t = int`. `modules/opaque-functor-results.sml` shows
the quirk, and `modules/functor-generative.sml` meets it too (`IntPair`,
where SML/NJ prints `type pair = IntElem.t * IntElem.t`); their affected
chunks are listed in `oracle-quirks.json`. Ascribing
a structure directly (`structure S :> SIG = struct ... end`) is not
affected.

## Where SML/NJ departs from the Definition and the engine follows SML/NJ

These need no entry in `oracle-quirks.json`: the engine agrees with SML/NJ.

- **A second `where type` on a shared type**.
  `signature S2 = sig type t type u sharing type t = u end where type t =
int where type u = string;` In the Definition (rule 64) a `where type`
  must name a type the signature still leaves abstract; after the first
  `where`, `u` is `int`, so the second is ill-formed. 110.99.3 accepts the
  signature, prints both definitions (`type t = int`, `type u = string`,
  `sharing type u = t`) and rejects every structure ascribed it: `struct
type t = int type u = string end` gets "type sharing violation: t # u",
  `struct type t = int type u = int end` gets "type u does not match
  definitional specification". The engine does the same
  (`errors/sig-where-sharing.sml`); a program that uses such a signature
  fails at its ascription either way.

## 110.79 vs 110.99.3

Differences found by the `oracle-versions` CI job and `pnpm oracle diff
--public` (110.79 against the 110.99.3 snapshots). The differential test
compares bindings' types, which errors each chunk has and where they are, so
the first four rows can change a differential result; that is why only
110.99.3 snapshots are committed.

| Where                                                                                    | 110.79                                                                                                            | 110.99.3                                                                          |
| ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `fun id (x : 'a) : 'a = x + 1`                                                           | compiler crash (`Match`), no message                                                                              | error 2.24-2.29 `operator and operand do not agree [overload - user bound tyvar]` |
| an overloaded operator at a type it lacks                                                | error over the expression, `operator and operand don't agree [overload conflict]` (`"Hello, " + name`: 1.19-1.35) | error at the operator only, `overloaded variable not defined at type` (1.29)      |
| `errors/opaque-type-leak.sml`, chunk 2                                                   | one error                                                                                                         | two errors: the mismatch and `overloaded variable not defined at type`            |
| a type reached through a functor's result (`modules/priority-queue-functor.sml`)         | prints the path inside the result, `P.Elem.t option`                                                              | prints the argument's name, `IntOrd.t option`                                     |
| a function that can never return, e.g. `fun f x y = (f "" (fn _ => x) ^ f "hi" y) ^ "a"` | accepted                                                                                                          | code generator failure, no message (see Quirks)                                   |
| `val (x :: _) = ...` and similar                                                         | no warning                                                                                                        | warning `binding not exhaustive`                                                  |
| every "... don't agree" message                                                          | `don't agree`                                                                                                     | `do not agree` (same position)                                                    |
| overloading tags                                                                         | `[overload conflict]`, operands shown as `[int ty]`                                                               | `[overload - bad instantiation]`, operands shown as `'Z[INT]`                     |
| a compile error inside `use`                                                             | `use` raises `Error`                                                                                              | `use` returns normally; only the message shows the error                          |
| a run-time exception inside `use`                                                        | `use` raises `ExnDuringExecution`                                                                                 | `use` raises the program's exception (`Div`, `Bind`, ...)                         |
| `Backend.Interact.useStream`                                                             | visible at top level                                                                                              | not visible (the oracle loads chunks with `use` instead)                          |
| signatures and structure types in REPL output                                            | one line                                                                                                          | one specification per line                                                        |

No inferred type differed between the two releases on the 161 public programs
compared on 29 Oct 2026; on 30 Oct one printed name did (the functor row
above), so module snapshots must come from 110.99.3.
