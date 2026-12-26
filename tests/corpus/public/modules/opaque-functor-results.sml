(* Opaque functor results. A functor whose result is ascribed with :> hides
   every type its signature leaves abstract, so each structure it makes has a
   new abstract type, different from int. SML/NJ 110.99.3 lets the
   representation leak out of a functor application (docs/ORACLE-QUIRKS.md,
   "opaque functor results leak"). TypeTrace follows the Definition and keeps
   the types abstract, so it rejects the two declarations marked "leak",
   which SML/NJ accepts. *)
signature TABLE =
sig
  type key
  type t
  val empty : t
  val insert : key * t -> t
end;
functor MkTable (K : sig type t end) :> TABLE where type key = K.t =
struct
  type key = K.t
  type t = K.t list
  val empty = []
  fun insert (k, d) = k :: d
end;
structure IntTable = MkTable (struct type t = int end);
val one = IntTable.insert (1, IntTable.empty);
(* leak: IntTable.t is abstract, not int list *)
val leaked : int list = IntTable.empty;
functor Counter (X : sig end) :> sig type t val start : t val next : t -> t end =
struct
  type t = int
  val start = 0
  fun next n = n + 1
end;
structure C = Counter (struct end);
val two = C.next (C.next C.start);
(* leak: C.t is abstract, not int *)
val n : int = C.start;
