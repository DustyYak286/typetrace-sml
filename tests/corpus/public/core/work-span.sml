(* Programs from complexity analysis: slow and fast versions of the same function. *)
fun slowRev [] = []
  | slowRev (x :: xs) = slowRev xs @ [x];
fun fastRev xs = List.foldl (op ::) [] xs;
datatype tree = Leaf | Node of tree * int * tree;
fun sumTree Leaf = 0
  | sumTree (Node (l, x, r)) = sumTree l + x + sumTree r;
fun height Leaf = 0
  | height (Node (l, _, r)) = 1 + Int.max (height l, height r);
fun build 0 = Leaf
  | build n = Node (build (n - 1), n, build (n - 1));
fun countNodes Leaf = 0
  | countNodes (Node (l, _, r)) = countNodes l + 1 + countNodes r;
fun power (_, 0) = 1
  | power (b, n) =
      let
        val half = power (b, n div 2)
      in
        if n mod 2 = 0 then half * half else b * half * half
      end;
val t = build 3;
val total = sumTree t;
