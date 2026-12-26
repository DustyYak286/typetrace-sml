(* Mistake: using div or mod on reals. *)
(* error *)
fun halve (x : real) = x div 2.0;
(* error *)
val r = 7.5 mod 2.0;
