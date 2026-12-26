(* @bug "(l, _, r)" @fix "(Node (l, _, r))"
   @mistake "forgets the constructor in a pattern" *)
datatype tree = Leaf | Node of tree * int * tree;
fun size Leaf = 0
  | size (l, _, r) = size l + 1 + size r;
