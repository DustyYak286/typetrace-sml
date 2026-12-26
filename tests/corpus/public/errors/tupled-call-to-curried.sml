(* Mistake: calling a curried function with a pair. *)
fun add x y = x + y;
(* error *)
val three = add (1, 2);
val fine = add 1 2;
