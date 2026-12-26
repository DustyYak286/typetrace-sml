(* @bug "insert x r" @fix "insert (x, r)"
   @mistake "recursive call curried, definition tupled" *)
datatype tree = Leaf | Node of tree * int * tree;
fun insert (x, Leaf) = Node (Leaf, x, Leaf)
  | insert (x, Node (l, y, r)) =
      if x < y then Node (insert (x, l), y, r)
      else Node (l, y, insert x r);
