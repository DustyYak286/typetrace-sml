(* Transparent (:) and opaque (:>) ascription: what the outside can see. *)
signature COUNTER =
sig
  type t
  val zero : t
  val inc : t -> t
  val value : t -> int
end;

structure Visible : COUNTER =
struct
  type t = int
  val zero = 0
  fun inc n = n + 1
  fun value n = n
end;

structure Hidden :> COUNTER =
struct
  type t = int
  val zero = 0
  fun inc n = n + 1
  fun value n = n
end;

val v1 = Visible.inc Visible.zero;
val v2 = v1 + 10;
val h1 = Hidden.inc (Hidden.inc Hidden.zero);
val h2 = Hidden.value h1;
val pair = (Visible.zero, Hidden.zero);

(* A value can be more general than its spec. *)
structure Ident : sig val id : int -> int end =
struct
  fun id x = x
end;
val seven = Ident.id 7;
