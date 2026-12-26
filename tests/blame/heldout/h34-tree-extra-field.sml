(* @bug "(Leaf, 3, Leaf, Leaf)" @fix "(Leaf, 3, Leaf)"
   @mistake "gives a constructor too many components" *)
datatype 'a tree = Leaf | Node of 'a tree * 'a * 'a tree;
fun count Leaf = 0
  | count (Node (l, _, r)) = count l + 1 + count r;
val n = count (Node (Leaf, 3, Leaf, Leaf));
