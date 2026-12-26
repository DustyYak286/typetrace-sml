(* @bug "(Leaf, 1)" @fix "(Leaf, 1, Leaf)"
   @mistake "leaves out a component of a constructor argument" *)
datatype tree = Leaf | Node of tree * int * tree;
val t = Node (Leaf, 1);
