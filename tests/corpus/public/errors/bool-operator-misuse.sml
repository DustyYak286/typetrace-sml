(* Mistake: using andalso, orelse or not on values that are not booleans. *)
(* error *)
fun both (a, b) = a andalso b + 1;
(* error *)
val flipped = not 0;
(* error *)
fun either (xs : int list, ys) = xs orelse null ys;
fun eitherFixed (xs, ys) = null xs orelse null ys;
