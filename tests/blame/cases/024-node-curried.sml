(* @bug "Node Leaf x Leaf" @fix "Node (Leaf, x, Leaf)"
   @mistake "applies a tuple constructor to curried arguments" *)
datatype tree = Leaf | Node of tree * int * tree;
fun single x = Node Leaf x Leaf;
