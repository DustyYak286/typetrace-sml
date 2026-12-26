(* Mistake: giving a function more arguments than it takes. *)
fun inc x = x + 1;
(* error *)
val two = inc 1 1;
fun add (x, y) = x + y;
(* error *)
val six = add (1, 2) 3;
