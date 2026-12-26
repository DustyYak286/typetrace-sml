(* Mistake: using a type name that does not exist or was misspelled. *)
(* error *)
fun first (xs : intlist) = hd xs;
(* error *)
val n : Int = 3;
datatype tree = Leaf | Node of tree * int * tree;
(* error *)
fun size (t : Tree) = 0;
