(* Mistake: a value in a structure has a different type than its signature says. *)
signature COUNTER =
sig
  type t
  val zero : t
  val inc : t -> t
  val show : t -> string
end;
(* error *)
structure Counter : COUNTER =
struct
  type t = int
  val zero = 0
  fun inc (n, step) = n + step
  fun show n = Int.toString n
end;
