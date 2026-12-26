(* Mistake: a constructor used with the wrong number of arguments. *)
datatype tree = Leaf | Node of tree * int * tree;
(* error *)
val t = Node (Leaf, Leaf);
(* error *)
val l = Leaf 3;
(* error *)
fun size Leaf = 0
  | size (Node (l, r)) = size l + size r;
