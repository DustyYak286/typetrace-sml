(* Mistake: real is not an equality type, so = cannot compare reals. *)
(* error *)
fun isZero (x : real) = x = 0.0;
