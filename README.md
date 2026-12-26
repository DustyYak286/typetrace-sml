# TypeTrace SML

See how Standard ML figures out a type, one step at a time. For
`fun halved x = x div 2`:

```
(1)  halved : 'a -> 'b        start with the most general type
(2)  x : 'a                   x is the input, from (1)
(3)  x div 2 : 'b             the body is the result, from (1)
(4)  div : int * int -> int   definition of div
(5)  x : int                  x is div's first argument, from (3) (4)
(6)  'a = int                 x cannot have two different types, from (2) (5)
...
(10) halved : int -> int      substitute into the start, from (1) (6) (9)
```

![TypeTrace showing a type derivation](docs/screenshot.png)

When code does not type check, TypeTrace says exactly which two types
conflict, shows the code that forced each one, ranks the likely culprits, and
suggests fixes it has checked.

## What it does

- Numbered derivations: every line says why it holds and which lines it
  follows from. Step through them with the arrow keys.
- Hover over any part of the code to see its type.
- Error explanations with evidence, next to what SML/NJ itself would say.
- The core language and modules: structures, signatures and functors.
- Everything runs in your browser. Your code is not sent anywhere.

## Try it

```sh
pnpm install
pnpm dev        # http://localhost:5173
```

You need Node 22.12+ and pnpm 10. `pnpm --filter @typetrace/web build` makes a
static site in `apps/web/dist` that any web host can serve.

## How accurate is it?

Types, errors and warnings are compared with SML/NJ 110.99.3 on 200+ programs
written for this project. On 487 programs from other projects (Exercism,
HaMLet, MLton), 407 agreed completely in November 2026.

Known limits:

- Very long expressions (several hundred operators in a row) are too much for it.
- Functors that take functors, `funsig` and a few other SML/NJ extensions are
  not supported.
- Libraries loaded with `CM.make` are not known to the website.
- Some of SML/NJ's messages are worded or tagged differently.

`docs/ROADMAP.md` has the full list.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). `pnpm test` runs the tests; those that
call SML/NJ need it installed.

## Credits and license

The way derivations are written is inspired by the type inference lecture of
Carnegie Mellon's 15-150, Principles of Functional Programming.

TypeTrace is an independent project. It is not affiliated with or endorsed by
the SML/NJ project or any university.

[MIT](LICENSE). See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for
SML/NJ's license.
