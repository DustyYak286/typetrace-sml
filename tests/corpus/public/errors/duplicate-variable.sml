(* Mistake: using the same variable twice in one pattern to mean "equal values". *)
(* error *)
fun same (x, x) = true
  | same _ = false;
fun sameFixed (x, y) = x = y;
