(* Each functor application makes new types. *)
signature ELEM =
sig
  type t
  val show : t -> string
end;

functor Box (E : ELEM) =
struct
  datatype box = Box of E.t
  fun open_ (Box x) = x
  fun show (Box x) = "[" ^ E.show x ^ "]"
end;

structure IntElem = struct type t = int val show = Int.toString end;
structure IntBox = Box (IntElem);
structure IntBox2 = Box (IntElem);

val b = IntBox.Box 3;
val s = IntBox.show b;
val x = IntBox.open_ b;
val b2 = IntBox2.Box 4;

functor Pair (E : ELEM) :> sig type pair val make : E.t * E.t -> pair val first : pair -> E.t end =
struct
  type pair = E.t * E.t
  fun make p = p
  fun first (a, _) = a
end;

structure IntPair = Pair (IntElem);
val p = IntPair.make (1, 2);
val f = IntPair.first p;
