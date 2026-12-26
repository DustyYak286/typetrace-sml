(* Mistake: a where type constraint that the structure's type does not satisfy. *)
signature KEY =
sig
  type key
  val compare : key * key -> order
end;
(* error *)
structure IntKey : KEY where type key = string =
struct
  type key = int
  val compare = Int.compare
end;
