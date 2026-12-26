(* Mistake: applying something that is not a function, e.g. a missing operator. *)
val x = 3;
(* error *)
val y = x (4);
(* error *)
fun double n = 2 n;
fun doubleFixed n = 2 * n;
