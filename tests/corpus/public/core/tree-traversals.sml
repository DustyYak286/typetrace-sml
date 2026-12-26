(* Polymorphic binary trees: traversals, map and fold. *)
datatype 'a tree = Leaf | Node of 'a tree * 'a * 'a tree;
fun preorder Leaf = []
  | preorder (Node (l, x, r)) = x :: preorder l @ preorder r;
fun inorder Leaf = []
  | inorder (Node (l, x, r)) = inorder l @ x :: inorder r;
fun postorder Leaf = []
  | postorder (Node (l, x, r)) = postorder l @ postorder r @ [x];
fun treeMap f Leaf = Leaf
  | treeMap f (Node (l, x, r)) = Node (treeMap f l, f x, treeMap f r);
fun treeFold f z Leaf = z
  | treeFold f z (Node (l, x, r)) = f (treeFold f z l, x, treeFold f z r);
fun depth t = treeFold (fn (a, _, b) => 1 + Int.max (a, b)) 0 t;
fun leaves t = treeFold (fn (a, _, b) => a + b) 1 t;
val t = Node (Node (Leaf, 1, Leaf), 2, Node (Leaf, 3, Leaf));
val strs = treeMap Int.toString t;
val total = treeFold (fn (a, x, b) => a + x + b) 0 t;
val d = depth t;
