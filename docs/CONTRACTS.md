# Contracts

The data formats every part of the project shares live in
`packages/engine/src/contracts/`. Each file starts with a comment saying who
produces and who consumes it. Summary:

| File             | What it defines                                                                                                                                                                      |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `span.ts`        | `Span` (UTF-16 offsets, half-open), `SourceFile` (line/column, SML/NJ-style `3.5-3.20`)                                                                                              |
| `ast.ts`         | The full SML '97 AST (core + modules). Every node has `id` and `span`. Derived forms and infix applications are kept as written.                                                     |
| `types.ts`       | Semantic types: unification variables (`var`, with equality and overloading flags), user-written `rigid` variables, `con`, `arrow`, `record` (tuples and unit are records); `Scheme` |
| `constraints.ts` | Constraints with `Provenance` (a `Reason`, the node, the span), solver `Binding`s with their cause, `RawClash` (what failed)                                                         |
| `trace.ts`       | `TraceLine`: a numbered fact, `from` references, rule, note, focus nodes, bindings. `DERIVATION_RULES` describes the 8 main rules and the extras.                                    |
| `diagnostics.ts` | `Diagnostic` with `DiagnosticCode`, evidence chains, ranked `Suspect`s, verified `FixSuggestion`s                                                                                    |
| `env.ts`         | Static environments: values, types, structures, signatures, functors, fixity                                                                                                         |
| `result.ts`      | `ParseResult`, `CheckResult`, `TopBinding`, `CheckOptions`                                                                                                                           |

The two fixtures in `packages/engine/fixtures/` are complete, hand-written
`CheckResult`s and are the best way to see the formats together:

- `halved.ts`: `fun halved x = x div 2`, a derivation of ten lines.
- `shout-error.ts`: an argument mismatch with evidence, suspects and fixes.

## Conventions

- **Expected vs actual.** In an `EqualConstraint`, `expected` is what the
  context requires (the parameter type, the annotation, the first clause) and
  `actual` is what the code provides. Messages read "expected X, found Y".
- **Printing.** Use `printType` / `printScheme` from `src/types/print.ts`;
  never format types by hand. Share one `TypeNamer` across a derivation so
  `'a` stays `'a`. `TopBinding.printed` must equal what SML/NJ prints.
- **Type comparison in tests.** Use `normalizeTypeString`, which renames type
  variables in order of appearance.
- **Node ids** are dense from 0 within one parse; `nodeSpans(program)` maps
  them to spans.
