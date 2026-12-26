(* Transparent (:) and opaque (:>) ascription: what the outside can see of a type. *)
signature COUNTER =
sig
  type t
  val zero : t
  val inc : t -> t
  val value : t -> int
end;
structure Transparent : COUNTER =
struct
  type t = int
  val zero = 0
  fun inc n = n + 1
  fun value n = n
end;
structure Opaque :> COUNTER =
struct
  type t = int
  val zero = 0
  fun inc n = n + 1
  fun value n = n
end;
val a = Transparent.inc Transparent.zero;
val b = a + 1;
val c = Opaque.inc Opaque.zero;
val d = Opaque.value c;
