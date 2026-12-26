# Modules

Structures, signatures and functors.

| File                  | What it does                                                                                                                               |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `semantics.ts`        | Type functions, realisations (what a signature's abstract types stand for), equality types, the "at least as general" test for `val` specs |
| `env.ts`              | Building environments (keeping SML/NJ's definition order) and looking up long names through structures                                     |
| `tyexp.ts`            | Written types in specs (`'a * 'a t -> 'a t`), with SML/NJ's messages for unbound names and arity                                           |
| `signature.ts`        | `sig ... end` to `SignatureBinding`: every spec, `include`, `sharing`, `where type`, `where S = T`; fresh copies per use (`instantiate`)   |
| `match.ts`            | Signature matching: realisation, every check SML/NJ makes (with its messages), the view through `:` or `:>`                                |
| `structure.ts`        | Structure, signature and functor declarations, `open`, `local`, functor application; `elabTopModuleDec` is the entry point for `check`     |
| `display.ts`          | Type names as SML/NJ prints them at a point in the program (`T.d`, `d` after `open T`, `?.d` when hidden); `printSchemeIn`                 |
| `printer.ts`          | What the REPL prints for `signature`, `structure` and `functor` declarations (`TopBinding.printed`)                                        |
| `trace.ts`            | Trace lines for signature matches and functor applications                                                                                 |
| `library.ts`          | Libraries a program loads with `CM.make "path"`: their signatures and structures (`afterCmMake`)                                           |
| `basis-signatures.ts` | The Basis signatures (INTEGER, LIST, ...) from `basis/signatures.ts`, and the signature each Basis structure shows                         |

## How it fits with the core elaborator

Core declarations inside a structure body are elaborated by inference's core
elaborator through one method, `CoreApi.elabDec(dec, env, path)`, which
returns the bindings the declaration adds. `path` is the enclosing structure
(`['T']`), so a datatype declared inside `structure T` prints as `T.d`.
Stamps and type variable ids come from a `Supply` shared with the core.

`check` calls `elabTopModuleDec(dec, env, ctx)` for top-level `structure`,
`signature`, `functor` and `local` declarations and gets back the new
environment, the bindings to report (with SML/NJ's text), the trace lines and
the diagnostics (through `ctx.diags`).

## Libraries loaded with `CM.make`

In the SML/NJ REPL, `val _ = CM.make "lib/queue.cm"` compiles a library and
binds what it exports for the declarations after it. `check` calls
`afterCmMake(dec, env, supply)` after every core declaration that type
checks; for a `CM.make` of a library given in `check`'s `libraries` option
(there are none by default), it returns `env` with
the library's signatures and structures. A library is given as its signature
declarations (SML source) and its exported structures, each opaquely
ascribed one of them. The checker needs only types, so such a structure is
the signature's abstract instance: `'a Queue.queue` is a new abstract type, as
it is in SML/NJ. A library's node ids are dropped, so an error about one of
its specs points at the program, not at the library's source. The library is
elaborated in the initial environment (CM compiles it on its own), once per
program: a second `CM.make` of it binds the same structures again, as CM
does for a library that has not changed, so `int Queue.queue` values made after
the first load still fit.

## Signature names

As in SML/NJ, a signature keeps its own name: `signature B = A` binds A's
signature itself (the REPL prints it `signature A = ...`), and a structure
ascribed it prints `structure S : A`. A structure prints its signature's
name followed by `?` when, where it is printed, that name no longer refers
to the same signature: shadowed (`signature A = sig end` later), never
bound (the Basis's LIST is `LIST_2015`, so `structure L : LIST = List`
prints `LIST_2015?`), or refined by an anonymous `where type` (`ORD?`).
`signature B = A where type t = int` is named B.

## The Basis signatures

`basis/signatures.ts` has SML/NJ's text of the top-level Basis signatures
and the signature each Basis structure shows (`structure I = Int` prints
`structure I : INTEGER`, `TextIO` shows `TEXT_IO?`, `Control` shows
`CONTROL`, `CM` shows `CM`). `basis-signatures.ts`
elaborates them into the initial environment, leaving out the specs that
mention types the checker does not model (IntInf.int, IEEEReal.*) or values
a structure showing the signature lacks, so every Basis structure matches
its signature (a test checks this). Their stamps and type variable ids are
negative, apart from the program's.

## `where S = T`

SML/NJ also accepts `SIG where S = T` (`functor ListImpl
(Item : ITEM) :> VEC where E = Item`). As in SML/NJ (checked against
110.99.3):

- Each abstract type of S's spec that T also has, with as many parameters,
  becomes T's type (`signature.ts`, a `TypeDef` with `strDef`); the others
  stay abstract. Values are not compared.
- A structure matches only when its S has those types; otherwise "structure
  def spec for S not matched", once per S, over the whole declaration.
- The signature prints as written (`type t`, not `type t = IntItem.t`).
- Through `:>` outside a functor the types keep T's names (`IntItem.t`, where
  `where type` gives `R.E.t`); through `:` and in functor bodies they are the
  structure's own, as for `where type`.
- A chain `S where ... where ...` may define each thing once ("redundant
  where definitions", "multiple where defs for t"); a `where` on something a
  named signature's `where S = T` defined is "where defn applied to
  definitional spec".

## Display names

Types carry an optional display `alias` (contract `TypeAlias`): after
`structure IntOrd : ORD = struct type t = int ... end`, `IntOrd.compare` has
type `int * int -> order` underneath but prints as
`IntOrd.t * IntOrd.t -> order`, like SML/NJ. Unification ignores aliases.

SML/NJ's naming rules that the code follows (each checked against SML/NJ
110.99.3, partly by temporary probe files that CI's snapshot job ran):

- A type prints by the shortest path that still names it where it is
  printed (`T.d`, `d` after `open T`, `?.T.d` once `T` is shadowed or
  hidden). An abbreviation nothing names any more (shadowed, in `local`)
  prints the same way (`?.p`, `?.K.p`), except one that only renames a type
  without arguments (`type t = int`), which prints as that type (`int`).
- Through `:`, a structure's types keep the names they had (`structure S :
ORD = IntOrd`: `IntOrd.t`); only its own abbreviations take the new name.
- Through `:>`, abstract types take the structure's name. A defined type
  (`type t = int` in the signature, or a `where type`) takes it too outside
  functors (`R.t`), but in a functor body it is the structure's own type,
  as through `:` (`where type Elem.t = O.t` with `structure Elem = O`:
  `IntOrd.t` after application). The new types are named by the ascribed
  structure alone, without enclosing structures or nested specs: `structure
R = struct structure E :> SIG ... end` gives `E.t` (`?.E.t` outside R),
  `structure R :> sig structure E : sig type t end end` gives `?.R.t`.
- A functor application's types take the new structure's name (`K1.d`,
  `Q.Inner.pq`), or `?` when the application is written in place
  (`F (G (A))`: `?.t`). An argument's types keep the name of the structure
  they came from (`IntOrd.t`); those of an argument written in place
  (`F (struct type t = int * int ... end)`) have no name: `?.t`. A type the
  parameter defines (`X : PQ where type Elem.t = int`) is the argument's.
- In signatures and structures too, an abbreviation from outside prints by
  the shortest name that still means it (`val total : area` after `open
Shapes`), but not by a name the printed signature or structure binds
  itself (CHAR's own `eqtype string` keeps `String.string`).
- Abbreviations nothing names any more follow the rule above: `?.R.t`, or
  the type itself when it only renames one without arguments (`int`).
- Functor declarations print the result signature when there is one, and
  name the parameter's types `X.t` (even for `X.A.t`), or `t` in the
  `functor F (specs)` form; structures made by applying the functor name
  them the same way.
- Without a result signature, a functor shows every type its body declares
  as `type t` (datatypes and abbreviations alike) and names those types in
  values by the body's own name, `<resultStr>.t` (`<resultStr>.S.u`), as do
  the structures applying it; with one, those structures use the result's
  names (`t`).
- A structure names a type by its bare name when it binds that name to the
  same type, also through `open` or `structure G = Geometry`; one of its own
  types that nothing reaches (hidden in `local`) prints as `?.A.t`.
- A `val` spec's type variables are named in the order SML/NJ numbers
  them, not as written: `val f : 'b -> 'a` prints `'a -> 'b`, `val h : 'z *
'a -> 'z` prints `'b * 'a -> 'b` (`smlnjTyVarOrder` in tyexp.ts: right to
  left, each part's new variables in front, in the part's order). Also
  through ascription, in functor parameters and in "spec:" of a mismatch;
  an inferred type keeps the order its variables occur in.
- Signatures print each spec as written: a `type t` shared with an eqtype
  stays `type t`, `sharing A = B` stays structure sharing, and a datatype
  spec defined by `where type` prints as `datatype t = datatype int`.

## `where type` and `sharing`

`sharing type t = u` makes t and u one type at once (one stamp). A later
`where type t = int` defines that type, so u is int too, but SML/NJ prints
the specs as written (`type t = int`, `type u`), also in a functor's
parameter: `TypeDef.at` records the spec a definition was written on. Where
the structure has t = int, its u must be int as well; SML/NJ reports that
as "type sharing violation: t # u" (names in spec order), checked after the
other specs. SML/NJ also accepts a second `where type u = string` in the
same chain (the Definition would not: u is no longer abstract); the
signature then prints both definitions and no structure can match it. The
engine follows SML/NJ: u gets a type of its own and the match checks that
the structure's t and u are the same (`SigInfo.sharingChecks`).

## SML/NJ's module syntax beyond SML '97

As in SML/NJ (checked against 110.99.3):

- A signature's datatype spec may have `withtype`: `datatype t = C of u
withtype u = int` specifies the datatype and then `type u = int` (a
  definition the structure must match; equality goes through it).
- A structure body (and `local`) may declare functors (`StrDec` has
  `FunctorDec`, `StructureEnv.functors`). They are applied by a long name
  (`A.F (S)`, "unbound functor: F in path A.F"), `open A` brings them into
  scope (a top-level `open` through `afterCmMake`, which `check` calls after
  every core declaration), a signature hides them, and the REPL prints them
  as `functor F : <fctsig>`, an `and` group last first.
- A functor declared in a functor's body is realised with the rest of the
  body when the outer functor is applied: its parameter and result get the
  argument's types (`X.t` is `int` after `Outer (struct type t = int ...
end)`), and the outer body's datatypes are new at each application. In
  what the inner functor makes, SML/NJ still names those types by the
  parameter (`val z : X.t list`) and by the outer body (`<resultStr>.d`),
  and so does the engine.
- A core `local` or an `abstype` inside a structure prints in SML/NJ's
  order: the local's body in order; the abstype's body first, then its own
  types (withtype ones included) last first.

Not supported (rare, so the parser reports an error): functor
specs in signatures (`functor F (X : S) : T` inside `sig`), `funsig`
declarations, functor bindings by name (`functor G = F`), and signature
declarations inside a top-level `local` (`local ... in signature S = ...
end`). Each needs a new AST form (a `contract:` change); SML/NJ 110.99.3
accepts all four.

A top-level expression is a phrase of its own, as in SML/NJ: right after a
declaration without `;` (`structure C = F A`, a functor applied without
parentheses) it is a syntax error, and the phrase binds nothing.

## Known differences from SML/NJ

- A value spec that mentions a type shared with another prints with the
  shared type's first name: `sharing type left = right` and `val swap :
left * right -> right * left` prints as `val swap : left * left -> left *
left`, where SML/NJ prints it as written. Sharing merges the two types into
  one when the signature is elaborated; SML/NJ keeps each spec's name.
- In a structure seen through a replication spec, a value whose spec names
  the replication (`datatype u = datatype A.t`, `val x : int u`) prints
  `int A.t`, where SML/NJ prints `int u`.

- A type that has no name any more and is defined as another abbreviation
  prints `?.t` where SML/NJ prints the other one: `type t = Mo.t` in an
  argument written in place (SML/NJ: `Mo.t`), or `where type t = u` on a
  structure declared inside R (SML/NJ: `R.u`). Types keep one display name,
  so the inner one is lost. Similarly, such a `type 'a t = int` prints `int`
  where SML/NJ prints `int int`.
- In an error message, a value made by a functor declared in a functor's
  body shows the parameter's name for its types (`X.t list`), as the REPL
  prints the structure; SML/NJ's message shows the type itself (`int
list`). (Messages print display names as they are; see the explainer.)
- `where S = T` corner cases that only differ in rare programs: a
  definitional or `eqtype` spec inside S, or one T has with another arity, is
  not compared with T (SML/NJ reports "structure def spec for S not matched"
  or "type t must be an equality type" at the match); a type S shares with
  another is reported as S's mismatch, where SML/NJ reports a sharing
  violation; and a functor whose parameter has a `where S = T` prints its
  types as `X.E.t` where SML/NJ prints `X.E.IntItem.t`.

## Tests

`packages/engine/test/modules/`: hand-built environments (`build.ts`), a
stand-in core that takes types from annotations (`fakecore.ts`), signatures
parsed from source, and whole programs through `check()` (`check.test.ts`).
Expected output comes from SML/NJ runs.
