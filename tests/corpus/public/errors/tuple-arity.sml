(* Mistake: a tuple with the wrong number of components. *)
fun fst3 (x, _, _) = x;
(* error *)
val a = fst3 (1, 2);
(* error *)
val b = #3 (1, 2);
fun addPair (x, y) = x + y;
(* error *)
val c = addPair (1, 2, 3);
