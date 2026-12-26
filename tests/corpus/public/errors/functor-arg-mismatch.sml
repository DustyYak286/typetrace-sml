(* Mistake: applying a functor to a structure that does not match its parameter. *)
signature ORD =
sig
  type t
  val compare : t * t -> order
end;
functor Max (O : ORD) =
struct
  fun max (a, b) = case O.compare (a, b) of LESS => b | _ => a
end;
structure NoCompare = struct type t = int fun less (a, b) = a < b end;
(* error *)
structure M = Max (NoCompare);
structure IntOrd = struct type t = int val compare = Int.compare end;
structure M2 = Max (IntOrd);
