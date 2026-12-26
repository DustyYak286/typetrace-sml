(* Continuation-passing style on trees, with success and failure continuations. *)
datatype 'a tree = Leaf | Node of 'a tree * 'a * 'a tree;
fun sumK (Leaf, k) = k 0
  | sumK (Node (l, x, r), k) = sumK (l, fn a => sumK (r, fn b => k (a + x + b)));
fun findK (p, Leaf, sc, fc) = fc ()
  | findK (p, Node (l, x, r), sc, fc) =
      if p x then sc x else findK (p, l, sc, fn () => findK (p, r, sc, fc));
val t = Node (Node (Leaf, 3, Leaf), 4, Node (Leaf, 7, Leaf));
val total = sumK (t, fn s => s);
val firstOdd = findK (fn x => x mod 2 = 1, t, SOME, fn () => NONE);
val asString = findK (fn x => x > 5, t, Int.toString, fn () => "none");
fun lengthK ([], k) = k 0
  | lengthK (_ :: xs, k) = lengthK (xs, fn n => k (n + 1));
fun mapK (f, [], k) = k []
  | mapK (f, x :: xs, k) = mapK (f, xs, fn ys => k (f x :: ys));
val doubled = mapK (fn x => x * 2, [1, 2, 3], fn l => l);
