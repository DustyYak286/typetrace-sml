(* Mistake: writing -1 for a negative number; SML uses ~1, and - is subtraction. *)
fun abs' n = if n < 0 then ~n else n;
(* error *)
val a = abs' -1;
val b = abs' ~1;
