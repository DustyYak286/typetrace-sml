(* Mistake: using a real literal where an int is expected, or the reverse. *)
fun repeat (s, n) = if n = 0 then "" else s ^ repeat (s, n - 1);
(* error *)
val r = repeat ("ab", 2.0);
(* error *)
val x : real = 3;
val y : real = 3.0;
