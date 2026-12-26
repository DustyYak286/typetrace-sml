# TypeTrace SML

A website that shows, step by step, how Standard ML infers types, and explains
type errors with evidence. Read `CONTRIBUTING.md` before changing anything: it
has the ground rules, the commands and the layout. In short:

- Every type shown must match SML/NJ 110.99.3. Never weaken a differential
  test or edit an `.smlnj.json` snapshot by hand.
- Commit only code written for this project, never code from elsewhere.
- Run `pnpm format && pnpm typecheck && pnpm test` before every commit. On
  macOS, set `SMLNJ_HOME=/usr/local/smlnj` first.
- Known gaps are in `docs/ROADMAP.md`, SML/NJ's oddities in
  `docs/ORACLE-QUIRKS.md`.
