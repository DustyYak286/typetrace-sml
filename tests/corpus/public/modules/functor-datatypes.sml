(* A functor whose result contains a datatype built from the parameter's type. *)
signature ELEM =
sig
  type t
  val le : t * t -> bool
end;
functor Heap (E : ELEM) =
struct
  datatype heap = Empty | Node of E.t * heap * heap
  fun merge (Empty, h) = h
    | merge (h, Empty) = h
    | merge (h1 as Node (x, l1, r1), h2 as Node (y, l2, r2)) =
        if E.le (x, y) then Node (x, merge (r1, h2), l1) else Node (y, merge (h1, r2), l2)
  fun insert (x, h) = merge (Node (x, Empty, Empty), h)
  fun min Empty = NONE
    | min (Node (x, _, _)) = SOME x
end;
structure IntHeap = Heap (struct type t = int fun le (a, b) = a <= b end);
val h = IntHeap.insert (5, IntHeap.insert (2, IntHeap.insert (8, IntHeap.Empty)));
val m = IntHeap.min h;
fun isEmpty IntHeap.Empty = true
  | isEmpty _ = false;
