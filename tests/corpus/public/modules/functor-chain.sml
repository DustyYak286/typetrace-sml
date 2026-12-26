(* Functors applied to the results of other functors. *)
signature ORD =
sig
  type t
  val compare : t * t -> order
end;
functor PairOrd (structure A : ORD structure B : ORD) : ORD =
struct
  type t = A.t * B.t
  fun compare ((a1, b1), (a2, b2)) =
    case A.compare (a1, a2) of
      EQUAL => B.compare (b1, b2)
    | other => other
end;
functor Reverse (O : ORD) : ORD =
struct
  type t = O.t
  fun compare (a, b) = O.compare (b, a)
end;
structure IntOrd : ORD = struct type t = int val compare = Int.compare end;
structure StrOrd : ORD = struct type t = string val compare = String.compare end;
structure IntStr = PairOrd (structure A = IntOrd structure B = StrOrd);
structure Desc = Reverse (IntStr);
val c1 = IntStr.compare ((1, "b"), (1, "a"));
val c2 = Desc.compare ((1, "b"), (1, "a"));
