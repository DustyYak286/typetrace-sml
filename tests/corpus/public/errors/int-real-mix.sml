(* Mistake: mixing int and real arithmetic; / is real division. *)
(* error *)
fun average (a, b) = (a + b) / 2;
fun half x = x / 2.0;
(* error *)
val h = half 3;
