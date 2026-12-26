(* Mistake: using a value of an abstract (opaque) type as if it were its implementation type. *)
signature COUNTER =
sig
  type t
  val zero : t
  val inc : t -> t
  val value : t -> int
end;
structure Counter :> COUNTER =
struct
  type t = int
  val zero = 0
  fun inc n = n + 1
  fun value n = n
end;
(* error *)
val one = Counter.inc Counter.zero + 1;
val oneFixed = Counter.value (Counter.inc Counter.zero) + 1;
(* error *)
val bad = Counter.inc 5;
