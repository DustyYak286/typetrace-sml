(* Checking data structure invariants: sortedness and binary search trees. *)
datatype tree = Leaf | Node of tree * int * tree;
fun isSorted (x :: (rest as y :: _)) = x <= y andalso isSorted rest
  | isSorted _ = true;
fun allIn (p, Leaf) = true
  | allIn (p, Node (l, x, r)) = p x andalso allIn (p, l) andalso allIn (p, r);
fun isBST Leaf = true
  | isBST (Node (l, x, r)) =
      allIn (fn y => y < x, l) andalso allIn (fn y => y > x, r) andalso isBST l andalso isBST r;
fun insert (x, Leaf) = Node (Leaf, x, Leaf)
  | insert (x, t as Node (l, y, r)) =
      if x < y then Node (insert (x, l), y, r)
      else if x > y then Node (l, y, insert (x, r))
      else t;
fun balanced Leaf = (true, 0)
  | balanced (Node (l, _, r)) =
      let
        val (bl, hl) = balanced l
        val (br, hr) = balanced r
      in
        (bl andalso br andalso abs (hl - hr) <= 1, 1 + Int.max (hl, hr))
      end;
val t = foldl insert Leaf [4, 2, 6, 1, 3];
val ok = isBST t;
val (isBalanced, h) = balanced t;
