# How a derivation reads

The rules every derivation follows, so the same idea always looks the same.
The engine writes the lines (`packages/engine/src/infer/`), the website shows
them (`apps/web/`), and `packages/engine/test/infer/trace-check.ts` checks the
machine-checkable parts over the whole corpus. Change a rule here before
changing the code that follows it.

## The model example

`fun halved x = x div 2` is worked out top-down: the most general type
first, then the input and the body from (1), then the operator's known type,
then each operand from it, then the equations, then substitute back. Every
line gives a fact and cites the lines it follows from. It must produce exactly its ten
lines (`packages/engine/fixtures/halved.ts`).

## Order: SML/NJ's order

The derivation follows the order SML/NJ 110.99.3 checks a program in. That
order can be seen directly: it is the order in which SML/NJ reports the errors
of a program with two errors. So the order of lines is not a matter of taste,
and the line where a derivation stops is SML/NJ's first error. The tests
`elaboration-order.test.ts` and `expression-error-order.test.ts` pin it with
programs checked live against SML/NJ.

| Construct                          | Order                                                                                                                                                                               | Evidence (SML/NJ's first error)                                                     |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `fun` with one argument per clause | (1); the input patterns of every clause (each with its written type), then the written result types; then every body in clause order, each followed by its result check; substitute | `fun h 0 = true + 1 \| h true = 2`: the clauses' inputs disagree, before `true + 1` |
| curried `fun` (`fun f x y = ...`)  | clause by clause: patterns, then body                                                                                                                                               | `fun h 0 x = true + 1 \| h true x = 2`: `true + 1` first                            |
| `fun ... and ...`                  | the starts of all names; all inputs of the group; then all bodies                                                                                                                   |                                                                                     |
| `val p = e`                        | the pattern (with its written type), the expression, then their agreement                                                                                                           | `val (0 : bool) = true + 1`: the pattern first                                      |
| application `f a`, operators       | the function or operator, the argument(s) left to right, then the result                                                                                                            |                                                                                     |
| `if c then a else b`               | the condition's own type, the then branch, the else branch, then "the condition must be a bool", then the branches agree                                                            | `if x then x else 0`: the branches disagree (then branch `bool`)                    |
| `case e of rules`                  | the value examined; rule by rule (pattern, then arm), rules agreeing as they come; then "e is matched against the patterns"                                                         | `case 0 of true => true \| false => 1`: the rules disagree, then the object         |
| `fn` rules                         | rule by rule                                                                                                                                                                        |                                                                                     |
| `let`, sequences                   | the declarations in order, then the body                                                                                                                                            |                                                                                     |
| tuples, records, lists             | left to right                                                                                                                                                                       |                                                                                     |
| `andalso`, `orelse`                | left operand, right operand, then the bool checks                                                                                                                                   |                                                                                     |
| written result type                | after the body                                                                                                                                                                      | `fun h3 x : bool = 0 + (true + 1)`: the body's error first                          |

Within a declaration, the list of errors follows the same order. SML/NJ looks
up names before it checks types, and so does the derivation: an unknown name
gets a line of its own at the start ("missing: not defined", with a possible
fix when one is close), in the order SML/NJ reports them. The derivation then
goes on as SML/NJ does, without learning a type from that name, and stops at
the first real type error. An unknown type (`int lsit`) behaves like SML/NJ's
`[E]`: it agrees with most types but not with a written type variable.

A check that is already satisfied is not written as an equation: `bool = bool`
for a condition that is already a bool, or `order = order` for a case whose
patterns already have the value's type, would teach nothing.

## Written types

SML works out the code's own type, then requires it to equal the type written
on it. That is shown the same way in all four places: a pattern `(p : t)`, an
expression `(e : t)`, a result type `fun f ... : t = e`, and `val x : t = e`.

- The own type first, then the written type, then what that teaches, noted as
  matching the written type.
- When the own type can simply be taken to be the written type, one line says
  so, with both reasons: a variable (`x : int`, "the pattern binds this name
  with the written type"), a constant (`0 : int`), a constructor or other
  polymorphic name of which the written type is an instance (`Empty : 'a tree`,
  "definition of Empty, with the written type"). No extra type variable and
  no `'f = 'a`.
- When they disagree: the own type, the written type, then the conflict
  ("Empty is a value of type 'c tree, but it is written as an int list").

## Lines

- One fact per line, true at that point.
- A line cites exactly the earlier lines it uses: all of them, no others, never
  a later line or itself. For an equation this is checked over the whole
  corpus: both sides must be built from the cited facts (their parts, cited
  substitutions, definitions, written types), and a cited line must contribute
  or name the value the equation is about. See `trace-check.ts` for the exact
  rule and the rules that supply a side themselves (start, defaults, value
  restriction, bool and exn premises). It is a necessary check, not a proof of
  minimal citations: two unrelated lines with the same type can't be told apart.
- A type variable first appears in a line that introduces it: the start, the
  definition of a polymorphic name (each use gets its own), a written type, or
  a part of something already introduced. Letters follow first appearance and
  skip letters the programmer wrote; the website explains how SML/NJ renames
  them in the final type.
- Nothing a teacher would skip, nothing missing: each clause's body is linked to the
  function's result, and each equation the final type needs is shown.
- The same construct gives the same lines, notes and rule everywhere: pattern
  or expression, first clause or later one, top level or inside a `let`.

## Notes

Short, plain English, a note says why the line holds,
not what it says. Never: fresh, unification, constraint, instantiate, solver
(the checker rejects them). "x cannot have two different types" only for one
value seen in two places (x's binding and a use of x). Arguments are "the
argument of Node" for a function of one argument, "the second argument of
foldl" for a curried one.

## Overloaded operators and literals

- An operator whose operands are all names or literals is shown at the type of
  the first operand it works on: in `x div 2`, the 2 makes it
  `div : int * int -> int`, and in `true + 1` the 1 makes
  it `int * int -> int`, so the error is about `true`. (SML/NJ itself fixes `+`
  from the first operand and reports operator domain `bool * bool`; the same
  two types disagree at the same place, and its exact message is shown with
  the error.)
- With a compound operand, the operator stays general:
  `+ : 'e * 'e -> 'e`, "+ works on int, word or real: 'e is one of them". The
  other sizes of int and word are named only when the program uses one.
- An operand gets its type from the operator ("2 is the right operand of div"); a literal elsewhere is "0 is an int".
- When nothing decides, the default is shown and cited: "'e defaults to int,
  since nothing requires another type".

## Rules

Each line carries a `rule` (`DerivationRule`); its title and summary in
`contracts/trace.ts` are shown as "why this line holds" and in Help, and must
be true for every line filed under it. `if-branches`, `case-arms` and
`boolean-context` keep if, case and conditions apart from `clauses-agree`,
which is for the clauses of a function and the rules of a handle.

## The website

Clause headers follow the order above: a one-argument `fun` shows
"Clause 1 · input" (its patterns) for every clause, then "Clause 1 · result"
(its written result type and body) for every clause; a curried `fun` has one
header per clause. The Type variables table is built from structured fields
(facts, bindings, citations, spans), never from note text.

## Known gaps

- The SML/NJ message replay treats `withtype` abbreviations as type names of
  their own, so a message about a constructor declared with `withtype` can
  name the wrong component or keep a literal's `'Z[INT]` (five programs in
  the external corpus).
- Unknown names inside a structure: SML/NJ checks a structure's declarations
  one by one, so their name errors are not moved ahead of an earlier
  declaration's type error. A misspelled constructor in a structure path
  (`fun h (List.Smoe x) = x`) gets two of SML/NJ's four messages, and
  `1 : int bad` shows `int bad` where SML/NJ prints `int [E]`.
- A use of a name whose own declaration failed on an unknown type
  (`fun w8t16 w = Word16.fromLarge ...` and later `List.map w8t16 x8`) hides
  that name's type, so an equation it justified loses its citation. SML/NJ
  stops at the first error and never reaches such a use; the website labels
  it.
