(* Mistake: giving a function of one argument a tuple. *)
fun inc x = x + 1;
(* error *)
val a = inc (2, 3);
