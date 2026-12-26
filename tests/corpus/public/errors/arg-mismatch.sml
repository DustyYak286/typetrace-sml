(* Mistake: calling a function with an argument of the wrong type. *)
fun shout x = x ^ "!";
(* error *)
val n = shout 5;
