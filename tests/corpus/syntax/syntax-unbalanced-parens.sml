(* Mistake: unbalanced parentheses. *)
(* error *)
fun f x = (x + 1;
fun g x = (x + 1);
(* error *)
val y = g (g 3));
