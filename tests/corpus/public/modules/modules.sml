(* Structures, signatures, opaque ascription and functors. *)
signature STACK =
sig
  type 'a t
  val empty : 'a t
  val push : 'a * 'a t -> 'a t
  val pop : 'a t -> ('a * 'a t) option
end;
structure ListStack :> STACK =
struct
  type 'a t = 'a list
  val empty = []
  fun push (x, s) = x :: s
  fun pop [] = NONE
    | pop (x :: s) = SOME (x, s)
end;
val s = ListStack.push (1, ListStack.empty);
signature ORD =
sig
  type t
  val compare : t * t -> order
end;
functor MaxFn (O : ORD) =
struct
  fun max (a, b) = case O.compare (a, b) of LESS => b | _ => a
end;
structure IntOrd : ORD =
struct
  type t = int
  val compare = Int.compare
end;
structure IntMax = MaxFn (IntOrd);
val m = IntMax.max (3, 4);
