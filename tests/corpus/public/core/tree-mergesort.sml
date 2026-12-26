(* Merge sort on trees: splitting is free, merging rebuilds a balanced tree. *)
datatype tree = Empty | Node of tree * int * tree;
fun size Empty = 0
  | size (Node (l, _, r)) = size l + 1 + size r;
fun toList Empty = []
  | toList (Node (l, x, r)) = toList l @ [x] @ toList r;
fun fromList [] = Empty
  | fromList xs =
      let
        val mid = length xs div 2
        val left = List.take (xs, mid)
        val (x :: right) = List.drop (xs, mid)
      in
        Node (fromList left, x, fromList right)
      end;
fun splitAt (Empty, _) = (Empty, Empty)
  | splitAt (Node (l, x, r), p) =
      if x <= p then
        let val (rl, rr) = splitAt (r, p) in (Node (l, x, rl), rr) end
      else
        let val (ll, lr) = splitAt (l, p) in (ll, Node (lr, x, r)) end;
fun merge (Empty, t) = t
  | merge (Node (l, x, r), t) =
      let
        val (a, b) = splitAt (t, x)
      in
        Node (merge (l, a), x, merge (r, b))
      end;
fun msort Empty = Empty
  | msort (Node (l, x, r)) = merge (merge (msort l, msort r), Node (Empty, x, Empty));
val sorted = toList (msort (Node (Node (Empty, 5, Empty), 2, Node (Empty, 9, Empty))));
