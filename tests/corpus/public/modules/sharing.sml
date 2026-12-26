(* sharing type: telling a functor that two structures use the same type. *)
signature ELEM =
sig
  type t
  val toString : t -> string
end;
signature CONTAINER =
sig
  type elem
  type c
  val single : elem -> c
  val items : c -> elem list
end;
functor Show (structure E : ELEM
              structure C : CONTAINER
              sharing type E.t = C.elem) =
struct
  fun show c = String.concatWith ", " (map E.toString (C.items c))
end;
structure IntElem = struct type t = int val toString = Int.toString end;
structure IntBag = struct type elem = int type c = int list fun single x = [x] fun items c = c end;
structure ShowInts = Show (structure E = IntElem structure C = IntBag);
val text = ShowInts.show [1, 2, 3];
