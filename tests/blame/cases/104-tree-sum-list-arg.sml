(* @bug "[1, 2, 3]" @fix "(Node (Leaf, 1, Leaf))"
   @mistake "passes a list to a function on trees" *)
datatype tree = Leaf | Node of tree * int * tree;
fun sum Leaf = 0
  | sum (Node (l, x, r)) = sum l + x + sum r;
val s = sum [1, 2, 3];
