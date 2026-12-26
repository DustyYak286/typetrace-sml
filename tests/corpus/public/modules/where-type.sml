(* where type makes an abstract type visible again. *)
signature ORD =
sig
  type t
  val compare : t * t -> order
end;

structure IntOrd : ORD where type t = int =
struct
  type t = int
  val compare = Int.compare
end;

structure StrOrd :> ORD where type t = string =
struct
  type t = string
  val compare = String.compare
end;

val c1 = IntOrd.compare (1, 2);
val c2 = StrOrd.compare ("a", "b");
val cmp = StrOrd.compare;

signature SET =
sig
  type elem
  type set
  val empty : set
  val insert : elem * set -> set
  val member : elem * set -> bool
end;

structure IntSet :> SET where type elem = int =
struct
  type elem = int
  type set = int list
  val empty = []
  fun insert (x, s) = x :: s
  fun member (x, []) = false
    | member (x, y :: ys) = x = y orelse member (x, ys)
end;

val s1 = IntSet.insert (3, IntSet.empty);
val yes = IntSet.member (3, s1);
