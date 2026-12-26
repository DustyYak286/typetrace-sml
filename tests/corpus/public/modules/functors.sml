(* A functor builds a set structure for any ordered element type. *)
signature ORDERED =
sig
  type t
  val compare : t * t -> order
end;
signature SET =
sig
  type elem
  type set
  val empty : set
  val insert : elem * set -> set
  val member : elem * set -> bool
  val toList : set -> elem list
end;
functor ListSet (O : ORDERED) :> SET where type elem = O.t =
struct
  type elem = O.t
  type set = elem list
  val empty = []
  fun member (x, []) = false
    | member (x, y :: ys) = O.compare (x, y) = EQUAL orelse member (x, ys)
  fun insert (x, s) = if member (x, s) then s else x :: s
  fun toList s = s
end;
structure IntOrd = struct type t = int val compare = Int.compare end;
structure IntSet = ListSet (IntOrd);
structure StringSet = ListSet (struct type t = string val compare = String.compare end);
val s = IntSet.insert (3, IntSet.insert (1, IntSet.empty));
val has3 = IntSet.member (3, s);
val strs = StringSet.toList (StringSet.insert ("a", StringSet.empty));
