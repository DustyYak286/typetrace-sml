(* Mistake: calling a function that takes a pair with two separate arguments. *)
fun add (x, y) = x + y;
(* error *)
val three = add 1 2;
