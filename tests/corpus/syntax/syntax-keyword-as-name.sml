(* Mistake: using a reserved word as a variable name. *)
(* error *)
fun process (val, rest) = val :: rest;
(* error *)
val end = 3;
val finish = 3;
