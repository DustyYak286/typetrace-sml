(* Mistake: using :: (cons) where @ (append) is needed, and the reverse. *)
fun snoc (xs, x) = xs :: x;
(* error *)
val l1 = snoc ([1, 2], 3);
fun addFront (x, xs) = [x] :: xs;
(* error *)
val l2 = addFront (0, [1, 2]);
(* error *)
val l3 = [1, 2] @ 3;
